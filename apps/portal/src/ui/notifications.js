import { STORAGE_KEYS } from "../lib/constants.js";
import { baseClient } from "../lib/supabase.js";
import { escapeHtml, icon, closeModal, openModal, setStatus, showToast, formatRelativeTime } from "./dom.js";
import { getRollNumber, getSession, isLoggedIn, isStudent } from "./session.js";

let latestItems = [];
let latestNotices = [];
let refreshTimer = null;
let navigateHandler = null;

function storageKey() {
  const session = getSession();
  const identity = session
    ? `${String(session.division || "unknown").toLowerCase()}:${getRollNumber()}`
    : "guest";
  return `${STORAGE_KEYS.notificationStatePrefix}${encodeURIComponent(identity)}`;
}

function readSavedState() {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return { readKeys: [], knownKeys: [] };
    const parsed = JSON.parse(raw);
    return {
      readKeys: Array.isArray(parsed.readKeys) ? parsed.readKeys.map(String) : [],
      knownKeys: Array.isArray(parsed.knownKeys) ? parsed.knownKeys.map(String) : []
    };
  } catch {
    return { readKeys: [], knownKeys: [] };
  }
}

function writeSavedState(state) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify({
      readKeys: state.readKeys.slice(-500),
      knownKeys: state.knownKeys.slice(-500)
    }));
  } catch {
    // Ignore storage errors.
  }
}

export function getActivePortalNotices() {
  return latestNotices;
}

export async function fetchPortalNotices() {
  let result = await baseClient
    .from("PortalNotices")
    .select("notice_id, notice_text, target_at, is_active, created_at, updated_at")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(30);

  if (result.error && /created_at/i.test(String(result.error.message || ""))) {
    result = await baseClient
      .from("PortalNotices")
      .select("notice_id, notice_text, target_at, is_active, updated_at")
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(30);
  }
  if (result.error || !Array.isArray(result.data)) return latestNotices;

  latestNotices = result.data
    .filter((row) => row && row.is_active !== false && String(row.notice_text || "").trim())
    .map((row) => ({
      ...row,
      created_at: row.created_at || row.updated_at || null
    }));
  renderPortalNoticeBanner();
  return latestNotices;
}

export function renderPortalNoticeBanner() {
  const container = document.getElementById("portal-notices-banner");
  if (!container) return;
  if (!latestNotices.length) {
    container.innerHTML = "";
    container.hidden = true;
    return;
  }
  container.hidden = false;
  container.innerHTML = latestNotices
    .slice(0, 3)
    .map((notice) => {
      const target = notice.target_at ? formatRelativeTime(notice.target_at) : "";
      return `<div class="portal-notice-item" role="status">
        <span class="portal-notice-icon">${icon("megaphone", 19)}</span>
        <div class="portal-notice-body">
          <span class="portal-notice-eyebrow">Portal announcement</span>
          <p class="portal-notice-text">${escapeHtml(notice.notice_text)}</p>
          ${notice.target_at ? `<span class="portal-notice-meta">Target date: ${escapeHtml(new Date(notice.target_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</span>` : ""}
          ${target && !notice.target_at ? `<span class="portal-notice-meta">${escapeHtml(target)}</span>` : ""}
        </div>
      </div>`;
    })
    .join("");
}

async function collectNotificationItems() {
  const client = baseClient;
  const [notesRes, pollsRes, quizzesRes] = await Promise.all([
    client.from("notes").select("id, title, subject, created_at").order("created_at", { ascending: false }).limit(6),
    client.from("polls").select("poll_id, question, created_at").order("created_at", { ascending: false }).limit(6),
    client.from("quizzes").select("id, subject, topic, created_at").order("created_at", { ascending: false }).limit(6)
  ]);

  await fetchPortalNotices();

  const items = [];
  for (const notice of latestNotices) {
    items.push({
      key: `notice:${notice.notice_id || notice.notice_text}`,
      title: "Portal announcement",
      message: String(notice.notice_text).slice(0, 140),
      route: "/",
      createdAt: notice.created_at || new Date().toISOString(),
      iconName: "megaphone"
    });
  }
  if (!notesRes.error) {
    for (const note of notesRes.data || []) {
      items.push({
        key: `note:${note.id}`,
        title: `New ${note.subject ? `${note.subject} ` : ""}note`,
        message: note.title || "Untitled note",
        route: "/notes",
        createdAt: note.created_at,
        iconName: "notes"
      });
    }
  }
  if (!pollsRes.error) {
    for (const poll of pollsRes.data || []) {
      items.push({
        key: `poll:${poll.poll_id}`,
        title: "Class poll",
        message: poll.question || "Open a new poll",
        route: "/polls",
        createdAt: poll.created_at,
        iconName: "poll"
      });
    }
  }
  if (!quizzesRes.error) {
    for (const quiz of quizzesRes.data || []) {
      items.push({
        key: `quiz:${quiz.id}`,
        title: `New quiz: ${quiz.subject || "General"}`,
        message: quiz.topic || "Published quiz",
        route: "/quizzes",
        createdAt: quiz.created_at,
        iconName: "quiz"
      });
    }
  }

  items.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  latestItems = items.slice(0, 24);

  const saved = readSavedState();
  const currentKeys = new Set(latestItems.map((item) => item.key));
  // Items already known from previous sessions stay read unless they are new; unread items are tracked explicitly.
  const readSet = new Set(saved.readKeys);
  const nextKnown = new Set(saved.knownKeys);
  for (const item of latestItems) {
    if (!nextKnown.has(item.key)) {
      nextKnown.add(item.key);
      if (saved.knownKeys.length > 0 || readSet.has(item.key)) {
        // Keep brand-new items unread on first load for real feedback; guests see them as fresh.
      }
    }
  }
  // Remove stale read keys not in current items to keep storage compact.
  const nextRead = [...readSet].filter((key) => currentKeys.has(key) || nextKnown.has(key));
  writeSavedState({ readKeys: nextRead, knownKeys: [...nextKnown] });
  renderNotificationDropdown();
}

function isItemRead(key, saved) {
  return saved.readKeys.includes(key);
}

function renderNotificationDropdown() {
  const listEl = document.getElementById("notification-list");
  const badgeEl = document.getElementById("notification-badge");
  const emptyEl = document.getElementById("notification-empty");
  if (!listEl) return;

  const saved = readSavedState();
  const unreadCount = latestItems.filter((item) => !isItemRead(item.key, saved)).length;

  if (badgeEl) {
    badgeEl.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    badgeEl.hidden = unreadCount === 0;
  }

  listEl.innerHTML = latestItems.length
    ? latestItems
        .map((item) => {
          const read = isItemRead(item.key, saved);
          return `<li class="notification-row">
            <button type="button" class="notification-item${read ? " is-read" : " is-unread"}" data-notification-key="${escapeHtml(item.key)}" data-notification-route="${escapeHtml(item.route)}">
              <span class="notification-item-icon">${icon(item.iconName, 18)}</span>
              <span class="notification-item-body">
                <span class="notification-item-top">
                  <strong class="notification-item-title">${escapeHtml(item.title)}</strong>
                  ${read ? "" : '<span class="unread-dot" aria-label="Unread"></span>'}
                </span>
                <span class="notification-item-message">${escapeHtml(item.message)}</span>
                <span class="notification-item-time">${escapeHtml(formatRelativeTime(item.createdAt))}</span>
              </span>
            </button>
          </li>`;
        })
        .join("")
    : "";
  if (emptyEl) emptyEl.hidden = latestItems.length > 0;
}

export function closeNotificationDropdown() {
  const menu = document.getElementById("notifications-menu");
  const bell = document.getElementById("notifications-bell");
  if (menu) menu.hidden = true;
  if (bell) bell.setAttribute("aria-expanded", "false");
}

export function toggleNotificationDropdown() {
  const menu = document.getElementById("notifications-menu");
  const bell = document.getElementById("notifications-bell");
  if (!menu || !bell) return;
  const willOpen = menu.hidden;
  menu.hidden = !willOpen;
  bell.setAttribute("aria-expanded", String(willOpen));
  if (willOpen) {
    void collectNotificationItems();
  }
}

export function openNotificationPermissionModal() {
  closeNotificationDropdown();
  const modal = document.getElementById("notification-modal");
  const status = document.getElementById("notification-modal-status");
  const enableBtn = document.getElementById("notification-modal-enable");
  if (!modal) return;
  setStatus(status, "", "neutral");
  if (enableBtn) {
    const granted = "Notification" in window && Notification.permission === "granted";
    enableBtn.textContent = granted ? "Notifications Enabled" : "Enable Notifications";
    enableBtn.disabled = false;
  }
  openModal(modal);
}

async function handleEnableNotifications() {
  const status = document.getElementById("notification-modal-status");
  const enableBtn = document.getElementById("notification-modal-enable");
  setStatus(status, "", "neutral");

  if (!("Notification" in window)) {
    try { localStorage.setItem(STORAGE_KEYS.notificationsEnabled, "true"); } catch {}
    setStatus(status, "Browser alerts aren't supported here, but new activity will always appear in your notification bell.", "neutral");
    return;
  }

  if (enableBtn) {
    enableBtn.disabled = true;
    enableBtn.textContent = "Requesting permission...";
  }

  try {
    const permission = await Notification.requestPermission();
    try {
      localStorage.setItem(STORAGE_KEYS.notificationsEnabled, String(permission === "granted"));
    } catch {}
    if (permission === "granted") {
      if (enableBtn) enableBtn.textContent = "Notifications Enabled";
      setStatus(status, "Notifications are enabled. We'll let you know when new study material arrives.", "success");
      showToast("Notifications enabled.", "success");
    } else {
      if (enableBtn) enableBtn.textContent = "Enable Notifications";
      setStatus(
        status,
        "Permission wasn't granted. You can allow notifications later in your browser's site settings.",
        "neutral"
      );
    }
  } catch {
    if (enableBtn) enableBtn.textContent = "Enable Notifications";
    setStatus(status, "We couldn't request notification permission right now. Try again from your browser settings.", "neutral");
  } finally {
    if (enableBtn) enableBtn.disabled = false;
  }
}

export function initNotifications({ navigate }) {
  navigateHandler = navigate;

  const bell = document.getElementById("notifications-bell");
  bell?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleNotificationDropdown();
  });

  document.getElementById("notifications-menu")?.addEventListener("click", (event) => {
    event.stopPropagation();
    const markAllBtn = event.target.closest("[data-mark-all-read]");
    if (markAllBtn) {
      const saved = readSavedState();
      const keys = new Set([...saved.readKeys, ...latestItems.map((item) => item.key)]);
      writeSavedState({ readKeys: [...keys], knownKeys: saved.knownKeys });
      renderNotificationDropdown();
      return;
    }
    if (event.target.closest("[data-open-notification-settings]")) {
      openNotificationPermissionModal();
      return;
    }
    const itemBtn = event.target.closest("[data-notification-key]");
    if (itemBtn) {
      const key = itemBtn.dataset.notificationKey;
      const route = itemBtn.dataset.notificationRoute || "/";
      const saved = readSavedState();
      const keys = new Set([...saved.readKeys, key]);
      writeSavedState({ readKeys: [...keys], knownKeys: saved.knownKeys });
      renderNotificationDropdown();
      closeNotificationDropdown();
      navigateHandler?.(route);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest?.(".notifications-wrapper")) {
      closeNotificationDropdown();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeNotificationDropdown();
  });

  document.getElementById("notification-modal-enable")?.addEventListener("click", () => {
    void handleEnableNotifications();
  });

  void collectNotificationItems();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.visibilityState === "visible") void collectNotificationItems();
  }, 90_000);

  window.addEventListener("focus", () => {
    if (isLoggedIn()) void collectNotificationItems();
  });
}

export function maybeShowInitialNotificationPrompt() {
  if (!isStudent()) return;
  try {
    const answeredKey = `${STORAGE_KEYS.notificationPromptAnswered}.${encodeURIComponent(getRollNumber())}`;
    if (localStorage.getItem(answeredKey)) return;
    if ("Notification" in window && Notification.permission === "granted") return;
    localStorage.setItem(answeredKey, "true");
    window.setTimeout(() => {
      // Only show if no other modal is open.
      const anyModalOpen = [...document.querySelectorAll(".modal-backdrop")].some((el) => !el.hidden);
      if (!anyModalOpen) openNotificationPermissionModal();
    }, 1200);
  } catch {
    // Ignore storage failures.
  }
}

export function resetNotificationCache() {
  latestItems = [];
  renderNotificationDropdown();
}
