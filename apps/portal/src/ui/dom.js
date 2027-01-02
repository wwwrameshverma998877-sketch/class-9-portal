export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDate(value, options = { day: "numeric", month: "short", year: "numeric" }) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", options);
}

export function formatRelativeTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(value);
}

const ICON_PATHS = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
  moon: '<path d="M20.2 14.2A8.4 8.4 0 0 1 9.8 3.8a8.5 8.5 0 1 0 10.4 10.4Z"/>',
  bell: '<path d="M18 8.5a6 6 0 0 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 18 8.5Z"/><path d="M13.7 19.5a2 2 0 0 1-3.4 0"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.3c-.5-.8-1.5-1.2-2.8-1.2-1.6 0-2.7.8-2.7 1.9 0 2.7 5.6 1.3 5.6 4 0 1.1-1.2 1.9-2.9 1.9-1.3 0-2.4-.5-2.9-1.3M12 6.2v11.6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  user: '<circle cx="12" cy="8" r="3.8"/><path d="M4.8 20c.7-3.6 3.4-5.5 7.2-5.5s6.5 1.9 7.2 5.5"/>',
  home: '<path d="m3 11 9-7.5 9 7.5"/><path d="M5.5 9.5V20h13V9.5"/>',
  quiz: '<path d="M6 4h12v16H6z"/><path d="M9 8.5h6M9 12h6M9 15.5h3.5"/>',
  qa: '<path d="M20 12a8 8 0 0 1-11.5 7.2L4 20l1-4.5A8 8 0 1 1 20 12Z"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2-2.3 3.2M12 16.8h.01"/>',
  poll: '<path d="M4 20h16"/><path d="M7 16v-4M12 16V6M17 16v-7"/>',
  notes: '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8.5 12.5h7M8.5 16.5h5"/>',
  vault: '<rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5v2.5"/>',
  unlock: '<rect x="4" y="10.5" width="16" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 7.8-1.2M12 14.5v2.5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-4.8L4 8.5"/><path d="M4 4v4.5h4.5M4 13a8 8 0 0 0 14 4.8L20 15.5"/><path d="M20 20v-4.5h-4.5"/>',
  arrowRight: '<path d="M5 12h14m0 0-5.5-5.5M19 12l-5.5 5.5"/>',
  arrowLeft: '<path d="M19 12H5m0 0 5.5-5.5M5 12l5.5 5.5"/>',
  logout: '<path d="M9 21H5.5A1.5 1.5 0 0 1 4 19.5v-15A1.5 1.5 0 0 1 5.5 3H9"/><path d="m15 16 4-4-4-4M19 12H9"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1-2.1 2.1-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V20h-3v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1-2.1-2.1.1-.1A1.6 1.6 0 0 0 6.6 15a1.6 1.6 0 0 0-1.5-1H5v-3h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 2.1-2.1.1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.5V5h3v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1 2.1 2.1-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.5 1h.1v3h-.1a1.6 1.6 0 0 0-1.5 1Z"/>',
  sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>',
  trophy: '<path d="M8 21h8m-4-4v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v1a3 3 0 0 0 3 3m10-4h3v1a3 3 0 0 1-3 3"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V13m0 3.5h.01"/>',
  downloadOff: '<path d="M12 3v6m0 4v8m-4-4 4 4 4-4M5 5l14 14"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 7.8 7.5 9.5 4.3-1.7 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  megaphone: '<path d="M4 10v4h3l9 4V6l-9 4H4Z"/><path d="M19 9.5a4 4 0 0 1 0 5M7 14.5l1 4.5h2.5l-.8-4"/>'
};

export function icon(name, size = 20, extraClass = "") {
  const body = ICON_PATHS[name] || ICON_PATHS.sparkles;
  return `<svg class="icon ${escapeHtml(extraClass)}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

let toastContainer = null;

export function showToast(message, tone = "info") {
  if (!toastContainer) {
    toastContainer = document.createElement("div");
    toastContainer.className = "toast-stack";
    toastContainer.setAttribute("aria-live", "polite");
    document.body.append(toastContainer);
  }
  const toast = document.createElement("div");
  toast.className = `toast toast-${tone}`;
  toast.setAttribute("role", tone === "error" ? "alert" : "status");
  const iconName = tone === "success" ? "check" : tone === "error" ? "alert" : "coin";
  toast.innerHTML = `<span class="toast-icon">${icon(iconName, 18)}</span><span class="toast-text">${escapeHtml(message)}</span><button type="button" class="toast-close" aria-label="Dismiss">${icon("close", 15)}</button>`;
  const remove = () => toast.remove();
  toast.querySelector(".toast-close").addEventListener("click", remove);
  toastContainer.append(toast);
  window.setTimeout(remove, 4200);
}

export function setStatus(element, message, tone = "neutral") {
  if (!element) return;
  element.textContent = message || "";
  element.dataset.tone = tone;
  element.hidden = !message;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const pendingModalCloses = new WeakMap();

function cancelPendingClose(modalEl) {
  const cancel = pendingModalCloses.get(modalEl);
  if (!cancel) return;
  pendingModalCloses.delete(modalEl);
  cancel();
}

export function openModal(modalEl) {
  if (!modalEl) return;
  if (!modalEl.hidden && modalEl.classList.contains("is-open")) return;
  cancelPendingClose(modalEl);
  modalEl.classList.remove("is-closing");
  modalEl.hidden = false;
  modalEl.classList.remove("is-open");
  syncBodyScrollLock();
  const focusTarget = modalEl.querySelector("[data-autofocus], input:not([type='hidden']):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(.modal-close):not(:disabled)");
  window.requestAnimationFrame(() => {
    if (modalEl.hidden) return;
    modalEl.classList.add("is-open");
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  });
}

export function closeModal(modalEl) {
  if (!modalEl || modalEl.hidden) return;
  cancelPendingClose(modalEl);
  let cleanup = () => {};
  const finish = () => {
    cleanup();
    if (modalEl.hidden) return;
    modalEl.hidden = true;
    modalEl.classList.remove("is-open", "is-closing");
    modalEl.dispatchEvent(new CustomEvent("modal:close"));
    syncBodyScrollLock();
  };
  if (prefersReducedMotion()) { finish(); return; }
  modalEl.classList.remove("is-open");
  modalEl.classList.add("is-closing");
  let done = false;
  let timer = null;
  const onDone = (event) => {
    if (done) return;
    if (event && event.target !== modalEl) return;
    if (event && event.propertyName && event.propertyName !== "opacity") return;
    finish();
  };
  cleanup = () => {
    done = true;
    modalEl.removeEventListener("transitionend", onDone);
    if (timer !== null) window.clearTimeout(timer);
    if (pendingModalCloses.get(modalEl) === cleanup) pendingModalCloses.delete(modalEl);
  };
  modalEl.addEventListener("transitionend", onDone);
  timer = window.setTimeout(onDone, 260);
  pendingModalCloses.set(modalEl, cleanup);
}

export function syncBodyScrollLock() {
  const anyBackdropOpen = [...document.querySelectorAll(".modal-backdrop")].some((el) => !el.hidden);
  const anyDialogOpen = Boolean(document.querySelector("dialog[open]"));
  document.body.classList.toggle("modal-open", anyBackdropOpen || anyDialogOpen);
}

export function initGlobalModalBehaviors(onEscapeTop) {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (typeof onEscapeTop === "function" && onEscapeTop(event)) return;
    const openModals = [...document.querySelectorAll(".modal-backdrop")].filter((el) => !el.hidden);
    const top = openModals[openModals.length - 1];
    if (top) {
      closeModal(top);
    }
  });

  document.addEventListener("click", (event) => {
    const backdrop = event.target.closest?.(".modal-backdrop");
    if (backdrop && event.target === backdrop) {
      if (backdrop.dataset.locked === "true") return;
      closeModal(backdrop);
    }
    const closer = event.target.closest?.("[data-close-modal]");
    if (closer) {
      closeModal(closer.closest(".modal-backdrop"));
    }
  });
}

let confirmResolver = null;

export function initConfirmDialog() {
  const modal = document.getElementById("confirm-modal");
  if (!modal) return;
  modal.querySelector("[data-confirm-accept]")?.addEventListener("click", () => {
    const resolve = confirmResolver;
    confirmResolver = null;
    closeModal(modal);
    resolve?.(true);
  });
  modal.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => {
    const resolve = confirmResolver;
    confirmResolver = null;
    closeModal(modal);
    resolve?.(false);
  });
  modal.addEventListener("modal:close", () => {
    if (confirmResolver) {
      const resolve = confirmResolver;
      confirmResolver = null;
      resolve(false);
    }
  });
}

export function confirmDialog({ title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", tone = "primary" }) {
  const modal = document.getElementById("confirm-modal");
  if (!modal) return Promise.resolve(window.confirm(message));
  document.getElementById("confirm-modal-title").textContent = title || "Please confirm";
  document.getElementById("confirm-modal-message").textContent = message || "";
  const acceptBtn = modal.querySelector("[data-confirm-accept]");
  const cancelBtn = modal.querySelector("[data-confirm-cancel]");
  acceptBtn.textContent = confirmLabel;
  cancelBtn.textContent = cancelLabel;
  acceptBtn.className = `btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`;
  if (confirmResolver) {
    const prev = confirmResolver;
    confirmResolver = null;
    prev(false);
  }
  openModal(modal);
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

export function getInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "S";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
