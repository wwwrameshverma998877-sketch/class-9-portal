function normalizePortalNotice(rawNotice) {
  if (!rawNotice || typeof rawNotice !== "object") return null;
  const text = typeof rawNotice.notice_text === "string" ? rawNotice.notice_text.trim() : "";
  if (!text) return null;
  return {
    notice_id: rawNotice.notice_id ? String(rawNotice.notice_id) : null,
    notice_text: text,
    target_at: typeof rawNotice.target_at === "string" ? rawNotice.target_at : null,
    is_active: rawNotice.is_active !== false,
    created_at: typeof rawNotice.created_at === "string" ? rawNotice.created_at : null,
    updated_at: typeof rawNotice.updated_at === "string" ? rawNotice.updated_at : null
  };
}

function sortPortalNotices(notices) {
  return [...notices].sort((left, right) => {
    const leftStamp = Date.parse(left.created_at || left.updated_at || "") || 0;
    const rightStamp = Date.parse(right.created_at || right.updated_at || "") || 0;
    return rightStamp - leftStamp;
  });
}

function getActivePortalNotices(notices) {
  return sortPortalNotices((Array.isArray(notices) ? notices : []).filter((notice) => notice?.is_active && notice.notice_text));
}

function portalNoticeCountdownStatus(targetAt) {
  if (!targetAt || Number.isNaN(targetAt.getTime())) return { state: "none" };
  const remaining = targetAt.getTime() - Date.now();
  if (remaining <= 0) return { state: "expired" };
  const totalMinutes = Math.floor(remaining / 60000);
  return {
    state: "running",
    days: String(Math.floor(totalMinutes / 1440)),
    hours: String(Math.floor((totalMinutes % 1440) / 60)).padStart(2, "0"),
    minutes: String(totalMinutes % 60).padStart(2, "0")
  };
}

function updatePortalNoticeCountdowns() {
  document.querySelectorAll("[data-notice-countdown]").forEach((countdown) => {
    const targetIso = countdown.dataset.countdownTarget || "";
    const targetAt = targetIso ? new Date(targetIso) : null;
    const status = portalNoticeCountdownStatus(targetAt);
    const statusElement = countdown.querySelector(".notice-countdown-status");
    const units = countdown.querySelector(".notice-countdown-units");
    if (status.state !== "running") {
      if (units) units.hidden = true;
      if (statusElement) {
        statusElement.hidden = false;
        statusElement.textContent = status.state === "expired" ? "Completed" : "";
      }
      return;
    }
    if (statusElement) statusElement.hidden = true;
    if (units) units.hidden = false;
    const days = countdown.querySelector("[data-countdown-days]");
    const hours = countdown.querySelector("[data-countdown-hours]");
    const minutes = countdown.querySelector("[data-countdown-minutes]");
    if (days) days.textContent = status.days;
    if (hours) hours.textContent = status.hours;
    if (minutes) minutes.textContent = status.minutes;
  });
}

function renderPortalNotices(notices) {
  const banner = document.getElementById("portal-notice-banner");
  const list = document.getElementById("portal-notice-list");
  const badge = document.getElementById("portal-notice-count-badge");
  if (!banner || !list) return;

  const active = getActivePortalNotices(notices);
  if (!active.length) {
    banner.hidden = true;
    list.replaceChildren();
    if (badge) badge.hidden = true;
    return;
  }

  banner.hidden = false;
  if (badge) {
    badge.hidden = active.length < 2;
    badge.textContent = `${active.length} active`;
  }

  const fragment = document.createDocumentFragment();
  active.forEach((notice) => {
    const card = document.createElement("article");
    card.className = "portal-notice-card";

    const copy = document.createElement("div");
    copy.className = "portal-notice-copy";

    const text = document.createElement("p");
    text.className = "portal-notice-text";
    text.textContent = notice.notice_text;
    copy.append(text);

    const targetAt = notice.target_at ? new Date(notice.target_at) : null;
    if (targetAt && !Number.isNaN(targetAt.getTime())) {
      const target = document.createElement("p");
      target.className = "portal-notice-target";
      target.textContent = `Target: ${targetAt.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
      copy.append(target);
    }

    const countdown = document.createElement("div");
    countdown.className = "portal-notice-countdown";
    countdown.dataset.noticeCountdown = "true";
    countdown.dataset.countdownTarget = targetAt && !Number.isNaN(targetAt.getTime()) ? targetAt.toISOString() : "";
    countdown.setAttribute("aria-label", "Time remaining");

    const units = document.createElement("span");
    units.className = "notice-countdown-units";
    [["days", "days"], ["hours", "hours"], ["minutes", "minutes"]].forEach(([key, label]) => {
      const unit = document.createElement("span");
      unit.className = "countdown-unit";
      const strong = document.createElement("strong");
      if (key === "days") strong.dataset.countdownDays = "true";
      if (key === "hours") strong.dataset.countdownHours = "true";
      if (key === "minutes") strong.dataset.countdownMinutes = "true";
      strong.textContent = "0";
      const small = document.createElement("small");
      small.textContent = label;
      unit.append(strong, small);
      units.append(unit);
    });
    countdown.append(units);

    const statusElement = document.createElement("span");
    statusElement.className = "notice-countdown-status";
    statusElement.hidden = true;
    countdown.append(statusElement);

    card.append(copy, countdown);
    fragment.append(card);
  });

  list.replaceChildren(fragment);
  updatePortalNoticeCountdowns();
}

function readPortalNoticeCache() {
  try {
    const raw = localStorage.getItem(PORTAL_NOTICE_CACHE_KEY);
    if (!raw) return [];
    const cached = JSON.parse(raw);
    if (!Array.isArray(cached)) {
      console.error("Saved portal notice cache has an invalid format.");
      return [];
    }
    return cached.map(normalizePortalNotice).filter(Boolean);
  } catch (error) {
    console.error("Unable to read the saved portal notices.", error);
    return [];
  }
}

function writePortalNoticeCache(notices) {
  const cacheable = (Array.isArray(notices) ? notices : [])
    .map(normalizePortalNotice)
    .filter(Boolean)
    .map((notice) => ({
      notice_id: notice.notice_id,
      notice_text: notice.notice_text,
      target_at: notice.target_at,
      is_active: notice.is_active,
      created_at: notice.created_at,
      updated_at: notice.updated_at || new Date().toISOString()
    }));
  try {
    localStorage.setItem(PORTAL_NOTICE_CACHE_KEY, JSON.stringify(cacheable));
  } catch (error) {
    console.error("Unable to cache the portal notices locally.", error);
  }
}

function readPendingPortalNotices() {
  try {
    const raw = localStorage.getItem(PORTAL_NOTICE_PENDING_KEY);
    if (!raw) return [];
    const pending = JSON.parse(raw);
    if (!Array.isArray(pending)) {
      console.error("Pending portal notices have an invalid format.");
      return [];
    }
    return pending
      .filter((item) => item && typeof item.isActive === "boolean")
      .map((item) => ({
        noticeId: typeof item.noticeId === "string" && item.noticeId ? item.noticeId : null,
        isActive: item.isActive,
        noticeText: typeof item.noticeText === "string" ? item.noticeText : null,
        targetAt: typeof item.targetAt === "string" ? item.targetAt : null
      }));
  } catch (error) {
    console.error("Unable to read the pending portal notices.", error);
    return [];
  }
}

function queuePortalNoticeMutation(mutation) {
  const pending = readPendingPortalNotices().filter((item) => item.noticeId !== mutation.noticeId);
  pending.push(mutation);
  try {
    localStorage.setItem(PORTAL_NOTICE_PENDING_KEY, JSON.stringify(pending));
  } catch (error) {
    console.error("Unable to queue the portal notice for synchronization.", error);
    throw new Error("The notice could not be saved locally for synchronization.");
  }
}

function clearPendingPortalNotice(noticeId = null) {
  try {
    if (!noticeId) {
      localStorage.removeItem(PORTAL_NOTICE_PENDING_KEY);
      return;
    }
    const remaining = readPendingPortalNotices().filter((item) => item.noticeId !== noticeId);
    if (remaining.length) localStorage.setItem(PORTAL_NOTICE_PENDING_KEY, JSON.stringify(remaining));
    else localStorage.removeItem(PORTAL_NOTICE_PENDING_KEY);
  } catch (error) {
    console.error("Unable to clear the synchronized portal notice.", error);
  }
}

function isPortalNoticeNetworkError(error) {
  if (navigator.onLine === false || error instanceof TypeError) return true;
  return /failed to fetch|network|offline|connection|timed? ?out|load failed/i.test(String(error?.message || ""));
}

function renderAdminPortalNoticeList(notices) {
  const list = document.getElementById("portal-notice-admin-list");
  if (!list) return;
  const sorted = sortPortalNotices((Array.isArray(notices) ? notices : []).map(normalizePortalNotice).filter(Boolean));
  if (!sorted.length) {
    list.replaceChildren();
    const empty = document.createElement("li");
    empty.className = "portal-notice-admin-empty";
    empty.textContent = "No notices published yet.";
    list.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  sorted.forEach((notice) => {
    const item = document.createElement("li");
    item.className = "portal-notice-admin-item";

    const copy = document.createElement("div");
    copy.className = "portal-notice-admin-copy";
    const text = document.createElement("p");
    text.className = "portal-notice-admin-text";
    text.textContent = notice.notice_text;
    copy.append(text);
    if (notice.target_at) {
      const targetAt = new Date(notice.target_at);
      if (!Number.isNaN(targetAt.getTime())) {
        const meta = document.createElement("p");
        meta.className = "portal-notice-admin-meta";
        meta.textContent = `Target: ${targetAt.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
        copy.append(meta);
      }
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-dark portal-notice-admin-remove";
    remove.dataset.noticeRemove = notice.notice_id || "";
    remove.setAttribute("aria-label", `Delete notice: ${notice.notice_text.slice(0, 40)}`);
    remove.innerHTML = '<span aria-hidden="true">🗑️</span>';

    item.append(copy, remove);
    fragment.append(item);
  });
  list.replaceChildren(fragment);
}

async function loadPortalNotice(populateAdminForm = false) {
  const { data: notices, error } = await supabaseClient
    .from("PortalNotices")
    .select("notice_id, notice_text, target_at, is_active, created_at, updated_at")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error && /created_at/i.test(String(error.message || ""))) {
    const fallback = await supabaseClient
      .from("PortalNotices")
      .select("notice_id, notice_text, target_at, is_active, updated_at")
      .order("updated_at", { ascending: false })
      .limit(50);
    if (!fallback.error) {
      const normalizedFallback = (Array.isArray(fallback.data) ? fallback.data : [])
        .map((notice) => normalizePortalNotice({ ...notice, created_at: notice.updated_at || null }))
        .filter(Boolean);
      writePortalNoticeCache(normalizedFallback);
      clearPendingPortalNotice();
      observePortalNotices(getActivePortalNotices(normalizedFallback));
      renderPortalNotices(normalizedFallback);
      if (populateAdminForm && isAdmin) {
        renderAdminPortalNoticeList(normalizedFallback);
        document.getElementById("portal-notice-input").value = "";
        document.getElementById("portal-notice-date").value = "";
        showMessage(document.getElementById("portal-notice-admin-message"), "");
      }
      return;
    }
  }

  if (error) {
    console.error("Unable to load the portal notices.", error);
    if (isPortalNoticeNetworkError(error)) {
      const cached = readPortalNoticeCache();
      renderPortalNotices(cached);
      if (populateAdminForm && isAdmin) {
        renderAdminPortalNoticeList(cached);
        document.getElementById("portal-notice-input").value = "";
        document.getElementById("portal-notice-date").value = "";
        showMessage(document.getElementById("portal-notice-admin-message"), cached.length
          ? "Offline: showing the last saved notices."
          : "Offline: no saved notice is available on this device.");
      }
      observePortalNotices(getActivePortalNotices(cached));
      return;
    }
    if (populateAdminForm && isAdmin) {
      showMessage(document.getElementById("portal-notice-admin-message"), error.message || "Unable to load the current notices.", true);
    }
    return;
  }

  const normalized = (Array.isArray(notices) ? notices : []).map(normalizePortalNotice).filter(Boolean);
  writePortalNoticeCache(normalized);
  clearPendingPortalNotice();
  observePortalNotices(getActivePortalNotices(normalized));
  renderPortalNotices(normalized);
  if (populateAdminForm && isAdmin) {
    renderAdminPortalNoticeList(normalized);
    document.getElementById("portal-notice-input").value = "";
    document.getElementById("portal-notice-date").value = "";
    showMessage(document.getElementById("portal-notice-admin-message"), "");
  }
}

