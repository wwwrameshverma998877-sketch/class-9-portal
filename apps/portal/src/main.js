import { ROUTES, STORAGE_KEYS } from "./lib/constants.js";
import {
  closeModal,
  getInitials,
  icon,
  initConfirmDialog,
  initGlobalModalBehaviors,
  openModal,
  setStatus,
  showToast
} from "./ui/dom.js";
import {
  getSession,
  isLoggedIn,
  loginWithCredentials,
  onSessionChange,
  restoreSession
} from "./ui/session.js";
import { initWallet, refreshWallet } from "./ui/wallet.js";
import { initNotifications, maybeShowInitialNotificationPrompt, closeNotificationDropdown } from "./ui/notifications.js";
import { closeProfileModal, initProfileModal, openProfileModal } from "./ui/profile.js";
import { renderHomeView } from "./views/home.js";
import { renderQuizzesView } from "./views/quizzes.js";
import { renderQaView } from "./views/qa.js";
import { renderPollsView } from "./views/polls.js";
import { renderNotesView } from "./views/notes.js";
import { closeVaultViewerIfOpen, renderVaultView } from "./views/vault.js";

const ROUTE_TITLES = {
  "/": "Home",
  "/quizzes": "Quizzes",
  "/qa": "Q&A",
  "/polls": "Polls",
  "/notes": "Notes",
  "/vault": "Study Vault"
};

const FULL_WIDTH_ROUTES = new Set(["/qa", "/notes"]);

const VIEW_RENDERERS = {
  "/": renderHomeView,
  "/quizzes": renderQuizzesView,
  "/qa": renderQaView,
  "/polls": renderPollsView,
  "/notes": renderNotesView,
  "/vault": renderVaultView
};

let currentPath = "/";
let lastSessionSignature = null;

function normalizePath(rawPath) {
  let path = String(rawPath || "/").split("?")[0].split("#")[0];
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return ROUTES.some((route) => route.path === path) ? path : "/";
}

function applyTheme(theme, { persist = true } = {}) {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = normalized;
  document.documentElement.style.colorScheme = normalized;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.appearance, normalized);
    } catch {
      // Ignore storage errors.
    }
  }

  const themeColor = normalized === "light" ? "#f4f7fb" : "#0b1220";
  const metaThemes = document.querySelectorAll('meta[name="theme-color"]');
  if (metaThemes.length) {
    metaThemes.forEach((meta) => meta.setAttribute("content", themeColor));
  } else {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    meta.setAttribute("content", themeColor);
    document.head.appendChild(meta);
  }

  const toggleBtn = document.getElementById("theme-toggle");
  if (toggleBtn) {
    const label = normalized === "dark" ? "Switch to light theme" : "Switch to dark theme";
    toggleBtn.setAttribute("aria-label", label);
    toggleBtn.setAttribute("title", label);
  }
}

function initTheme() {
  const initial = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  applyTheme(initial, { persist: false });
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(next);
  });
}

function updateNavActiveState(path) {
  document.querySelectorAll("[data-nav-path]").forEach((link) => {
    const isActive = link.dataset.navPath === path;
    link.classList.toggle("is-active", isActive);
    if (isActive) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function closeMobileNav() {
  const nav = document.getElementById("mobile-nav");
  const btn = document.getElementById("mobile-menu-btn");
  if (nav) nav.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function renderCurrentRoute({ scrollTop = true } = {}) {
  const path = normalizePath(window.location.pathname);
  currentPath = path;

  if (window.location.pathname !== path) {
    window.history.replaceState({}, "", path);
  }

  closeVaultViewerIfOpen();
  closeMobileNav();
  closeNotificationDropdown();

  const main = document.getElementById("app-main");
  if (!main) return;

  main.classList.toggle("route-full-width", FULL_WIDTH_ROUTES.has(path));
  main.dataset.route = path;
  updateNavActiveState(path);
  document.title = `${ROUTE_TITLES[path] || "Home"} - Northstar Class 9`;

  const renderer = VIEW_RENDERERS[path] || renderHomeView;
  renderer(main, { navigate });

  // Smooth page transition (respects prefers-reduced-motion via CSS).
  main.classList.remove("page-transition-enter");
  void main.offsetWidth;
  main.classList.add("page-transition-enter");

  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (scrollTop) window.scrollTo({ top: 0, left: 0, behavior: reduceMotion ? "auto" : "smooth" });
}

export function navigate(path, { replace = false } = {}) {
  const clean = normalizePath(path);
  const target = clean === "/" ? "/" : clean;
  if (window.location.pathname !== target) {
    if (replace) window.history.replaceState({}, "", target);
    else window.history.pushState({}, "", target);
  }
  renderCurrentRoute();
}

function updateNavbarUser() {
  const session = getSession();
  const loginBtn = document.getElementById("navbar-login-btn");
  const avatar = document.getElementById("navbar-avatar");
  const nameEl = document.getElementById("navbar-user-name");
  const profileBtn = document.getElementById("navbar-profile-btn");

  if (session && isLoggedIn()) {
    if (loginBtn) loginBtn.hidden = true;
    if (avatar) avatar.textContent = getInitials(session.name);
    if (nameEl) nameEl.textContent = String(session.name || "Student").split(/\s+/)[0];
    if (profileBtn) profileBtn.title = `${session.name} · Profile & Settings`;
  } else {
    if (loginBtn) loginBtn.hidden = false;
    if (avatar) avatar.innerHTML = icon("user", 19);
    if (nameEl) nameEl.textContent = "Settings";
    if (profileBtn) profileBtn.title = "Profile & Settings";
  }
}

function getSessionSignature() {
  const session = getSession();
  if (!session) return "guest";
  return [session.name, session.role, session.division, session.roll_number].join("|");
}

function openLoginModal() {
  closeModal(document.getElementById("profile-modal"));
  closeMobileNav();
  closeNotificationDropdown();
  const modal = document.getElementById("login-modal");
  const statusEl = document.getElementById("login-status");
  const submitBtn = document.getElementById("login-submit-btn");
  if (!modal) return;

  if (statusEl) {
    statusEl.classList.remove("is-checking");
    statusEl.innerHTML = "";
  }
  setStatus(statusEl, "", "neutral");
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign In";
  }
  openModal(modal);
}

function initLoginForm() {
  document.getElementById("navbar-login-btn")?.addEventListener("click", openLoginModal);
  window.addEventListener("northstar:open-login", openLoginModal);

  document.getElementById("login-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const statusEl = document.getElementById("login-status");
    const submitBtn = document.getElementById("login-submit-btn");
    const division = String(document.getElementById("login-division")?.value || "").trim();
    const rollNo = String(document.getElementById("login-roll")?.value || "").trim();
    const accessCode = String(document.getElementById("login-access-code")?.value || "").trim();

    if (!division || !rollNo || !accessCode) {
      if (statusEl) {
        statusEl.classList.remove("is-checking");
        statusEl.innerHTML = "";
      }
      setStatus(statusEl, "Please choose your division and enter both your Roll Number and Access Code.", "neutral");
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Checking...";
    }

    // Neutral styling while checking access (never red/error or green/success).
    if (statusEl) {
      statusEl.dataset.tone = "neutral";
      statusEl.classList.add("is-checking");
      statusEl.hidden = false;
      statusEl.innerHTML = `<span class="status-spinner" aria-hidden="true"></span><span>Checking access...</span>`;
    }

    try {
      const result = await loginWithCredentials({ division, rollNo, accessCode });
      if (result.ok) {
        closeModal(document.getElementById("login-modal"));
        document.getElementById("login-form")?.reset();
        if (statusEl) {
          statusEl.classList.remove("is-checking");
          statusEl.innerHTML = "";
        }
        setStatus(statusEl, "", "neutral");
        showToast(`Welcome, ${result.session.name}!`, "success");
        maybeShowInitialNotificationPrompt();
      } else {
        if (statusEl) {
          statusEl.classList.remove("is-checking");
          statusEl.innerHTML = "";
        }
        setStatus(statusEl, result.message, "error");
      }
    } catch (error) {
      if (statusEl) {
        statusEl.classList.remove("is-checking");
        statusEl.innerHTML = "";
      }
      setStatus(statusEl, error?.message || "Sign-in failed. Please check your connection and try again.", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Sign In";
      }
    }
  });
}

function initNavigation() {
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-route-link]");
    if (link) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const url = new URL(link.href, window.location.origin);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      navigate(url.pathname);
      return;
    }

    if (event.target.closest("[data-open-login]")) {
      event.preventDefault();
      openLoginModal();
    }
  });

  document.getElementById("navbar-profile-btn")?.addEventListener("click", () => {
    openProfileModal("appearance");
  });

  document.getElementById("mobile-menu-btn")?.addEventListener("click", () => {
    const nav = document.getElementById("mobile-nav");
    const btn = document.getElementById("mobile-menu-btn");
    if (!nav || !btn) return;
    const willOpen = nav.hidden;
    nav.hidden = !willOpen;
    btn.setAttribute("aria-expanded", String(willOpen));
  });

  document.addEventListener("click", (event) => {
    const nav = document.getElementById("mobile-nav");
    const btn = document.getElementById("mobile-menu-btn");
    if (!nav || nav.hidden) return;
    if (nav.contains(event.target) || btn?.contains(event.target)) return;
    closeMobileNav();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMobileNav();
  });

  window.addEventListener("popstate", () => {
    renderCurrentRoute({ scrollTop: false });
  });
}

function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("Service worker registration skipped:", error);
    });
  });
}

function bootstrap() {
  initTheme();
  initGlobalModalBehaviors(() => false);
  initConfirmDialog();
  initNavigation();
  initLoginForm();

  // Restore saved session before first render so routes see the active user immediately.
  restoreSession();
  lastSessionSignature = getSessionSignature();

  initNotifications({ navigate });
  initProfileModal({
    onThemeChange: (theme) => applyTheme(theme),
    onLogout: () => {
      closeProfileModal();
    }
  });
  initWallet();

  onSessionChange(() => {
    updateNavbarUser();
    const signature = getSessionSignature();
    if (signature !== lastSessionSignature) {
      lastSessionSignature = signature;
      if (signature === "guest") closeProfileModal();
      renderCurrentRoute({ scrollTop: false });
      void refreshWallet();
    }
  });

  updateNavbarUser();
  renderCurrentRoute({ scrollTop: false });
  void refreshWallet();
  registerServiceWorker();
  void currentPath;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
