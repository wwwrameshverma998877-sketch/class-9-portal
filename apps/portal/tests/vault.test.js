import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveVaultMaterialUrl,
  getVaultMaterialType,
  getVaultViewerErrorMessage,
  resolveUnlockedVaultFileUrl
} from "../src/lib/vault.js";

const PROJECT_URL = "https://example.supabase.co";

function createMockClient({ rpcResponses = {}, tableResponse = { data: null, error: null } } = {}) {
  const rpcCalls = [];
  const tableCalls = [];

  return {
    rpcCalls,
    tableCalls,
    async rpc(name, params) {
      rpcCalls.push({ name, params });
      if (!(name in rpcResponses)) {
        return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name} in the schema cache` } };
      }
      const entry = rpcResponses[name];
      return typeof entry === "function" ? entry(params) : entry;
    },
    from(table) {
      const state = { table, columns: "", filters: [] };
      const builder = {
        select(columns) {
          state.columns = columns;
          return builder;
        },
        eq(column, value) {
          state.filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          tableCalls.push({ ...state });
          return tableResponse;
        }
      };
      return builder;
    }
  };
}

test("resolves relative study-material paths and preserves public/signed URLs", () => {
  const expectedPublic = "https://example.supabase.co/storage/v1/object/public/study-material/biology/chapter%201.pdf";
  assert.equal(resolveVaultMaterialUrl("biology/chapter 1.pdf", PROJECT_URL).href, expectedPublic);
  assert.equal(resolveVaultMaterialUrl("study-material/biology/chapter 1.pdf", PROJECT_URL).href, expectedPublic);
  assert.equal(resolveVaultMaterialUrl("/study-material/biology/chapter 1.pdf", PROJECT_URL).href, expectedPublic);
  assert.equal(
    resolveVaultMaterialUrl("storage/v1/object/public/study-material/biology/chapter%201.pdf", PROJECT_URL).href,
    expectedPublic
  );

  const publicUrl = "https://example.supabase.co/storage/v1/object/public/study-material/biology/file%20one.pdf";
  const signedUrl = "https://example.supabase.co/storage/v1/object/sign/study-material/file.pdf?token=abc";
  assert.equal(resolveVaultMaterialUrl(publicUrl, PROJECT_URL).href, publicUrl);
  assert.equal(resolveVaultMaterialUrl(signedUrl, PROJECT_URL).href, signedUrl);
});

test("rejects insecure URLs, traversal segments, and protocol-relative URLs", () => {
  for (const bad of [
    "http://example.supabase.co/file.pdf",
    "javascript:alert(1)",
    "../outside.pdf",
    "biology/../../outside.pdf",
    "biology//file.pdf",
    "//evil.example.com/file.pdf",
    ""
  ]) {
    assert.throws(() => resolveVaultMaterialUrl(bad, PROJECT_URL), undefined, `should reject ${bad}`);
  }
});

test("detects PDF and image material types", () => {
  assert.equal(getVaultMaterialType("https://example.supabase.co/x.pdf", "application/pdf; charset=utf-8"), "application/pdf");
  assert.equal(getVaultMaterialType("https://example.supabase.co/storage/v1/object/public/study-material/a/ch1.pdf"), "application/pdf");
  assert.equal(getVaultMaterialType("https://example.supabase.co/pic.jpg"), "image/jpeg");
  assert.equal(getVaultMaterialType("https://example.supabase.co/pic.png", { type: "image/png" }), "image/png");
});

test("maps CORS, private, missing, and PDF render errors to clear viewer messages", () => {
  assert.match(
    getVaultViewerErrorMessage(new TypeError("Failed to fetch")),
    /CORS and storage permissions/
  );
  assert.match(
    getVaultViewerErrorMessage(Object.assign(new Error("Forbidden"), { status: 403 })),
    /private or your account does not have permission/
  );
  assert.match(
    getVaultViewerErrorMessage(new Error("The material file is private or your account does not have permission to access it.")),
    /private or your account does not have permission/
  );
  assert.match(
    getVaultViewerErrorMessage(Object.assign(new Error("Not Found"), { statusCode: 404 })),
    /could not be found in Study Vault storage/
  );
  assert.match(
    getVaultViewerErrorMessage(new Error("The material file could not be found in Study Vault storage.")),
    /could not be found in Study Vault storage/
  );
  assert.match(
    getVaultViewerErrorMessage(new Error("Invalid PDF structure."), true),
    /PDF could not be rendered\. Invalid PDF structure/
  );
});

test("resolveUnlockedVaultFileUrl prefers primary RPC then fallback RPC without touching file_url table column", async () => {
  const primary = createMockClient({
    rpcResponses: {
      get_unlocked_vault_item_file_url: { data: " biology/chapter-1.pdf ", error: null }
    }
  });
  const url1 = await resolveUnlockedVaultFileUrl(primary, "item-123");
  assert.equal(url1, "biology/chapter-1.pdf");
  assert.deepEqual(primary.rpcCalls, [
    { name: "get_unlocked_vault_item_file_url", params: { p_item_id: "item-123" } }
  ]);
  assert.equal(primary.tableCalls.length, 0);

  const secondary = createMockClient({
    rpcResponses: {
      get_unlocked_vault_item_file_url: { data: null, error: { code: "PGRST202", message: "function missing" } },
      get_vault_file_url: { data: "biology/signed.pdf?token=xyz", error: null }
    }
  });
  const url2 = await resolveUnlockedVaultFileUrl(secondary, 456);
  assert.equal(url2, "biology/signed.pdf?token=xyz");
  assert.deepEqual(secondary.rpcCalls, [
    { name: "get_unlocked_vault_item_file_url", params: { p_item_id: "456" } },
    { name: "get_vault_file_url", params: { p_item_id: "456" } }
  ]);
  assert.equal(secondary.tableCalls.length, 0);
});

test("resolveUnlockedVaultFileUrl falls back to vault_items file_url only when both RPCs are missing", async () => {
  const client = createMockClient({
    rpcResponses: {
      get_unlocked_vault_item_file_url: { data: null, error: { code: "42883", message: "function does not exist" } },
      get_vault_file_url: { data: null, error: { code: "PGRST202", message: "function missing", status: 404 } }
    },
    tableResponse: { data: { file_url: "biology/legacy.pdf" }, error: null }
  });

  const url = await resolveUnlockedVaultFileUrl(client, "item-9");
  assert.equal(url, "biology/legacy.pdf");
  assert.equal(client.rpcCalls.length, 2);
  assert.deepEqual(client.tableCalls, [
    { table: "vault_items", columns: "file_url", filters: [["id", "item-9"]] }
  ]);
});

test("resolveUnlockedVaultFileUrl throws immediately on non-missing RPC errors", async () => {
  const client = createMockClient({
    rpcResponses: {
      get_unlocked_vault_item_file_url: { data: null, error: { code: "42501", message: "Material is locked or permission denied" } },
      get_vault_file_url: { data: "should/not/be/used.pdf", error: null }
    },
    tableResponse: { data: { file_url: "should/not/be/used-either.pdf" }, error: null }
  });

  await assert.rejects(() => resolveUnlockedVaultFileUrl(client, "locked-item"), /Material is locked or permission denied/);
  assert.equal(client.rpcCalls.length, 1, "must not fall back after an authorization/permission RPC error");
  assert.equal(client.tableCalls.length, 0);

  await assert.rejects(() => resolveUnlockedVaultFileUrl(client, "   "), /does not have a file available yet/);
  assert.equal(client.rpcCalls.length, 1, "blank item ids never trigger RPCs");
});
