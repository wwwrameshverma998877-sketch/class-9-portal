function createEmptyNotificationState() {
  return {
    lastCheckedAt: 0,
    items: [],
    knownPollIds: null,
    noticeFingerprints: []
  };
}

function getNotificationStorageKey(session) {
  const identity = `${String(session.division || "unknown").trim().toLowerCase()}:${String(getRollNo(session) || "unknown").trim()}`;
  return `${NOTIFICATION_STATE_PREFIX}${encodeURIComponent(identity)}`;
}

function readNotificationState(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return createEmptyNotificationState();
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return createEmptyNotificationState();
    const items = Array.isArray(saved.items) ? saved.items.filter((item) => {
      return item
        && item.key
        && item.title
        && ["home", "doubts", "polls"].includes(item.panel)
        && Number.isFinite(Number(item.createdAt));
    }).map((item) => ({
      ...item,
      key: String(item.key),
      title: String(item.title),
      message: String(item.message || ""),
      createdAt: Number(item.createdAt),
      unread: Boolean(item.unread)
    })).slice(0, 50) : [];
    return {
      lastCheckedAt: Number.isFinite(saved.lastCheckedAt) ? saved.lastCheckedAt : 0,
      items,
      knownPollIds: Array.isArray(saved.knownPollIds) ? saved.knownPollIds.map(String) : null,
      noticeFingerprints: Array.isArray(saved.noticeFingerprints)
        ? saved.noticeFingerprints.filter((item) => typeof item === "string")
        : (typeof saved.noticeFingerprint === "string" && saved.noticeFingerprint ? [saved.noticeFingerprint] : [])
    };
  } catch (error) {
    console.error("Unable to read saved notifications.", error);
    return createEmptyNotificationState();
  }
}

function persistNotificationState() {
  if (!notificationStateKey) return;
  try {
    localStorage.setItem(notificationStateKey, JSON.stringify(notificationState));
  } catch (error) {
    console.error("Unable to save notification state.", error);
  }
}

function initializeNotificationState(session) {
  notificationStateKey = getNotificationStorageKey(session);
  notificationState = readNotificationState(notificationStateKey);
  if (!notificationState.lastCheckedAt) notificationState.lastCheckedAt = Date.now();
  closeNotificationPopover();
  persistNotificationState();
  renderNotificationCenter();
}

function addNotification({ key, title, message, panel, createdAt = Date.now() }) {
  if (!notificationStateKey || !key || notificationState.items.some((item) => item.key === String(key))) return;
  const timestamp = new Date(createdAt).getTime();
  const createdAtMs = Number.isFinite(timestamp) ? timestamp : Date.now();
  const notification = {
    key: String(key),
    title: String(title || "New notification"),
    message: String(message || ""),
    panel,
    createdAt: createdAtMs,
    unread: readProfileNotificationsPreference() && createdAtMs > notificationState.lastCheckedAt
  };
  notificationState.items.push(notification);
  notificationState.items.sort((left, right) => right.createdAt - left.createdAt);
  notificationState.items = notificationState.items.slice(0, 50);
  persistNotificationState();
  renderNotificationCenter();
  if (notification.unread) void deliverSystemNotification(notification);
}

function observeNewPolls(polls) {
  if (!notificationStateKey) return;
  const pollIds = polls.map((poll) => String(poll.poll_id));
  if (Array.isArray(notificationState.knownPollIds)) {
    const knownPolls = new Set(notificationState.knownPollIds);
    polls.forEach((poll) => {
      const pollId = String(poll.poll_id);
      if (knownPolls.has(pollId)) return;
      addNotification({
        key: `poll:${pollId}`,
        title: "New class poll",
        message: poll.title || poll.question || "A new class poll is available.",
        panel: "polls",
        createdAt: poll.created_at || Date.now()
      });
    });
  }
  notificationState.knownPollIds = pollIds.slice(0, 500);
  persistNotificationState();
}

function observePortalNotices(notices) {
  if (!notificationStateKey) return;
  const list = Array.isArray(notices) ? notices : [];
  const fingerprints = list
    .filter((notice) => notice?.is_active && notice.notice_text)
    .map((notice) => JSON.stringify([notice.notice_id || "", notice.notice_text, notice.target_at || ""]));
  const known = Array.isArray(notificationState.noticeFingerprints) ? notificationState.noticeFingerprints : [];
  if (!known.length) {
    notificationState.noticeFingerprints = fingerprints;
    persistNotificationState();
    return;
  }
  const knownSet = new Set(known);
  list.forEach((notice) => {
    if (!notice?.is_active || !notice.notice_text) return;
    const fingerprint = JSON.stringify([notice.notice_id || "", notice.notice_text, notice.target_at || ""]);
    if (knownSet.has(fingerprint)) return;
    addNotification({
      key: `notice:${notice.notice_id || fingerprint}:${Date.now()}`,
      title: "New class announcement",
      message: notice.notice_text,
      panel: "home",
      createdAt: notice.created_at || Date.now()
    });
  });
  notificationState.noticeFingerprints = fingerprints;
  persistNotificationState();
}

function isOwnedQuestion(question, session = activeSession) {
  if (!question || !session) return false;
  const questionRoll = String(question.standard || question.roll_number || question.rollNo || "").trim();
  const studentRoll = String(getRollNo(session) || "").trim();
  const questionName = String(question.author_name || question.author || "").trim().toLowerCase();
  const studentName = String(session.name || "").trim().toLowerCase();
  const sameDivision = !question.division || String(question.division).toLowerCase() === String(session.division || "").toLowerCase();
  return questionRoll === studentRoll && questionName === studentName && sameDivision;
}

function recordQuestionReplyNotification(reply) {
  if (!reply?.id || !activeSession) return;
  const question = allQuestions.find((item) => String(item.id) === String(reply.doubt_id));
  if (!isOwnedQuestion(question)) return;
  if (String(reply.answered_by || "").trim().toLowerCase() === String(activeSession.name || "").trim().toLowerCase()) return;
  const author = String(reply.answered_by || "A classmate").trim();
  addNotification({
    key: `reply:${reply.id}`,
    title: `New reply from ${author}`,
    message: reply.answer_text || "A classmate replied to your question.",
    panel: "doubts",
    createdAt: reply.created_at || Date.now()
  });
}

async function checkForRecentQuestionReplies(questions) {
  if (!notificationStateKey || !activeSession) return;
  const questionIds = questions.filter((question) => isOwnedQuestion(question)).map((question) => question.id).filter(Boolean);
  if (!questionIds.length) return;
  const { data: replies, error } = await supabaseClient
    .from("answers")
    .select("id, doubt_id, answered_by, answer_text, created_at")
    .in("doubt_id", questionIds)
    .gt("created_at", new Date(notificationState.lastCheckedAt).toISOString())
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("Unable to check for new replies to your questions.", error);
    return;
  }
  (replies || []).forEach(recordQuestionReplyNotification);
}

function renderNotificationCenter() {
  const bell = document.getElementById("notification-bell");
  const badge = document.getElementById("notification-unread-badge");
  const list = document.getElementById("notification-list");
  const empty = document.getElementById("notification-empty");
  const preferenceNote = document.getElementById("notification-preference-note");
  const markReadButton = document.getElementById("notification-mark-all-read");
  if (!bell || !badge || !list || !empty || !preferenceNote || !markReadButton) return;

  const notificationsEnabled = readProfileNotificationsPreference();
  const unreadCount = notificationsEnabled ? notificationState.items.filter((item) => item.unread).length : 0;
  badge.hidden = unreadCount === 0;
  badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  bell.setAttribute("aria-label", unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications");
  preferenceNote.hidden = notificationsEnabled;
  markReadButton.disabled = !notificationState.items.some((item) => item.unread);
  updateDeviceAlertControls();
  list.replaceChildren();

  notificationState.items.forEach((notification) => {
    const item = document.createElement("button");
    const dot = document.createElement("span");
    const copy = document.createElement("span");
    const title = document.createElement("span");
    const message = document.createElement("span");
    const time = document.createElement("time");
    const isUnread = notificationsEnabled && notification.unread;
    item.type = "button";
    item.className = `notification-item${isUnread ? " is-unread" : ""}`;
    item.setAttribute("role", "listitem");
    dot.className = "notification-item-dot";
    dot.setAttribute("aria-hidden", "true");
    copy.className = "notification-item-copy";
    title.className = "notification-item-title";
    title.textContent = notification.title;
    message.className = "notification-item-message";
    message.textContent = notification.message;
    time.className = "notification-item-time";
    time.dateTime = new Date(notification.createdAt).toISOString();
    time.textContent = formatTimestamp(time.dateTime);
    copy.append(title, message, time);
    item.append(dot, copy);
    item.addEventListener("click", () => {
      if (notification.unread) {
        notification.unread = false;
        persistNotificationState();
        renderNotificationCenter();
      }
      navigateToNotificationPanel(notification.panel);
      closeNotificationPopover();
      bell.focus();
    });
    list.appendChild(item);
  });
  empty.hidden = notificationState.items.length > 0;
}

function closeNotificationPopover() {
  const popover = document.getElementById("notification-popover");
  const bell = document.getElementById("notification-bell");
  if (!popover || !bell) return;
  popover.hidden = true;
  bell.setAttribute("aria-expanded", "false");
}

function getDeviceNotificationPermission() {
  try {
    if (typeof window === "undefined" || !("Notification" in window) || typeof window.Notification !== "function") return "unsupported";
    return window.Notification.permission || "default";
  } catch (error) {
    console.warn("System notification permission is unavailable.", error);
    return "unsupported";
  }
}

function updateDeviceAlertControls() {
  const button = document.getElementById("notification-enable-device-alerts");
  const status = document.getElementById("notification-device-status");
  if (!button || !status) return;
  const permission = getDeviceNotificationPermission();
  const requestSupported = permission !== "unsupported" && typeof window.Notification.requestPermission === "function";

  if (permission === "unsupported") {
    button.disabled = true;
    button.textContent = "Device Alerts Unavailable";
    status.textContent = "System alerts are not supported here; in-app notifications still work.";
  } else if (permission === "granted") {
    button.disabled = true;
    button.textContent = "Device Alerts Enabled";
    status.textContent = readProfileNotificationsPreference()
      ? "System alerts are enabled on this device."
      : "Permission is ready; turn on Notifications to receive alerts.";
  } else if (permission === "denied") {
    button.disabled = true;
    button.textContent = "Device Alerts Blocked";
    status.textContent = "System alerts are blocked in browser settings; in-app notifications still work.";
  } else if (!requestSupported) {
    button.disabled = true;
    button.textContent = "Device Alerts Unavailable";
    status.textContent = "This browser cannot request system notification permission.";
  } else {
    button.disabled = false;
    button.textContent = "Enable Device Alerts";
    status.textContent = readProfileNotificationsPreference()
      ? "Allow system alerts on this device."
      : "You can grant permission here; the Profile toggle still controls delivery.";
  }
}

async function requestDeviceAlertPermission() {
  const permission = getDeviceNotificationPermission();
  if (permission === "unsupported" || typeof window.Notification.requestPermission !== "function") {
    updateDeviceAlertControls();
    return;
  }
  if (permission !== "default") {
    updateDeviceAlertControls();
    return;
  }

  try {
    await window.Notification.requestPermission();
  } catch (error) {
    console.warn("Unable to request system notification permission.", error);
  }
  updateDeviceAlertControls();
}

function navigateToNotificationPanel(panel) {
  const tab = [...document.querySelectorAll(".dashboard-tab")]
    .find((dashboardTab) => dashboardTab.dataset.panel === panel);
  tab?.click();
}

async function deliverSystemNotification(notification) {
  const isDeliveryEnabled = () => readProfileNotificationsPreference() && getDeviceNotificationPermission() === "granted";
  if (!isDeliveryEnabled()) return;
  const options = {
    body: notification.message,
    icon: "/assets/icon.png",
    badge: "/assets/icon.png",
    tag: `northstar-${notification.key}`,
    renotify: false,
    timestamp: notification.createdAt,
    data: { panel: notification.panel }
  };

  let registration = null;
  if ("serviceWorker" in navigator && typeof navigator.serviceWorker.getRegistration === "function") {
    try {
      registration = await navigator.serviceWorker.getRegistration();
    } catch (error) {
      console.warn("Unable to find the service worker registration.", error);
    }
  }
  if (!isDeliveryEnabled()) return;
  if (registration && typeof registration.showNotification === "function") {
    try {
      await registration.showNotification(notification.title, options);
      return;
    } catch (error) {
      console.warn("Service worker notification failed; trying the browser fallback.", error);
    }
  }
  if (!isDeliveryEnabled()) return;
  try {
    if (typeof window.Notification === "function") {
      const systemNotification = new window.Notification(notification.title, options);
      systemNotification.onclick = () => {
        window.focus();
        navigateToNotificationPanel(notification.panel);
        systemNotification.close();
      };
    }
  } catch (error) {
    console.warn("System notifications are unavailable in this browser context.", error);
  }
}

function initializeNotificationCenter() {
  const bell = document.getElementById("notification-bell");
  const popover = document.getElementById("notification-popover");
  const center = document.getElementById("notification-center");
  if (!bell || !popover || !center) return;

  bell.addEventListener("click", () => {
    popover.hidden = !popover.hidden;
    bell.setAttribute("aria-expanded", String(!popover.hidden));
    if (!popover.hidden) document.getElementById("notification-mark-all-read")?.focus();
  });
  document.getElementById("notification-enable-device-alerts")?.addEventListener("click", () => {
    void requestDeviceAlertPermission();
  });
  document.getElementById("notification-mark-all-read")?.addEventListener("click", () => {
    const checkedAt = Date.now();
    notificationState.items.forEach((item) => {
      item.unread = false;
    });
    notificationState.lastCheckedAt = checkedAt;
    persistNotificationState();
    renderNotificationCenter();
  });
  document.addEventListener("click", (event) => {
    if (!center.contains(event.target)) closeNotificationPopover();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !popover.hidden) {
      closeNotificationPopover();
      bell.focus();
    }
  });
  renderNotificationCenter();
}

function getNotificationPromptAnsweredKey(session) {
  return `${getNotificationStorageKey(session)}${NOTIFICATION_PROMPT_ANSWERED_SUFFIX}`;
}

function hasAnsweredNotificationPrompt(session) {
  try {
    return ["allowed", "later"].includes(localStorage.getItem(getNotificationPromptAnsweredKey(session)));
  } catch (error) {
    console.error("Unable to read notification prompt preference.", error);
    return false;
  }
}

function recordNotificationPromptAnswer(session, answer) {
  try {
    localStorage.setItem(getNotificationPromptAnsweredKey(session), answer);
  } catch (error) {
    console.error("Unable to save notification prompt preference.", error);
  }
}

function closeNotificationPermissionPrompt() {
  const modal = document.getElementById("notification-permission-modal");
  if (!modal) return;
  modal.hidden = true;
  document.getElementById("notification-bell")?.focus();
}

function showNotificationPermissionPrompt(session) {
  if (!session || activeSession !== session || String(session.role || "").toLowerCase() === "admin" || hasAnsweredNotificationPrompt(session)) return;
  const modal = document.getElementById("notification-permission-modal");
  if (!modal || !modal.hidden) return;
  modal.hidden = false;
  document.getElementById("notification-permission-allow")?.focus();
}

function initializeNotificationPermissionPrompt() {
  const modal = document.getElementById("notification-permission-modal");
  const allowButton = document.getElementById("notification-permission-allow");
  const laterButton = document.getElementById("notification-permission-later");
  if (!modal || !allowButton || !laterButton) return;

  allowButton.addEventListener("click", () => {
    if (!activeSession) return;
    recordNotificationPromptAnswer(activeSession, "allowed");
    renderProfileNotificationsToggle(true);
    try {
      localStorage.setItem(PROFILE_NOTIFICATIONS_KEY, "true");
      setProfileSettingsMessage("Notifications enabled for this device.");
    } catch (error) {
      console.error("Unable to save the notification preference.", error);
      setProfileSettingsMessage("Notifications are enabled for this session but could not be saved.");
    }
    renderNotificationCenter();
    void requestDeviceAlertPermission();
    closeNotificationPermissionPrompt();
  });

  laterButton.addEventListener("click", () => {
    if (activeSession) recordNotificationPromptAnswer(activeSession, "later");
    closeNotificationPermissionPrompt();
  });

  modal.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      laterButton.click();
      return;
    }
    if (event.key !== "Tab") return;
    const firstButton = allowButton;
    const lastButton = laterButton;
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton.focus();
    }
  });
}

function initializeProfileSettings() {
  const notificationsEnabled = readProfileNotificationsPreference();
  renderProfileNotificationsToggle(notificationsEnabled);
  setProfileSettingsMessage(`Notifications ${notificationsEnabled ? "enabled" : "disabled"} for this device.`);
  renderProfileTheme(getProfileThemePreference());
  const appVersion = document.getElementById("profile-app-version");
  if (appVersion) appVersion.textContent = APP_VERSION;

  const activityButton = document.getElementById("profile-activity-button");
  activityButton?.addEventListener("click", () => {
    openProfileDialog("profile-activity-dialog");
    renderProfileActivity();
    void refreshProfileData(activeSession);
  });

  document.getElementById("profile-notifications-toggle")?.addEventListener("click", (event) => {
    const toggle = event.currentTarget;
    const enabled = toggle.getAttribute("aria-checked") !== "true";
    renderProfileNotificationsToggle(enabled);
    try {
      localStorage.setItem(PROFILE_NOTIFICATIONS_KEY, String(enabled));
      setProfileSettingsMessage(`Notifications ${enabled ? "enabled" : "disabled"} for this device.`);
    } catch (error) {
      console.error("Unable to save the notification preference.", error);
      setProfileSettingsMessage("The notification preference could not be saved on this device.");
    }
    renderProfileDeviceSettings(activeSession);
    if (enabled) void requestDeviceAlertPermission();
    renderNotificationCenter();
  });

  document.getElementById("profile-appearance-button")?.addEventListener("click", () => {
    renderProfileTheme(getProfileThemePreference());
    openProfileDialog("profile-appearance-dialog");
  });
  document.getElementById("profile-theme-dark")?.addEventListener("click", () => setProfileTheme("dark"));
  document.getElementById("profile-theme-light")?.addEventListener("click", () => setProfileTheme("light"));
  document.getElementById("profile-settings-button")?.addEventListener("click", () => {
    renderProfileDeviceSettings(activeSession);
    openProfileDialog("profile-device-settings-dialog");
  });
  document.getElementById("profile-clear-cache-button")?.addEventListener("click", () => {
    void clearLocalCacheAndRefresh();
  });
  document.getElementById("profile-about-button")?.addEventListener("click", () => {
    openProfileDialog("profile-about-dialog");
  });
  document.getElementById("profile-help-button")?.addEventListener("click", () => {
    openProfileDialog("profile-help-dialog");
  });
  document.getElementById("profile-report-issue-button")?.addEventListener("click", openProfileIssueComposer);
  document.getElementById("profile-logout-button")?.addEventListener("click", () => {
    if (!window.confirm("Are you sure you want to log out of Northstar on this device?")) return;
    document.querySelectorAll(".profile-dialog[open]").forEach(closeProfileDialog);
    void performLogout();
  });

  document.querySelectorAll(".profile-dialog").forEach((dialog) => {
    dialog.querySelectorAll("[data-profile-dialog-close]").forEach((button) => {
      button.addEventListener("click", () => closeProfileDialog(dialog));
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeProfileDialog(dialog);
    });
  });

  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#profile-view" && activeSession) {
      void refreshProfileData(activeSession);
    }
  });
}

function initializeProfileNoteTracking() {
  const notesList = document.getElementById("notes-list-container");
  if (!notesList) return;
  notesList.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const noteLink = event.target.closest("a.note-card-link");
    if (noteLink) {
      recordProfileNoteView(noteLink.dataset.noteId, noteLink.dataset.noteTitle);
      const studentId = getCoinStudentId();
      if (studentId && noteLink.dataset.noteId) {
        void awardCoins(studentId, 2, "note_open", noteLink.dataset.noteId, 5).catch(handleCoinAwardError);
      }
    }
  });
}

