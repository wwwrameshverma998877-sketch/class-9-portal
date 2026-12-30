function getProfileStudentKey(session) {
  const rollNo = String(getRollNo(session) || "").trim();
  const division = String(session?.division || "").trim().toLowerCase();
  if (!rollNo || rollNo === "-") return "";
  return `${division}:${rollNo}`;
}

function getProfileNotesViewedMap() {
  try {
    const raw = localStorage.getItem(PROFILE_NOTES_VIEWED_KEY);
    if (!raw) return {};
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    console.error("Saved Notes Viewed data has an invalid format.");
  } catch (error) {
    console.error("Unable to read Notes Viewed data.", error);
  }
  return {};
}

function getProfileNotesViewedHistory(session) {
  const studentKey = getProfileStudentKey(session);
  const savedRecords = getProfileNotesViewedMap()[studentKey];
  if (!studentKey || !Array.isArray(savedRecords)) return [];

  const recordsById = new Map();
  savedRecords.forEach((record) => {
    const id = String(record?.id ?? record?.note_id ?? "").trim();
    if (!id) return;
    recordsById.set(id, {
      id,
      title: String(record.title || "Untitled note"),
      viewed_at: typeof record.viewed_at === "string" ? record.viewed_at : ""
    });
  });
  return [...recordsById.values()].sort(
    (left, right) => (Date.parse(right.viewed_at) || 0) - (Date.parse(left.viewed_at) || 0)
  );
}

function renderProfileStats() {
  const values = {
    "profile-total-questions": profileStats.questions,
    "profile-notes-viewed": profileStats.notesViewed,
    "profile-poll-votes": profileStats.pollVotes
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (!element) return;
    if (value === null) {
      element.textContent = "—";
      return;
    }
    const count = Number(value);
    element.textContent = String(Number.isFinite(count) && count > 0 ? Math.floor(count) : 0);
  });
}

function recordProfileNoteView(noteId, noteTitle) {
  const studentKey = getProfileStudentKey(activeSession);
  const normalizedNoteId = String(noteId || "").trim();
  if (!studentKey || !normalizedNoteId) return;
  const viewedMap = getProfileNotesViewedMap();
  const history = getProfileNotesViewedHistory(activeSession);
  const nextHistory = [
    {
      id: normalizedNoteId,
      title: String(noteTitle || "Untitled note"),
      viewed_at: new Date().toISOString()
    },
    ...history.filter((record) => record.id !== normalizedNoteId)
  ];
  viewedMap[studentKey] = nextHistory;
  profileStats.notesViewed = nextHistory.length;
  profileRecentNotes = nextHistory.slice(0, 5);
  renderProfileStats();
  try {
    localStorage.setItem(PROFILE_NOTES_VIEWED_KEY, JSON.stringify(viewedMap));
  } catch (error) {
    console.error("Unable to save Notes Viewed data.", error);
  }
  const activityDialog = document.getElementById("profile-activity-dialog");
  if (activityDialog?.open && profileActivityLoaded) renderProfileActivity();
}

function getProfilePollVoteMap() {
  try {
    const raw = localStorage.getItem(PROFILE_POLL_VOTES_KEY);
    if (!raw) return {};
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    console.error("Saved Poll Votes data has an invalid format.");
  } catch (error) {
    console.error("Unable to read Poll Votes data.", error);
  }
  return {};
}

function getProfilePollVoteHistory(session) {
  const studentKey = getProfileStudentKey(session);
  const savedRecords = getProfilePollVoteMap()[studentKey];
  if (!studentKey || !Array.isArray(savedRecords)) return [];

  const recordsById = new Map();
  savedRecords.forEach((record) => {
    const pollId = String(record?.poll_id ?? "").trim();
    if (!pollId) return;
    recordsById.set(pollId, {
      poll_id: pollId,
      question: String(record.question || `Poll #${pollId}`),
      created_at: typeof record.created_at === "string" ? record.created_at : ""
    });
  });
  return [...recordsById.values()].sort(
    (left, right) => (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0)
  );
}

function saveProfilePollVoteHistory(session, records) {
  const studentKey = getProfileStudentKey(session);
  if (!studentKey) return;
  const voteMap = getProfilePollVoteMap();
  voteMap[studentKey] = records;
  try {
    localStorage.setItem(PROFILE_POLL_VOTES_KEY, JSON.stringify(voteMap));
  } catch (error) {
    console.error("Unable to save Poll Votes data.", error);
  }
}

function buildProfilePollVoteRecords(pollIds, polls, localRecords) {
  const localById = new Map(localRecords.map((record) => [String(record.poll_id), record]));
  const pollsById = new Map((polls || []).map((poll) => [String(poll.poll_id), poll]));
  return pollIds
    .map((pollId) => {
      const id = String(pollId);
      const localRecord = localById.get(id);
      const poll = pollsById.get(id);
      return {
        poll_id: id,
        question: localRecord?.question || poll?.question || `Poll #${id}`,
        created_at: localRecord?.created_at || "",
        sort_at: localRecord?.created_at || poll?.created_at || ""
      };
    })
    .sort((left, right) => (Date.parse(right.sort_at) || 0) - (Date.parse(left.sort_at) || 0))
    .map(({ sort_at, ...record }) => record);
}

function buildProfilePollActivityItems(pollIds, polls, localRecords) {
  return buildProfilePollVoteRecords(pollIds, polls, localRecords).slice(0, 5);
}

function recordProfilePollVote(poll) {
  const studentKey = getProfileStudentKey(activeSession);
  const pollId = String(poll?.poll_id ?? "").trim();
  if (!studentKey || !pollId) return;

  const history = getProfilePollVoteHistory(activeSession);
  const record = {
    poll_id: pollId,
    question: String(poll.question || `Poll #${pollId}`),
    created_at: new Date().toISOString()
  };
  const nextHistory = [record, ...history.filter((item) => item.poll_id !== pollId)];
  saveProfilePollVoteHistory(activeSession, nextHistory);

  profilePollVoteIds.add(pollId);
  profileStats.pollVotes = profilePollVoteIds.size;
  profileRecentPollVotes = [
    record,
    ...profileRecentPollVotes.filter((item) => String(item.poll_id) !== pollId)
  ].slice(0, 5);
  renderProfileStats();
  const activityDialog = document.getElementById("profile-activity-dialog");
  if (activityDialog?.open && profileActivityLoaded) renderProfileActivity();
}

async function fetchProfileQuestions(session) {
  const rollNo = String(getRollNo(session) || "").trim();
  if (!rollNo || rollNo === "-" || !session.name) return { count: 0, items: [] };
  const { data, count, error } = await supabaseClient
    .from("questions")
    .select("id, subject, question_text, created_at", { count: "exact" })
    .eq("standard", rollNo)
    .eq("author_name", session.name)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  const items = data || [];
  return { count: Number.isFinite(count) ? count : items.length, items };
}

async function fetchProfilePollVotes(session) {
  const rollNo = String(getRollNo(session) || "").trim();
  const localRecords = getProfilePollVoteHistory(session);
  const localPollIds = localRecords.map((record) => record.poll_id);
  if (!rollNo || rollNo === "-") {
    return { pollIds: localPollIds, items: localRecords.slice(0, 5), error: true };
  }

  let pollIds = localPollIds;
  try {
    const { data: votes, error } = await supabaseClient
      .from("poll_votes")
      .select("poll_id")
      .eq("roll_number", rollNo);
    if (error) throw error;

    pollIds = [...new Set([
      ...localPollIds,
      ...(votes || []).map((vote) => String(vote.poll_id ?? "").trim()).filter(Boolean)
    ])];
    if (!pollIds.length) return { pollIds, items: [] };

    const { data: polls, error: pollsError } = await supabaseClient
      .from("polls")
      .select("poll_id, question, created_at")
      .in("poll_id", pollIds);
    if (pollsError) {
      console.error("Unable to load poll activity details.", pollsError);
      saveProfilePollVoteHistory(
        session,
        buildProfilePollVoteRecords(pollIds, [], localRecords)
      );
      return { pollIds, items: buildProfilePollActivityItems(pollIds, [], localRecords), error: true };
    }
    saveProfilePollVoteHistory(
      session,
      buildProfilePollVoteRecords(pollIds, polls || [], localRecords)
    );
    return {
      pollIds,
      items: buildProfilePollActivityItems(pollIds, polls || [], localRecords),
      error: false
    };
  } catch (error) {
    console.error("Unable to load profile poll activity; using saved votes.", error);
    saveProfilePollVoteHistory(
      session,
      buildProfilePollVoteRecords(pollIds, [], localRecords)
    );
    return {
      pollIds,
      items: buildProfilePollActivityItems(pollIds, [], localRecords),
      error: true
    };
  }
}

async function refreshProfileData(session = activeSession) {
  if (!session) return;
  const requestId = ++profileDataRequestId;
  profileActivityLoaded = false;
  profileActivityErrors = { questions: false, pollVotes: false };
  profileRecentQuestions = [];
  profileRecentNotes = getProfileNotesViewedHistory(session).slice(0, 5);
  profileRecentPollVotes = [];
  profilePollVoteIds = new Set();
  profileStats = {
    questions: 0,
    notesViewed: getProfileNotesViewedHistory(session).length,
    pollVotes: 0
  };
  renderProfileStats();

  const [questions, pollData] = await Promise.all([
    fetchProfileQuestions(session).catch((error) => {
      console.error("Unable to load profile question activity.", error);
      return { count: null, items: [], error: true };
    }),
    fetchProfilePollVotes(session).catch((error) => {
      console.error("Unable to load profile poll vote count.", error);
      const localRecords = getProfilePollVoteHistory(session);
      return {
        pollIds: localRecords.map((record) => record.poll_id),
        items: localRecords.slice(0, 5),
        error: true
      };
    })
  ]);
  if (requestId !== profileDataRequestId || activeSession !== session) return;

  profileActivityErrors = {
    questions: Boolean(questions?.error),
    pollVotes: Boolean(pollData?.error)
  };
  profileStats.questions = Number.isFinite(questions?.count) ? questions.count : null;
  profilePollVoteIds = new Set(pollData?.pollIds || []);
  profileStats.pollVotes = profileActivityErrors.pollVotes && !profilePollVoteIds.size
    ? null
    : profilePollVoteIds.size;
  profileRecentQuestions = questions?.items || [];
  profileRecentNotes = getProfileNotesViewedHistory(session).slice(0, 5);
  profileRecentPollVotes = pollData?.items || [];
  profileActivityLoaded = true;
  renderProfileStats();
  const activityDialog = document.getElementById("profile-activity-dialog");
  if (activityDialog?.open) renderProfileActivity();
}

function appendProfileActivityGroup(container, title, records, getText, emptyText, errorText = "") {
  const group = document.createElement("section");
  const heading = document.createElement("h3");
  heading.className = "profile-activity-heading";
  heading.textContent = title;
  group.className = "profile-activity-group";
  group.appendChild(heading);

  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "profile-dialog-muted";
    empty.textContent = errorText || emptyText;
    group.appendChild(empty);
  } else {
    records.forEach((record) => {
      const item = document.createElement("article");
      const text = document.createElement("p");
      item.className = "profile-activity-item";
      text.textContent = getText(record);
      item.appendChild(text);
      if (record.created_at) {
        const date = new Date(record.created_at);
        if (!Number.isNaN(date.getTime())) {
          const time = document.createElement("time");
          time.dateTime = date.toISOString();
          time.textContent = date.toLocaleString();
          item.appendChild(time);
        }
      }
      group.appendChild(item);
    });
  }
  container.appendChild(group);
}

function renderProfileActivity() {
  const content = document.getElementById("profile-activity-content");
  if (!content) return;
  content.replaceChildren();
  if (!profileActivityLoaded) {
    const loading = document.createElement("p");
    loading.className = "profile-dialog-muted";
    loading.textContent = "Loading your activityâ€¦";
    content.appendChild(loading);
    return;
  }

  if (profileActivityErrors.questions || profileActivityErrors.pollVotes) {
    const notice = document.createElement("p");
    notice.className = "profile-dialog-status";
    notice.textContent = "Some activity could not be refreshed. Showing saved poll data where available.";
    content.appendChild(notice);
  }

  appendProfileActivityGroup(
    content,
    "Questions Asked",
    profileRecentQuestions,
    (question) => `${question.subject ? `${question.subject}: ` : ""}${question.question_text || "Question"}`,
    "No questions posted yet.",
    profileActivityErrors.questions ? "Questions could not be loaded." : ""
  );
  appendProfileActivityGroup(
    content,
    "Notes Recently Opened",
    profileRecentNotes,
    (note) => note.title || "Untitled note",
    "No notes viewed yet."
  );
  appendProfileActivityGroup(
    content,
    "Polls Voted On",
    profileRecentPollVotes,
    (poll) => poll.question || "Poll vote",
    "No polls voted on yet.",
    profileActivityErrors.pollVotes && !profilePollVoteIds.size ? "Poll votes could not be loaded." : ""
  );
}

function openProfileDialog(id) {
  const dialog = document.getElementById(id);
  if (!dialog) return;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function closeProfileDialog(dialog) {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

function readProfileNotificationsPreference() {
  try {
    const savedValue = localStorage.getItem(PROFILE_NOTIFICATIONS_KEY);
    return savedValue === null ? true : savedValue === "true";
  } catch (error) {
    console.error("Unable to read the notification preference.", error);
    return true;
  }
}

function getProfileThemePreference() {
  try {
    return localStorage.getItem(PROFILE_APPEARANCE_KEY) === "light" ? "light" : "dark";
  } catch (error) {
    console.warn("Unable to read the appearance preference.", error);
    return "dark";
  }
}

function renderProfileTheme(theme, message = "") {
  const selectedTheme = theme === "light" ? "light" : "dark";
  const label = selectedTheme === "light" ? "Light Mode" : "Dark Mode";
  document.documentElement.dataset.theme = selectedTheme;

  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = selectedTheme === "light" ? "#f3f8f7" : "#172a38";

  const modeLabel = document.getElementById("profile-mode-label");
  if (modeLabel) modeLabel.textContent = label;
  const darkIcon = document.getElementById("profile-mode-dark-icon");
  const lightIcon = document.getElementById("profile-mode-light-icon");
  if (darkIcon) darkIcon.hidden = selectedTheme !== "dark";
  if (lightIcon) lightIcon.hidden = selectedTheme !== "light";

  document.getElementById("profile-theme-dark")?.setAttribute("aria-pressed", String(selectedTheme === "dark"));
  document.getElementById("profile-theme-light")?.setAttribute("aria-pressed", String(selectedTheme === "light"));

  const status = document.getElementById("profile-theme-status");
  if (status) status.textContent = `Active theme: ${label}${message ? `. ${message}` : ""}`;
}

function setProfileTheme(theme) {
  const selectedTheme = theme === "light" ? "light" : "dark";
  renderProfileTheme(selectedTheme);
  try {
    localStorage.setItem(PROFILE_APPEARANCE_KEY, selectedTheme);
  } catch (error) {
    console.error("Unable to save the appearance preference.", error);
    renderProfileTheme(selectedTheme, "This choice could not be saved on this device.");
  }
}

function renderProfileDeviceSettings(session) {
  const division = document.getElementById("profile-device-division");
  const rollNumber = document.getElementById("profile-device-roll");
  const notificationStatus = document.getElementById("profile-device-notification-status");
  if (division) division.textContent = session?.division || "Not available";
  if (rollNumber) rollNumber.textContent = session?.rollNo || session?.roll_number || "Not available";
  if (!notificationStatus) return;

  const permission = getDeviceNotificationPermission();
  const notificationsEnabled = readProfileNotificationsPreference();
  if (permission === "unsupported") {
    notificationStatus.textContent = "Device alerts unavailable in this browser";
  } else if (permission === "denied") {
    notificationStatus.textContent = "Blocked in browser settings";
  } else if (!notificationsEnabled) {
    notificationStatus.textContent = "Paused in profile settings";
  } else if (permission === "granted") {
    notificationStatus.textContent = "Active on this device";
  } else {
    notificationStatus.textContent = "In-app on; device permission not granted";
  }
}

async function clearLocalCacheAndRefresh() {
  const button = document.getElementById("profile-clear-cache-button");
  const status = document.getElementById("profile-cache-status");
  if (!button || !status) return;

  button.disabled = true;
  status.hidden = false;
  status.textContent = "Clearing cached portal files…";
  try {
    if ("caches" in window) {
      const cacheNames = await window.caches.keys();
      const portalCacheNames = cacheNames.filter((name) => name.startsWith("northstar-static-"));
      await Promise.all(portalCacheNames.map((name) => window.caches.delete(name)));
    }

    localStorage.removeItem(QUIZ_CACHE_KEY);
    localStorage.removeItem(PORTAL_NOTICE_CACHE_KEY);

    if ("serviceWorker" in navigator && typeof navigator.serviceWorker.getRegistration === "function") {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) await registration.update();
    }

    status.textContent = "Portal cache cleared. Refreshing…";
    window.setTimeout(() => window.location.reload(), 500);
  } catch (error) {
    console.error("Unable to clear the local portal cache.", error);
    status.textContent = "The portal cache could not be cleared. Your sign-in is unchanged; please refresh manually.";
    button.disabled = false;
  }
}

function setProfileSettingsMessage(message) {
  const status = document.getElementById("profile-settings-message");
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
}

function renderProfileNotificationsToggle(enabled) {
  const toggle = document.getElementById("profile-notifications-toggle");
  if (!toggle) return;
  toggle.setAttribute("aria-checked", String(enabled));
  toggle.classList.toggle("is-enabled", enabled);
  toggle.title = enabled ? "Notifications enabled" : "Notifications disabled";
}

function openProfileIssueComposer() {
  const doubtsTab = document.querySelector('.dashboard-tab[data-panel="doubts"]');
  const formToggle = document.getElementById("ask-doubt-toggle");
  const questionForm = document.getElementById("question-form");
  const questionText = document.getElementById("question-text");
  if (!doubtsTab || !formToggle || !questionForm || !questionText) {
    console.error("Unable to open the issue report composer.");
    return;
  }

  document.querySelectorAll(".profile-dialog[open]").forEach(closeProfileDialog);
  if (window.location.hash === "#profile-view") window.location.hash = "#top";
  doubtsTab.click();
  if (questionForm.classList.contains("is-collapsed")) formToggle.click();

  const subject = document.getElementById("question-subject");
  if (subject && !subject.value && [...subject.options].some((option) => option.value === "Other")) {
    subject.value = "Other";
  }

  const draftPrompt = "Issue report / contact admin: ";
  if (!questionText.value.trim()) {
    questionText.value = draftPrompt;
  } else if (!questionText.value.includes(draftPrompt)) {
    questionText.value = `${questionText.value.trim()}\n\n${draftPrompt}`;
  }

  questionText.focus();
  questionText.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "center"
  });
}

