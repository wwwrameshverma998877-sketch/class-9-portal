import { SUPABASE_PROJECT_URL } from "./constants.js";

export function resolveVaultMaterialUrl(fileUrl, projectUrl = SUPABASE_PROJECT_URL) {
  const value = String(fileUrl || "").trim();
  if (!value) throw new Error("This material does not have a file available yet.");

  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:") return url;
    } catch {
      // Fall through to the shared invalid-address error below.
    }
    throw new Error("The material file address is invalid.");
  }
  if (value.startsWith("//")) {
    throw new Error("The material file address is invalid.");
  }

  const storageRoute = value.replace(/^\/+/, "");
  if (/^storage\/v1\/object\/(?:public|sign|authenticated)\/study-material\/.+$/i.test(storageRoute)) {
    return new URL(`/storage/v1/object/${storageRoute.slice("storage/v1/object/".length)}`, projectUrl);
  }

  const objectPath = storageRoute.replace(/^study-material\//i, "");
  const segments = objectPath.split("/");
  if (!objectPath || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("The material file address is invalid.");
  }
  const encodedPath = segments
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
  return new URL(`/storage/v1/object/public/study-material/${encodedPath}`, projectUrl);
}

export function getVaultMaterialType(fileUrl, blobOrContentType) {
  const rawType = typeof blobOrContentType === "string"
    ? blobOrContentType
    : String(blobOrContentType?.type || "");
  const contentType = rawType.split(";")[0].trim().toLowerCase();
  if (contentType === "application/pdf" || contentType.startsWith("image/")) return contentType;

  let pathname = "";
  try {
    pathname = new URL(fileUrl).pathname.toLowerCase();
  } catch {
    return "";
  }
  if (pathname.endsWith(".pdf")) return "application/pdf";
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(pathname)) {
    const extension = pathname.split(".").pop();
    return extension === "jpg"
      ? "image/jpeg"
      : extension === "svg"
        ? "image/svg+xml"
        : `image/${extension}`;
  }
  return "";
}

export function getVaultViewerErrorMessage(error, renderingPdf = false) {
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  const rawMessage = String(error?.message || "");
  if (status === 401 || status === 403) {
    return "The material file is private or your account does not have permission to access it.";
  }
  if (status === 404) {
    return "The material file could not be found in Study Vault storage.";
  }
  if (error instanceof TypeError) {
    return "The material could not be loaded. Check its CORS and storage permissions, and confirm the file exists.";
  }
  if (renderingPdf) {
    return `The PDF could not be rendered. ${error?.message || "Please try another copy of the file."}`;
  }
  return rawMessage || "The material could not be opened. Please try again.";
}

function isFunctionMissing(error) {
  if (!error) return false;
  const code = String(error.code || "");
  return (
    code === "PGRST202"
    || code === "42883"
    || Number(error.status) === 404
    || /could not find the function|does not exist.*schema cache/i.test(String(error.message || ""))
  );
}

/**
 * Resolves the storage file path/URL for an ALREADY unlocked Study Vault item.
 * Prefers the security-definer RPCs (never exposes file_url before unlock on hardened
 * schemas). Falls back to direct file_url select only when neither RPC exists yet on
 * the connected database (pending migration) and only after the item is confirmed unlocked.
 */
export async function resolveUnlockedVaultFileUrl(client, itemId) {
  const id = String(itemId || "").trim();
  if (!id) throw new Error("This material does not have a file available yet.");

  const firstRpc = await client.rpc("get_unlocked_vault_item_file_url", { p_item_id: id });
  if (!firstRpc.error && typeof firstRpc.data === "string" && firstRpc.data.trim()) {
    return firstRpc.data.trim();
  }

  if (firstRpc.error && !isFunctionMissing(firstRpc.error)) {
    throw new Error(firstRpc.error.message || "This material could not be opened right now.");
  }

  const secondRpc = await client.rpc("get_vault_file_url", { p_item_id: id });
  if (!secondRpc.error && typeof secondRpc.data === "string" && secondRpc.data.trim()) {
    return secondRpc.data.trim();
  }
  if (secondRpc.error && !isFunctionMissing(secondRpc.error)) {
    throw new Error(secondRpc.error.message || "This material could not be opened right now.");
  }

  // Fallback only when the server has not deployed either URL RPC yet.
  const { data, error } = await client
    .from("vault_items")
    .select("file_url")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    if (/file_url|permission denied/i.test(String(error.message || ""))) {
      throw new Error("Protected Study Vault file access is being activated on the server. Please try again later.");
    }
    throw new Error(error.message || "This material could not be opened right now.");
  }
  const value = typeof data?.file_url === "string" ? data.file_url.trim() : "";
  if (!value) throw new Error("This material does not have a file available yet.");
  return value;
}
