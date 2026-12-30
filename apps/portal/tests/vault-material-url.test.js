import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/scripts/56-vault.js", import.meta.url), "utf8");
const resolverSource = source.match(/function resolveVaultMaterialUrl\(fileUrl\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(resolverSource, "Study Vault URL resolver is present");
const loadSource = source.match(/async function loadVaultMaterial\(itemId, studentId\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(loadSource, "Study Vault material loader is present");

const resolveVaultMaterialUrl = runInNewContext(
  `${resolverSource}\nresolveVaultMaterialUrl`,
  { SUPABASE_PROJECT_URL: "https://example.supabase.co", URL }
);

function loadVaultMaterialWith({ fetchImpl, materialType = "application/pdf", renderImpl } = {}) {
  const statuses = [];
  const context = {
    AbortController,
    SUPABASE_PROJECT_URL: "https://example.supabase.co",
    URL,
    TypeError,
    console: { error() {} },
    getCoinClient: () => ({
      rpc: async () => ({ data: "biology/file.pdf", error: null })
    }),
    getVaultStudentIdentity: () => ({ studentId: "A:1" }),
    getVaultMaterialType: () => materialType,
    fetch: fetchImpl || (async () => ({
      ok: true,
      blob: async () => ({ type: materialType })
    })),
    renderVaultPdf: renderImpl || (async () => {}),
    setVaultViewerStatus: (message, isError = false) => statuses.push({ message, isError }),
    document: {
      getElementById: () => ({ textContent: "Study material" }),
      createElement: () => ({ addEventListener() {} })
    }
  };
  const loader = runInNewContext(
    `let vaultViewerRequestId = 0;\nlet vaultViewerAbortController = null;\n${resolverSource}\n${loadSource}\nloadVaultMaterial`,
    context
  );
  return { load: loader, statuses };
}

test("resolves relative paths into the study-material bucket", () => {
  assert.equal(
    resolveVaultMaterialUrl("biology/chapter 1.pdf").href,
    "https://example.supabase.co/storage/v1/object/public/study-material/biology/chapter%201.pdf"
  );
  assert.equal(
    resolveVaultMaterialUrl("study-material/biology/chapter 1.pdf").href,
    "https://example.supabase.co/storage/v1/object/public/study-material/biology/chapter%201.pdf"
  );
  assert.equal(
    resolveVaultMaterialUrl("storage/v1/object/public/study-material/biology/chapter%201.pdf").href,
    "https://example.supabase.co/storage/v1/object/public/study-material/biology/chapter%201.pdf"
  );
});

test("accepts full Supabase Storage URLs and preserves signed URL query parameters", () => {
  const publicUrl = "https://example.supabase.co/storage/v1/object/public/study-material/biology/file%20one.pdf";
  const signedUrl = "https://example.supabase.co/storage/v1/object/sign/study-material/file.pdf?token=abc";
  assert.equal(resolveVaultMaterialUrl(publicUrl).href, publicUrl);
  assert.equal(resolveVaultMaterialUrl(signedUrl).href, signedUrl);
});

test("rejects insecure URLs and invalid relative paths", () => {
  assert.throws(() => resolveVaultMaterialUrl("http://example.supabase.co/file.pdf"));
  assert.throws(() => resolveVaultMaterialUrl("../outside.pdf"));
});

test("renders PDF pages to canvases with per-page progress", async () => {
  const renderSource = source.match(/async function renderVaultPdf\(blob, requestId\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(renderSource, "Study Vault PDF renderer is present");

  const statuses = [];
  const canvases = [];
  const renders = [];
  const pdf = {
    numPages: 2,
    async getPage() {
      return {
        getViewport: () => ({ width: 600, height: 800 }),
        render: (options) => {
          renders.push(options);
          return { promise: Promise.resolve() };
        }
      };
    }
  };
  const media = { replaceChildren: () => {} };
  const context = {
    window: { devicePixelRatio: 1 },
    vaultViewerRequestId: 7,
    loadVaultPdfJs: async () => ({ getDocument: () => ({ promise: Promise.resolve(pdf) }) }),
    setVaultViewerStatus: (message) => statuses.push(message),
    document: {
      getElementById: (id) => id === "vault-material-media"
        ? media
        : { clientWidth: 700 },
      createElement: (tag) => {
        if (tag === "canvas") {
          const canvas = {
            style: {},
            setAttribute: () => {},
            getContext: () => ({})
          };
          canvases.push(canvas);
          return canvas;
        }
        return { append: () => {} };
      }
    }
  };
  const renderVaultPdf = runInNewContext(`${renderSource}\nrenderVaultPdf`, context);

  await renderVaultPdf({ arrayBuffer: async () => new ArrayBuffer(0) }, 7);
  assert.deepEqual(statuses, ["Rendering page 1 of 2...", "Rendering page 2 of 2..."]);
  assert.equal(canvases.length, 2);
  assert.equal(renders.length, 2);
  assert.ok(canvases.every((canvas) => canvas.width > 0 && canvas.height > 0));
});

test("shows clear viewer errors for CORS, private, missing, and PDF render failures", async (t) => {
  const cases = [
    {
      name: "CORS/fetch failure",
      fetchImpl: async () => { throw new TypeError("Failed to fetch"); },
      expected: /CORS and storage permissions/
    },
    {
      name: "private storage response",
      fetchImpl: async () => ({ ok: false, status: 403 }),
      expected: /private or your account does not have permission/
    },
    {
      name: "missing storage object",
      fetchImpl: async () => ({ ok: false, status: 404 }),
      expected: /could not be found in Study Vault storage/
    },
    {
      name: "PDF render failure",
      renderImpl: async () => { throw new Error("Invalid PDF structure."); },
      expected: /PDF could not be rendered\. Invalid PDF structure/
    }
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const { load, statuses } = loadVaultMaterialWith(scenario);
      await load("item-1", "A:1");
      assert.ok(statuses.length > 0);
      const finalStatus = statuses[statuses.length - 1];
      assert.equal(finalStatus.isError, true);
      assert.match(finalStatus.message, scenario.expected);
    });
  }
});
