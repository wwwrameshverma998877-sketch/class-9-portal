let vaultItems = [];
let unlockedVaultItemIds = new Set();
let activeVaultSubject = "All";
let vaultLoadedForStudent = "";
let vaultLoadPromise = null;
let vaultRequestId = 0;
const vaultUnlockingItemIds = new Set();
let vaultViewerOpener = null;
let vaultViewerRequestId = 0;
let vaultViewerAbortController = null;
let vaultViewerPdf = null;
let vaultViewerImageUrl = "";
let vaultPdfJsPromise = null;

const VAULT_PDF_JS_VERSION = "3.11.174";
const VAULT_PDF_JS_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${VAULT_PDF_JS_VERSION}/pdf.min.js`;
const VAULT_PDF_WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${VAULT_PDF_JS_VERSION}/pdf.worker.min.js`;

function getVaultStudentIdentity() {
  if (!isLoggedIn || !activeSession || isAdmin || String(activeSession.role || "").toLowerCase() !== "student") {
    return null;
  }
  const division = String(activeSession.division || "").trim();
  const rollNumber = String(activeSession.roll_number || activeSession.rollNo || "").trim();
  if (!division || !rollNumber || rollNumber === "-") return null;
  return { division, rollNumber, studentId: `${division}:${rollNumber}` };
}

function setVaultStatus(message, isError = false) {
  const status = document.getElementById("vault-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

function getVaultSubjects() {
  const availableSubjects = new Set(
    vaultItems.map((item) => String(item.subject || "Other").trim() || "Other")
  );
  const knownSubjects = Array.isArray(SUBJECTS)
    ? SUBJECTS.filter((subject) => availableSubjects.has(subject))
    : [];
  const otherSubjects = [...availableSubjects]
    .filter((subject) => !knownSubjects.includes(subject))
    .sort((left, right) => left.localeCompare(right));
  return [...knownSubjects, ...otherSubjects];
}

function renderVaultSubjectFilters() {
  const filters = document.getElementById("vault-subject-filters");
  if (!filters) return;
  filters.replaceChildren();
  ["All", ...getVaultSubjects()].forEach((subject) => {
    const pill = document.createElement("button");
    const isActive = activeVaultSubject === subject;
    pill.className = `vault-subject-pill${isActive ? " is-active" : ""}`;
    pill.type = "button";
    pill.dataset.vaultSubject = subject;
    pill.setAttribute("aria-pressed", String(isActive));
    pill.textContent = subject;
    filters.append(pill);
  });
}

function createVaultCard(item) {
  const card = document.createElement("article");
  const topline = document.createElement("div");
  const subject = document.createElement("span");
  const state = document.createElement("span");
  const title = document.createElement("h4");
  const description = document.createElement("p");
  const footer = document.createElement("div");
  const price = document.createElement("span");
  const action = document.createElement("button");
  const isUnlocked = unlockedVaultItemIds.has(String(item.id));
  const coinPrice = Math.max(0, Number(item.coin_price) || 0);

  card.className = "vault-card";
  topline.className = "vault-card-topline";
  subject.className = "vault-card-subject";
  subject.textContent = String(item.subject || "Other");
  state.className = `vault-card-state${isUnlocked ? " is-unlocked" : ""}`;
  state.textContent = isUnlocked ? "Unlocked ✓" : "Locked";
  title.textContent = String(item.title || "Untitled material");
  description.className = "vault-card-description";
  description.textContent = String(item.description || "A focused study resource for this subject.");
  footer.className = "vault-card-footer";
  price.className = "vault-card-price";
  price.textContent = `${coinPrice} 🪙`;
  action.className = `vault-card-action button ${isUnlocked ? "button-primary" : "button-outline"}`;
  action.type = "button";
  action.disabled = vaultUnlockingItemIds.has(String(item.id));

  if (isUnlocked) {
    action.dataset.vaultOpen = String(item.id);
    action.textContent = "Open Material";
  } else {
    action.dataset.vaultUnlock = String(item.id);
    action.textContent = action.disabled ? "Unlocking…" : `Unlock · ${coinPrice} 🪙`;
  }

  topline.append(subject, state);
  footer.append(price, action);
  card.append(topline, title, description, footer);
  return card;
}

function renderVaultItems() {
  const list = document.getElementById("vault-list");
  if (!list) return;
  renderVaultSubjectFilters();
  list.replaceChildren();

  const visibleItems = activeVaultSubject === "All"
    ? vaultItems
    : vaultItems.filter((item) => String(item.subject || "Other").trim() === activeVaultSubject);

  if (!visibleItems.length) {
    const emptyState = document.createElement("p");
    emptyState.className = "vault-empty";
    emptyState.textContent = vaultItems.length
      ? "No study materials are available for this subject yet."
      : "No study materials have been added yet.";
    list.append(emptyState);
    return;
  }

  visibleItems.forEach((item) => list.append(createVaultCard(item)));
}

async function fetchVaultItems(forceRefresh = false) {
  const identity = getVaultStudentIdentity();
  if (!identity) {
    vaultRequestId += 1;
    vaultLoadPromise = null;
    vaultItems = [];
    unlockedVaultItemIds = new Set();
    vaultLoadedForStudent = "";
    renderVaultItems();
    setVaultStatus("Study Vault is available to signed-in students.");
    return;
  }
  if (vaultLoadPromise && vaultLoadedForStudent === identity.studentId) return vaultLoadPromise;
  if (!forceRefresh && vaultLoadedForStudent === identity.studentId) return;

  const client = getCoinClient();
  if (!client) {
    setVaultStatus("Your student session could not be verified. Please sign in again.", true);
    return;
  }

  const requestId = ++vaultRequestId;
  const studentId = identity.studentId;
  if (vaultLoadedForStudent !== studentId) {
    vaultItems = [];
    unlockedVaultItemIds = new Set();
    activeVaultSubject = "All";
  }
  vaultLoadedForStudent = studentId;
  setVaultStatus(vaultItems.length ? "" : "Loading Study Vault…");
  renderVaultItems();

  vaultLoadPromise = (async () => {
    const [itemsResult, unlocksResult] = await Promise.all([
      client.from("vault_items").select("id,subject,title,description,coin_price").order("subject").order("title"),
      client.from("vault_unlocks")
        .select("item_id")
        .eq("division", identity.division)
        .eq("roll_number", identity.rollNumber)
    ]);
    if (itemsResult.error) throw itemsResult.error;
    if (unlocksResult.error) throw unlocksResult.error;
    if (requestId !== vaultRequestId || getVaultStudentIdentity()?.studentId !== studentId) return;

    vaultItems = (itemsResult.data || []).filter((item) => item?.id);
    unlockedVaultItemIds = new Set(
      (unlocksResult.data || []).map((unlock) => String(unlock.item_id))
    );
    renderVaultItems();
    setVaultStatus(vaultItems.length ? "" : "No study materials have been added yet.");
  })()
    .catch((error) => {
      console.error("Unable to load Study Vault.", error);
      if (requestId === vaultRequestId && getVaultStudentIdentity()?.studentId === studentId) {
        vaultLoadedForStudent = "";
        setVaultStatus("Study Vault could not be loaded. Check your connection and try again.", true);
      }
    })
    .finally(() => {
      if (requestId === vaultRequestId) vaultLoadPromise = null;
    });

  return vaultLoadPromise;
}

function updateVaultWalletBalance(balance, studentId) {
  if (!Number.isFinite(Number(balance)) || getVaultStudentIdentity()?.studentId !== studentId) return;
  coinWalletRequestId += 1;
  coinWallet = {
    ...(coinWallet || {}),
    balance: Number(balance),
    last_checkin_date: coinWallet?.last_checkin_date || null
  };
  coinWalletStudentId = studentId;
  coinWalletLoading = false;
  coinWalletLoadError = false;
  updateCoinWalletUI();
}

async function unlockVaultItem(item, button) {
  const identity = getVaultStudentIdentity();
  const itemId = String(item.id);
  if (!identity || vaultUnlockingItemIds.has(itemId) || unlockedVaultItemIds.has(itemId)) return;

  vaultUnlockingItemIds.add(itemId);
  button.disabled = true;
  button.textContent = "Unlocking…";
  try {
    const price = Math.max(0, Number(item.coin_price) || 0);
    if (!window.confirm(`Unlock “${item.title || "this material"}” for ${price} Northstar Coins?`)) return;
    if (getVaultStudentIdentity()?.studentId !== identity.studentId) {
      throw new Error("Your student session changed. Please try again.");
    }

    const supabase = getCoinClient();
    if (!supabase) throw new Error("Your student session could not be verified. Please sign in again.");
    const { data, error } = await supabase.rpc('unlock_vault_item', { p_item_id: item.id });
    if (error) throw error;
    if (getVaultStudentIdentity()?.studentId !== identity.studentId) return;
    if (!data || typeof data !== "object") throw new Error("The vault returned an unexpected response.");

    updateVaultWalletBalance(data.balance, identity.studentId);
    if (data.status === "insufficient_coins") {
      setVaultStatus(`You need ${Number(data.required_coins ?? price)} coins to unlock this material. Your balance is ${Number(data.balance) || 0}.`, true);
      return;
    }
    if (data.status !== "unlocked" && data.status !== "already_unlocked") {
      throw new Error("The material could not be unlocked. Please try again.");
    }

    unlockedVaultItemIds.add(itemId);
    renderVaultItems();
    const balanceMessage = Number.isFinite(Number(data.balance))
      ? ` Your balance is now ${Number(data.balance)} coins.`
      : "";
    setVaultStatus(data.status === "already_unlocked"
      ? `This material was already unlocked.${balanceMessage}`
      : `Material unlocked.${balanceMessage}`);
  } catch (error) {
    console.error("Unable to unlock Study Vault material.", error);
    const errorText = String(error?.message || "").toLowerCase();
    if (errorText.includes("insufficient_coins")) {
      setVaultStatus(`You need ${Math.max(0, Number(item.coin_price) || 0)} coins to unlock this material.`, true);
    } else {
      setVaultStatus("This material could not be unlocked right now. Please try again.", true);
    }
  } finally {
    vaultUnlockingItemIds.delete(itemId);
    renderVaultItems();
  }
}

function openVaultMaterial(item, opener = document.activeElement) {
  const identity = getVaultStudentIdentity();
  const itemId = String(item?.id || "");
  const dialog = document.getElementById("vault-material-dialog");
  if (!identity || !itemId || !dialog || !unlockedVaultItemIds.has(itemId) || dialog.open) return;

  document.getElementById("vault-material-media").replaceChildren();
  document.getElementById("vault-material-subject").textContent = String(item.subject || "Study material");
  document.getElementById("vault-material-title").textContent = String(item.title || "Study material");
  document.getElementById("vault-material-description").textContent = String(item.description || "");
  renderVaultViewerWatermark(identity);
  setVaultViewerStatus("Preparing your protected material…");
  vaultViewerOpener = opener;
  dialog.showModal();
  void loadVaultMaterial(itemId, identity.studentId);
}

function setVaultViewerStatus(message, isError = false) {
  const status = document.getElementById("vault-material-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

function renderVaultViewerWatermark(identity) {
  const watermark = document.getElementById("vault-material-watermark");
  if (!watermark) return;
  watermark.replaceChildren();
  const name = String(activeSession?.name || "Student").trim() || "Student";
  const label = `${name} · ${identity.division} · Roll ${identity.rollNumber}`;
  for (let index = 0; index < 24; index += 1) {
    const mark = document.createElement("span");
    mark.textContent = label;
    watermark.append(mark);
  }
}

function getVaultMaterialType(fileUrl, blob) {
  const contentType = String(blob.type || "").split(";")[0].trim().toLowerCase();
  if (contentType === "application/pdf" || contentType.startsWith("image/")) return contentType;
  let pathname = "";
  try {
    pathname = new URL(fileUrl).pathname.toLowerCase();
  } catch (error) {
    return "";
  }
  if (pathname.endsWith(".pdf")) return "application/pdf";
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(pathname)) {
    const extension = pathname.split(".").pop();
    return extension === "jpg" ? "image/jpeg" : extension === "svg" ? "image/svg+xml" : `image/${extension}`;
  }
  return "";
}

function resolveVaultMaterialUrl(fileUrl) {
  const value = String(fileUrl || "").trim();
  if (!value) throw new Error("This material does not have a file available yet.");

  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:") return url;
    } catch {}
    throw new Error("The material file address is invalid.");
  }
  if (value.startsWith("//")) {
    throw new Error("The material file address is invalid.");
  }

  const storageRoute = value.replace(/^\/+/, "");
  if (/^storage\/v1\/object\/(?:public|sign|authenticated)\/study-material\/.+$/i.test(storageRoute)) {
    return new URL(`/storage/v1/object/${storageRoute.slice("storage/v1/object/".length)}`, SUPABASE_PROJECT_URL);
  }

  const objectPath = storageRoute.replace(/^study-material\//i, "");
  const segments = objectPath.split("/");
  if (!objectPath || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("The material file address is invalid.");
  }
  const encodedPath = segments.map((segment) => {
    try {
      return encodeURIComponent(decodeURIComponent(segment));
    } catch (error) {
      return encodeURIComponent(segment);
    }
  }).join("/");
  return new URL(`/storage/v1/object/public/study-material/${encodedPath}`, SUPABASE_PROJECT_URL);
}

function loadVaultPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (vaultPdfJsPromise) return vaultPdfJsPromise;
  vaultPdfJsPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = VAULT_PDF_JS_URL;
    script.async = true;
    script.onload = () => {
      if (!window.pdfjsLib) {
        reject(new Error("PDF rendering is unavailable."));
        return;
      }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = VAULT_PDF_WORKER_URL;
      resolve(window.pdfjsLib);
    };
    script.onerror = () => reject(new Error("PDF rendering could not be loaded."));
    document.head.append(script);
  }).catch((error) => {
    vaultPdfJsPromise = null;
    throw error;
  });
  return vaultPdfJsPromise;
}

async function renderVaultPdf(blob, requestId) {
  const pdfjs = await loadVaultPdfJs();
  if (requestId !== vaultViewerRequestId) return;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  if (requestId !== vaultViewerRequestId) {
    await pdf.destroy();
    return;
  }
  vaultViewerPdf = pdf;
  const media = document.getElementById("vault-material-media");
  const pageContainer = document.createElement("div");
  pageContainer.className = "vault-viewer-pages";
  media.replaceChildren(pageContainer);

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    if (requestId !== vaultViewerRequestId) return;
    setVaultViewerStatus(`Rendering page ${pageNumber} of ${pdf.numPages}...`);
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const content = document.getElementById("vault-material-content");
    const availableWidth = Math.max(240, content.clientWidth - 32);
    const scale = Math.min(1.75, availableWidth / baseViewport.width);
    const pixelRatio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.className = "vault-viewer-page";
    canvas.setAttribute("aria-label", `Page ${pageNumber} of ${pdf.numPages}`);
    canvas.width = Math.ceil(viewport.width * pixelRatio);
    canvas.height = Math.ceil(viewport.height * pixelRatio);
    canvas.style.width = `${Math.ceil(viewport.width)}px`;
    pageContainer.append(canvas);
    const context = canvas.getContext("2d", { alpha: false });
    await page.render({
      canvasContext: context,
      viewport,
      transform: pixelRatio === 1 ? null : [pixelRatio, 0, 0, pixelRatio, 0, 0]
    }).promise;
    if (requestId !== vaultViewerRequestId) return;
  }
}

async function loadVaultMaterial(itemId, studentId) {
  const requestId = ++vaultViewerRequestId;
  vaultViewerAbortController = new AbortController();
  let renderingPdf = false;
  try {
    const client = getCoinClient();
    if (!client) throw new Error("Your student session could not be verified. Please sign in again.");
    const { data: fileUrl, error } = await client.rpc("get_unlocked_vault_item_file_url", {
      p_item_id: itemId
    });
    if (error) throw error;
    if (requestId !== vaultViewerRequestId || getVaultStudentIdentity()?.studentId !== studentId) return;
    if (typeof fileUrl !== "string" || !fileUrl.trim()) {
      throw new Error("This material does not have a file available yet.");
    }

    const parsedUrl = resolveVaultMaterialUrl(fileUrl);

    const response = await fetch(parsedUrl.href, {
      mode: "cors",
      credentials: "omit",
      signal: vaultViewerAbortController.signal
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("The material file is private or your account does not have permission to access it.");
      }
      if (response.status === 404) throw new Error("The material file could not be found in Study Vault storage.");
      throw new Error(`The material file could not be loaded (storage returned ${response.status}).`);
    }
    const blob = await response.blob();
    if (requestId !== vaultViewerRequestId || getVaultStudentIdentity()?.studentId !== studentId) return;
    const type = getVaultMaterialType(parsedUrl.href, blob);
    if (type === "application/pdf") {
      setVaultViewerStatus("Rendering PDF pages…");
      renderingPdf = true;
      await renderVaultPdf(blob, requestId);
      renderingPdf = false;
      if (requestId === vaultViewerRequestId) setVaultViewerStatus("");
    } else if (type.startsWith("image/")) {
      const image = document.createElement("img");
      image.className = "vault-viewer-image";
      image.alt = document.getElementById("vault-material-title").textContent || "Study material";
      image.draggable = false;
      image.addEventListener("contextmenu", (event) => event.preventDefault());
      vaultViewerImageUrl = URL.createObjectURL(blob);
      image.addEventListener("load", () => {
        if (requestId === vaultViewerRequestId) setVaultViewerStatus("");
      });
      image.addEventListener("error", () => {
        if (requestId !== vaultViewerRequestId) return;
        if (vaultViewerImageUrl) {
          URL.revokeObjectURL(vaultViewerImageUrl);
          vaultViewerImageUrl = "";
        }
        image.remove();
        setVaultViewerStatus("The material image could not be displayed.", true);
      });
      document.getElementById("vault-material-media").replaceChildren(image);
      setVaultViewerStatus("Loading image…");
      image.src = vaultViewerImageUrl;
    } else {
      throw new Error("This material type cannot be opened in the protected reader.");
    }
  } catch (error) {
    if (error?.name === "AbortError" || requestId !== vaultViewerRequestId) return;
    console.error("Unable to open Study Vault material.", error);
    const message = error instanceof TypeError
      ? "The material could not be loaded. Check its CORS and storage permissions, and confirm the file exists."
      : renderingPdf
        ? `The PDF could not be rendered. ${error?.message || "Please try another copy of the file."}`
      : error?.message || "The material could not be opened. Please try again.";
    setVaultViewerStatus(message, true);
  }
}

function cleanUpVaultViewer() {
  vaultViewerRequestId += 1;
  vaultViewerAbortController?.abort();
  vaultViewerAbortController = null;
  if (vaultViewerPdf) {
    void vaultViewerPdf.destroy();
    vaultViewerPdf = null;
  }
  if (vaultViewerImageUrl) {
    URL.revokeObjectURL(vaultViewerImageUrl);
    vaultViewerImageUrl = "";
  }
  const media = document.getElementById("vault-material-media");
  const watermark = document.getElementById("vault-material-watermark");
  const status = document.getElementById("vault-material-status");
  if (media) media.replaceChildren();
  if (watermark) watermark.replaceChildren();
  if (status) {
    status.textContent = "";
    status.classList.remove("is-error");
  }

  const opener = vaultViewerOpener;
  vaultViewerOpener = null;
  if (opener?.isConnected && !opener.disabled) {
    opener.focus({ preventScroll: true });
  } else {
    document.getElementById("vault-refresh")?.focus({ preventScroll: true });
  }
}

const vaultMaterialDialog = document.getElementById("vault-material-dialog");
["contextmenu", "copy", "cut", "dragstart", "selectstart"].forEach((eventName) => {
  vaultMaterialDialog.addEventListener(eventName, (event) => event.preventDefault());
});
vaultMaterialDialog.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  if (["s", "p", "c", "x"].includes(event.key.toLowerCase())) {
    event.preventDefault();
    event.stopPropagation();
  }
});

document.getElementById("vault-subject-filters").addEventListener("click", (event) => {
  const pill = event.target.closest("[data-vault-subject]");
  if (!pill) return;
  activeVaultSubject = pill.dataset.vaultSubject || "All";
  renderVaultItems();
});

document.getElementById("vault-list").addEventListener("click", (event) => {
  const unlockButton = event.target.closest("[data-vault-unlock]");
  if (unlockButton) {
    const item = vaultItems.find((vaultItem) => String(vaultItem.id) === unlockButton.dataset.vaultUnlock);
    if (item) void unlockVaultItem(item, unlockButton);
    return;
  }
  const openButton = event.target.closest("[data-vault-open]");
  if (!openButton) return;
  const item = vaultItems.find((vaultItem) => String(vaultItem.id) === openButton.dataset.vaultOpen);
  if (item) openVaultMaterial(item, openButton);
});

document.getElementById("vault-refresh").addEventListener("click", () => {
  void fetchVaultItems(true);
});

document.getElementById("vault-material-close").addEventListener("click", () => {
  document.getElementById("vault-material-dialog").close();
});

document.getElementById("vault-material-dialog").addEventListener("close", cleanUpVaultViewer);

document.getElementById("vault-material-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  document.getElementById("vault-material-dialog").close("escape");
});
