import { SUBJECTS, SUPABASE_ANON_KEY, SUPABASE_PROJECT_URL } from "../lib/constants.js";
import { isRpcMissingError } from "../lib/coins.js";
import {
  getVaultMaterialType,
  getVaultViewerErrorMessage,
  resolveUnlockedVaultFileUrl,
  resolveVaultMaterialUrl
} from "../lib/vault.js";
import { escapeHtml, icon, setStatus, formatDate, showToast, syncBodyScrollLock } from "../ui/dom.js";
import {
  getClient,
  getRollNumber,
  getSession,
  isLoggedIn,
  isStudent
} from "../ui/session.js";
import { getWalletState, refreshWallet } from "../ui/wallet.js";

const PDFJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const PDFJS_WORKER_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

let vaultItems = [];
let unlockedItemIds = new Set();
let activeSubject = "All";
let loadedOnce = false;
let vaultLoadPromise = null;
const unlockingIds = new Set();

let viewerRequestId = 0;
let viewerAbortController = null;
let viewerPdfDoc = null;
let viewerObjectUrl = "";
let viewerProtectionCleanup = null;
let lastShortcutToastAt = 0;

let pdfJsPromise = null;

function loadVaultPdfJs() {
  if (typeof window !== "undefined" && window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    return Promise.resolve(window.pdfjsLib);
  }
  if (pdfJsPromise) return pdfJsPromise;

  pdfJsPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${PDFJS_URL}"]`);
    const finish = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        resolve(window.pdfjsLib);
      } else {
        reject(new Error("PDF rendering could not be loaded."));
      }
    };
    if (existing) {
      if (window.pdfjsLib) finish();
      else {
        existing.addEventListener("load", finish, { once: true });
        existing.addEventListener("error", () => reject(new Error("PDF rendering could not be loaded.")), { once: true });
      }
      return;
    }
    const script = document.createElement("script");
    script.src = PDFJS_URL;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = finish;
    script.onerror = () => reject(new Error("PDF rendering could not be loaded."));
    document.head.append(script);
  }).catch((error) => {
    pdfJsPromise = null;
    throw error;
  });

  return pdfJsPromise;
}

function getWatermarkLines() {
  const session = getSession();
  const name = String(session?.name || "Northstar Student").trim();
  const division = String(session?.division || "").trim();
  const roll = String(getRollNumber() || "").trim();
  const line1 = `${name} · ${division ? `${division} · ` : ""}Roll ${roll}`;
  const line2 = `Northstar Study Vault · ${new Date().toLocaleDateString("en-IN")}`;
  return { line1, line2 };
}

export function getVaultWatermarkLines() {
  return getWatermarkLines();
}

export function renderVaultView(container) {
  const wallet = getWalletState();

  container.innerHTML = `
    <section class="page-section vault-page" aria-labelledby="vault-page-title">
      <div class="page-header-row">
        <div>
          <span class="page-eyebrow">Premium Study Library</span>
          <h1 id="vault-page-title" class="page-title">Study Vault</h1>
          <p class="page-desc">Unlock curated study packs and PDFs with Northstar Coins and read them in our protected viewer.</p>
        </div>
        <div class="page-header-actions vault-header-actions">
          <div class="vault-balance-chip" data-student-wallet ${isStudent() ? "" : "hidden"}>
            ${icon("coin", 18)}<span>Balance: <strong data-coin-balance>${escapeHtml(wallet.balance ?? "—")}</strong></span>
          </div>
          <button type="button" class="btn btn-outline" id="vault-refresh-btn">${icon("refresh", 17)}<span>Refresh</span></button>
        </div>
      </div>

      ${!isStudent()
        ? `<div class="info-banner">
            <span class="info-banner-icon">${icon("vault", 24)}</span>
            <div class="info-banner-body">
              <strong>Student sign-in required to unlock and read Vault items</strong>
              <p>${isLoggedIn()
                ? "Study Vault unlocks use Northstar Coins from student accounts. Sign in with a student Roll Number to open them."
                : "Sign in with your division, roll number, and access code, and earn coins from quizzes and daily check-ins to unlock Study Vault materials."}</p>
            </div>
            ${!isLoggedIn() ? `<button type="button" class="btn btn-primary" data-open-login>Sign in</button>` : ""}
          </div>`
        : ""}

      <div class="vault-security-note">
        ${icon("shield", 18)}
        <span>Protected reader: downloads, printing, right-click, and copy shortcuts are disabled. Every page is watermarked to your account.</span>
      </div>

      <div id="vault-subject-pills" class="filter-pills" role="group" aria-label="Filter vault items by subject"></div>

      <div class="vault-status-row">
        <p id="vault-loading-status" class="panel-status" data-tone="neutral"${loadedOnce ? " hidden" : ""}>Loading Study Vault...</p>
        <p id="vault-action-status" class="panel-status" data-tone="neutral" hidden></p>
      </div>

      <div id="vault-items-grid" class="vault-grid"></div>

      <dialog id="vault-viewer-dialog" class="vault-viewer-dialog" aria-labelledby="vault-viewer-title">
        <div class="vault-viewer-shell">
          <header class="vault-viewer-header">
            <div class="vault-viewer-title-block">
              <span class="vault-viewer-eyebrow">${icon("shield", 14)} Protected Study Vault</span>
              <h3 id="vault-viewer-title">Study material</h3>
              <p id="vault-viewer-watermark-label" class="vault-viewer-sub"></p>
            </div>
            <button type="button" class="btn btn-outline btn-small" id="vault-viewer-close-btn" aria-label="Close material viewer">Close</button>
          </header>
          <div id="vault-viewer-status" class="panel-status vault-viewer-status" data-tone="neutral" hidden></div>
          <div id="vault-material-media" class="vault-material-media" tabindex="0"></div>
        </div>
      </dialog>
    </section>`;

  document.getElementById("vault-subject-pills")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-vault-subject]");
    if (!pill) return;
    activeSubject = pill.dataset.vaultSubject || "All";
    renderVaultItems();
  });

  document.getElementById("vault-refresh-btn")?.addEventListener("click", () => {
    void fetchVaultItems(true);
  });

  document.getElementById("vault-items-grid")?.addEventListener("click", (event) => {
    const unlockBtn = event.target.closest("[data-unlock-item]");
    if (unlockBtn) {
      const item = vaultItems.find((entry) => String(entry.id) === String(unlockBtn.dataset.unlockItem));
      if (item) void unlockVaultItem(item);
      return;
    }
    const openBtn = event.target.closest("[data-open-vault-item]");
    if (openBtn) {
      const item = vaultItems.find((entry) => String(entry.id) === String(openBtn.dataset.openVaultItem));
      if (item) void openVaultMaterial(item);
    }
  });

  const dialog = document.getElementById("vault-viewer-dialog");
  dialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeVaultViewer();
  });
  dialog?.addEventListener("close", () => {
    cleanUpVaultViewer();
    syncBodyScrollLock();
  });
  document.getElementById("vault-viewer-close-btn")?.addEventListener("click", () => {
    closeVaultViewer();
  });
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) closeVaultViewer();
  });

  renderVaultItems();
  void fetchVaultItems(false);
}

async function fetchVaultItems(force = false) {
  const loadingEl = document.getElementById("vault-loading-status");
  const refreshBtn = document.getElementById("vault-refresh-btn");
  const statusEl = document.getElementById("vault-action-status");

  if (!loadedOnce || force) {
    if (loadingEl) {
      loadingEl.hidden = false;
      loadingEl.textContent = "Loading Study Vault...";
      loadingEl.dataset.tone = "neutral";
    }
  }
  if (refreshBtn) refreshBtn.disabled = true;

  if (vaultLoadPromise && !force) return vaultLoadPromise;

  vaultLoadPromise = (async () => {
    try {
      const client = getClient();
      const { data, error } = await client
        .from("vault_items")
        .select("id, subject, title, description, coin_price, created_at")
        .order("created_at", { ascending: false });

      if (error) throw error;
      vaultItems = Array.isArray(data) ? data : [];

      unlockedItemIds = new Set();
      const session = getSession();
      if (isStudent() && session) {
        const { data: unlocks, error: unlockError } = await client
          .from("vault_unlocks")
          .select("item_id")
          .eq("division", String(session.division))
          .eq("roll_number", String(getRollNumber()));
        if (!unlockError && Array.isArray(unlocks)) {
          unlockedItemIds = new Set(unlocks.map((row) => String(row.item_id)));
        }
      }

      loadedOnce = true;
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = "";
      }
    } catch (error) {
      console.error("Unable to load Study Vault:", error);
      if (!loadedOnce) vaultItems = [];
      if (statusEl) {
        setStatus(
          statusEl,
          loadedOnce
            ? "Study Vault couldn't be refreshed. Showing your previously loaded items."
            : "Study Vault could not be loaded. Check your connection and tap Refresh.",
          "error"
        );
      }
    } finally {
      loadedOnce = true;
      if (loadingEl) {
        // Always hide "Loading Study Vault..." once the query finishes (success or error).
        loadingEl.textContent = "";
        loadingEl.hidden = true;
      }
      if (refreshBtn) refreshBtn.disabled = false;
      vaultLoadPromise = null;
      renderVaultItems();
      if (typeof refreshWallet === "function") void refreshWallet();
    }
  })();

  return vaultLoadPromise;
}

function renderVaultItems() {
  const pillsEl = document.getElementById("vault-subject-pills");
  const gridEl = document.getElementById("vault-items-grid");
  if (!pillsEl || !gridEl) return;

  const present = new Set(vaultItems.map((item) => String(item.subject || "Other").trim() || "Other"));
  const subjects = [
    "All",
    ...SUBJECTS.filter((s) => present.has(s)),
    ...[...present].filter((s) => !SUBJECTS.includes(s)).sort()
  ];

  pillsEl.innerHTML = subjects
    .map((subject) => {
      const active = subject === activeSubject;
      return `<button type="button" class="pill${active ? " is-active" : ""}" data-vault-subject="${escapeHtml(subject)}" aria-pressed="${active}">${escapeHtml(subject)}</button>`;
    })
    .join("");

  const visible = activeSubject === "All"
    ? vaultItems
    : vaultItems.filter((item) => String(item.subject || "Other") === activeSubject);

  if (!loadedOnce && !vaultItems.length) {
    gridEl.innerHTML = `<div class="empty-card full-width-card"><p>Loading Study Vault...</p></div>`;
    return;
  }

  if (!visible.length) {
    gridEl.innerHTML = `<div class="empty-card full-width-card"><p>${vaultItems.length ? `No Vault materials found for ${escapeHtml(activeSubject)}.` : "No Study Vault materials have been published yet. Check back soon!"}</p></div>`;
    return;
  }

  const student = isStudent();
  const balance = getWalletState().balance;

  gridEl.innerHTML = visible
    .map((item) => {
      const itemId = String(item.id);
      const price = Number(item.coin_price || 0);
      const unlocked = unlockedItemIds.has(itemId);
      const unlocking = unlockingIds.has(itemId);
      const canAfford = balance === null || Number(balance) >= price;

      let actionHtml = "";
      if (unlocked) {
        actionHtml = `<button type="button" class="btn btn-primary vault-card-btn" data-open-vault-item="${escapeHtml(itemId)}">${icon("unlock", 17)}<span>Open Material</span></button>`;
      } else if (student) {
        actionHtml = `<button type="button" class="btn btn-primary vault-card-btn" data-unlock-item="${escapeHtml(itemId)}" ${unlocking ? "disabled" : ""}>${icon("vault", 17)}<span>${unlocking ? "Unlocking..." : price > 0 ? `Unlock for ${price} coins` : "Unlock Free"}</span></button>`;
      } else {
        actionHtml = `<button type="button" class="btn btn-outline vault-card-btn" data-unlock-item="${escapeHtml(itemId)}">${icon("vault", 17)}<span>Sign in to Unlock</span></button>`;
      }

      return `<article class="vault-card${unlocked ? " is-unlocked" : ""}">
        <div class="vault-card-top">
          <span class="subject-badge">${escapeHtml(item.subject || "Other")}</span>
          ${unlocked
            ? `<span class="vault-unlocked-chip">${icon("check", 13)} Unlocked</span>`
            : `<span class="vault-price-chip">${icon("coin", 14)} ${price} coins</span>`}
        </div>
        <h3 class="vault-card-title">${escapeHtml(item.title || "Untitled material")}</h3>
        <p class="vault-card-desc">${escapeHtml(item.description || "Curated Class 9 study material in the Northstar Study Vault.")}</p>
        <div class="vault-card-meta">
          <span>${item.created_at ? `Added ${escapeHtml(formatDate(item.created_at))}` : "Study Vault material"}</span>
          ${!unlocked && !canAfford && student ? `<span class="vault-afford-hint">Earn more coins to unlock</span>` : ""}
        </div>
        <div class="vault-card-footer">${actionHtml}</div>
      </article>`;
    })
    .join("");
}

async function unlockVaultItem(item) {
  const statusEl = document.getElementById("vault-action-status");
  if (!isStudent() || !isLoggedIn()) {
    if (isLoggedIn()) {
      setStatus(statusEl, "Study Vault unlocks are for student accounts. Sign in with a student Roll Number to unlock.", "neutral");
    } else {
      window.dispatchEvent(new CustomEvent("northstar:open-login"));
    }
    return;
  }

  const itemId = String(item.id);
  if (unlockingIds.has(itemId)) return;
  unlockingIds.add(itemId);
  setStatus(statusEl, "Unlocking material...", "neutral");
  renderVaultItems();

  try {
    const client = getClient();
    const { data, error } = await client.rpc("unlock_vault_item", { p_item_id: item.id });

    if (error) {
      if (isRpcMissingError(error)) {
        setStatus(statusEl, "Vault unlocks are being activated on the server. Please try again once the Study Vault update is live.", "neutral");
      } else if (/42501|permission|session/i.test(`${error.code || ""} ${error.message || ""}`)) {
        setStatus(statusEl, "Your student session could not be verified for Vault unlocks. Please sign out and sign back in.", "error");
      } else {
        setStatus(statusEl, error.message || "This material could not be unlocked right now. Please try again.", "error");
      }
      return;
    }

    // Refresh wallet balance from coin_wallets via refreshWallet(); never manipulated locally.
    await refreshWallet();

    if (data?.status === "insufficient_coins") {
      setStatus(
        statusEl,
        `You need ${Number(data.required_coins ?? item.coin_price ?? 0)} coins to unlock this material. Your balance is ${Number(data.balance ?? 0)} coins.`,
        "warning"
      );
      return;
    }

    if (data?.status !== "unlocked" && data?.status !== "already_unlocked") {
      throw new Error("The material could not be unlocked. Please try again.");
    }

    unlockedItemIds.add(itemId);
    setStatus(
      statusEl,
      data.status === "already_unlocked" ? "This material was already unlocked for you." : "Material unlocked successfully!",
      "success"
    );
    showToast("Material unlocked — opening protected viewer.", "success");
    renderVaultItems();
    void openVaultMaterial(item);
  } catch (error) {
    console.error("Unable to unlock Study Vault material:", error);
    if (isRpcMissingError(error)) {
      setStatus(statusEl, "Vault unlocks are being activated on the server. Please try again once the Study Vault update is live.", "neutral");
    } else {
      setStatus(statusEl, error?.message || "This material could not be unlocked right now. Please try again.", "error");
    }
  } finally {
    unlockingIds.delete(itemId);
    renderVaultItems();
  }
}

function setVaultViewerStatus(message, isError = false) {
  const statusEl = document.getElementById("vault-viewer-status");
  if (!statusEl) return;
  statusEl.hidden = !message;
  statusEl.textContent = message || "";
  statusEl.dataset.tone = isError ? "error" : "neutral";
}

function attachVaultProtection(dialog) {
  detachVaultProtection();
  const prevent = (event) => {
    event.preventDefault();
    event.stopPropagation();
    return false;
  };
  const onKeydown = (event) => {
    if (!dialog.open) return;
    const key = String(event.key || "").toLowerCase();
    if ((event.ctrlKey || event.metaKey) && ["s", "p", "c", "x", "u", "a"].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      if (now - lastShortcutToastAt > 2500) {
        lastShortcutToastAt = now;
        setVaultViewerStatus("Saving, printing, and copying are disabled in the protected Study Vault viewer.");
        window.setTimeout(() => {
          const statusEl = document.getElementById("vault-viewer-status");
          if (statusEl && statusEl.textContent.includes("are disabled in the protected")) {
            statusEl.hidden = true;
            statusEl.textContent = "";
          }
        }, 2600);
      }
    }
  };

  const events = ["contextmenu", "copy", "cut", "dragstart", "selectstart"];
  events.forEach((name) => dialog.addEventListener(name, prevent, true));
  document.addEventListener("keydown", onKeydown, true);

  viewerProtectionCleanup = () => {
    events.forEach((name) => dialog.removeEventListener(name, prevent, true));
    document.removeEventListener("keydown", onKeydown, true);
    viewerProtectionCleanup = null;
  };
}

function detachVaultProtection() {
  if (viewerProtectionCleanup) viewerProtectionCleanup();
}

function cleanUpVaultViewer() {
  viewerRequestId += 1;
  if (viewerAbortController) {
    viewerAbortController.abort();
    viewerAbortController = null;
  }
  detachVaultProtection();
  if (viewerPdfDoc) {
    try {
      void viewerPdfDoc.destroy();
    } catch {
      // Ignore pdf.js cleanup errors.
    }
    viewerPdfDoc = null;
  }
  if (viewerObjectUrl) {
    URL.revokeObjectURL(viewerObjectUrl);
    viewerObjectUrl = "";
  }
  const media = document.getElementById("vault-material-media");
  if (media) media.replaceChildren();
}

export function closeVaultViewer() {
  const dialog = document.getElementById("vault-viewer-dialog");
  cleanUpVaultViewer();
  if (dialog && dialog.open) dialog.close();
  syncBodyScrollLock();
}

export function closeVaultViewerIfOpen() {
  const dialog = document.getElementById("vault-viewer-dialog");
  if (dialog && dialog.open) closeVaultViewer();
}

function drawTiledCanvasWatermark(ctx, cssWidth, cssHeight, outputScale, lines) {
  ctx.save();
  ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0);
  ctx.globalAlpha = 0.085;
  ctx.fillStyle = "#0b2545";
  ctx.font = '600 14px "DM Sans", "Noto Sans Devanagari", sans-serif';
  ctx.textAlign = "center";

  const stepX = 250;
  const stepY = 150;
  ctx.translate(cssWidth / 2, cssHeight / 2);
  ctx.rotate(-Math.PI / 7);
  const span = Math.hypot(cssWidth, cssHeight);
  for (let y = -span; y <= span; y += stepY) {
    const rowOffset = Math.round(y / stepY) % 2 === 0 ? 0 : stepX / 2;
    for (let x = -span - stepX; x <= span + stepX; x += stepX) {
      ctx.fillText(lines.line1, x + rowOffset, y);
      ctx.fillText(lines.line2, x + rowOffset, y + 18);
    }
  }
  ctx.restore();
}

function createWatermarkOverlay(lines) {
  const overlay = document.createElement("div");
  overlay.className = "vault-watermark-overlay";
  overlay.setAttribute("aria-hidden", "true");
  let content = "";
  for (let i = 0; i < 24; i += 1) {
    content += `<span>${escapeHtml(lines.line1)}<br>${escapeHtml(lines.line2)}</span>`;
  }
  overlay.innerHTML = content;
  return overlay;
}

async function renderVaultPdf(blob, requestId) {
  const pdfjs = await loadVaultPdfJs();
  if (requestId !== viewerRequestId) return;

  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    isEvalSupported: false
  }).promise;
  if (requestId !== viewerRequestId) {
    void pdf.destroy();
    return;
  }

  viewerPdfDoc = pdf;
  const media = document.getElementById("vault-material-media");
  if (!media) return;
  media.replaceChildren();
  media.classList.add("is-pdf");

  const lines = getWatermarkLines();
  const containerWidth = Math.max(300, Math.min(920, (media.clientWidth || 860) - 32));

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    if (requestId !== viewerRequestId) return;
    setVaultViewerStatus(`Rendering page ${pageNumber} of ${pdf.numPages}...`);

    const page = await pdf.getPage(pageNumber);
    if (requestId !== viewerRequestId) return;

    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.max(0.8, containerWidth / baseViewport.width));
    const viewport = page.getViewport({ scale });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);

    const wrapper = document.createElement("div");
    wrapper.className = "vault-page-sheet";

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    canvas.setAttribute("aria-label", `Page ${pageNumber} of ${pdf.numPages}`);
    canvas.oncontextmenu = () => false;
    canvas.ondragstart = () => false;

    const context = canvas.getContext("2d", { alpha: false });
    await page.render({
      canvasContext: context,
      viewport,
      transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined
    }).promise;

    if (requestId !== viewerRequestId) return;

    drawTiledCanvasWatermark(context, viewport.width, viewport.height, outputScale, lines);
    wrapper.append(canvas);
    wrapper.append(createWatermarkOverlay(lines));
    media.append(wrapper);
  }

  if (requestId === viewerRequestId) setVaultViewerStatus("");
}

async function fetchVaultBlobUrl(itemId) {
  const client = getClient();
  const fileUrl = await resolveUnlockedVaultFileUrl(client, itemId);
  return resolveVaultMaterialUrl(fileUrl, SUPABASE_PROJECT_URL).href;
}

async function openVaultMaterial(item) {
  const itemId = String(item.id || "");
  const session = getSession();
  if (!isStudent() || !session || !itemId || !unlockedItemIds.has(itemId)) {
    setStatus(document.getElementById("vault-action-status"), "Unlock this material before opening it in the protected viewer.", "neutral");
    return;
  }

  const dialog = document.getElementById("vault-viewer-dialog");
  if (!dialog) return;

  cleanUpVaultViewer();
  const requestId = viewerRequestId;
  viewerAbortController = new AbortController();
  const signal = viewerAbortController.signal;

  document.getElementById("vault-viewer-title").textContent = item.title || "Study material";
  const { line1 } = getWatermarkLines();
  const subLabel = document.getElementById("vault-viewer-watermark-label");
  if (subLabel) subLabel.textContent = `Watermarked for ${line1}`;

  const media = document.getElementById("vault-material-media");
  if (media) {
    media.classList.remove("is-pdf");
    media.replaceChildren();
  }

  setVaultViewerStatus("Opening material...");
  attachVaultProtection(dialog);

  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  document.body.classList.add("modal-open");

  let renderingPdf = false;
  try {
    const url = await fetchVaultBlobUrl(itemId);
    if (requestId !== viewerRequestId) return;

    const headers = {};
    if (url.startsWith(`${SUPABASE_PROJECT_URL}/storage/v1/object/authenticated/`)) {
      headers.apikey = SUPABASE_ANON_KEY;
      headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
    }

    const response = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      headers,
      signal
    });

    if (requestId !== viewerRequestId) return;
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("The material file is private or your account does not have permission to access it.");
      }
      if (response.status === 404) {
        throw new Error("The material file could not be found in Study Vault storage.");
      }
      throw new Error(`The material file could not be loaded (storage returned ${response.status}).`);
    }

    const blob = await response.blob();
    if (requestId !== viewerRequestId) return;

    const type = getVaultMaterialType(url, blob);
    if (type === "application/pdf") {
      setVaultViewerStatus("Rendering PDF pages...");
      renderingPdf = true;
      await renderVaultPdf(blob, requestId);
      renderingPdf = false;
      if (requestId === viewerRequestId) setVaultViewerStatus("");
    } else if (type.startsWith("image/")) {
      viewerObjectUrl = URL.createObjectURL(blob);
      const wrapper = document.createElement("div");
      wrapper.className = "vault-page-sheet vault-image-sheet";
      const image = document.createElement("img");
      image.alt = item.title || "Study material page";
      image.draggable = false;
      image.oncontextmenu = () => false;
      image.onload = () => {
        if (requestId === viewerRequestId) setVaultViewerStatus("");
      };
      image.onerror = () => {
        if (requestId === viewerRequestId) {
          setVaultViewerStatus("The material image could not be displayed.", true);
        }
      };
      image.src = viewerObjectUrl;
      wrapper.append(image);
      wrapper.append(createWatermarkOverlay(getWatermarkLines()));
      if (media) media.replaceChildren(wrapper);
      setVaultViewerStatus("Loading image...");
    } else {
      throw new Error("This material type cannot be opened in the protected reader.");
    }
  } catch (error) {
    if (error?.name === "AbortError" || requestId !== viewerRequestId) return;
    console.error("Unable to open Study Vault material:", error);
    setVaultViewerStatus(getVaultViewerErrorMessage(error, renderingPdf), true);
  }
}

window.addEventListener("northstar:session-changed", () => {
  closeVaultViewerIfOpen();
});
