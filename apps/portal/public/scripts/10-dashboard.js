const DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT = 68;
let weeklyFocusTargetPercent = DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;

function normalizeWeeklyFocusTargetPercent(value) {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
    return DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
  }

  const percent = Number(value);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? percent
    : DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
}

async function loadWeeklyFocusTarget() {
  try {
    const { data, error } = await supabaseClient
      .from("portal_settings")
      .select("key, value_numeric")
      .eq("key", "target_percent")
      .maybeSingle();
    if (error || !data) return;

    weeklyFocusTargetPercent = normalizeWeeklyFocusTargetPercent(data.value_numeric);
    renderFocusScore();
  } catch (error) {
    // Keep the dashboard's default target when settings are unavailable.
  }
}

function getFocusActivityMap() {
  try {
    const raw = localStorage.getItem(FOCUS_ACTIVITY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (error) {
    console.error("Unable to read focus activity.", error);
    return {};
  }
}

function getCurrentStudentFocusState() {
  const currentRollNo = String(activeSession?.roll_number || activeSession?.rollNo || "anonymous").trim();
  const stateMap = getFocusActivityMap();
  const current = stateMap[currentRollNo] || {
    dailyLogins: 0,
    notes: 0,
    questions: 0,
    answers: 0,
    votes: 0,
    lastLoginDate: ""
  };
  return { currentRollNo, stateMap, current };
}

function persistFocusActivity(nextState) {
  if (!nextState || !nextState.currentRollNo) return;
  const stateMap = getFocusActivityMap();
  stateMap[nextState.currentRollNo] = nextState.current;
  localStorage.setItem(FOCUS_ACTIVITY_KEY, JSON.stringify(stateMap));
}

function trackStudentActivity(type) {
  const { currentRollNo, stateMap, current } = getCurrentStudentFocusState();
  if (!currentRollNo || currentRollNo === "anonymous") return;

  const today = new Date().toISOString().slice(0, 10);
  if (type === "login") {
    if (current.lastLoginDate !== today) {
      current.dailyLogins = Number(current.dailyLogins || 0) + 1;
    }
    current.lastLoginDate = today;
  } else if (type === "note") {
    current.notes = Number(current.notes || 0) + 1;
  } else if (type === "question") {
    current.questions = Number(current.questions || 0) + 1;
  } else if (type === "answer") {
    current.answers = Number(current.answers || 0) + 1;
  } else if (type === "vote") {
    current.votes = Number(current.votes || 0) + 1;
  }

  stateMap[currentRollNo] = current;
  localStorage.setItem(FOCUS_ACTIVITY_KEY, JSON.stringify(stateMap));
  renderFocusScore();
}

function calculateStudentFocusScore() {
  const { currentRollNo, current } = getCurrentStudentFocusState();
  if (!currentRollNo || currentRollNo === "anonymous") return 42;

  const score = Math.min(96, 22 + (Number(current.dailyLogins || 0) * 18) + (Number(current.notes || 0) * 12) + (Number(current.questions || 0) * 15) + (Number(current.answers || 0) * 10) + (Number(current.votes || 0) * 8));
  return Math.max(20, score);
}

function renderFocusScore() {
  const orbit = document.querySelector(".progress-orbit .progress-inner");
  if (!orbit) return;

  orbit.innerHTML = `<strong>${weeklyFocusTargetPercent}%</strong><span>weekly focus</span>`;
  const progress = Number(weeklyFocusTargetPercent);
  const progressRing = orbit.parentElement?.querySelector?.(".progress-ring-value");
  if (progressRing) progressRing.style.strokeDashoffset = String(100 - progress);
  const progressOrbit = orbit.closest?.(".progress-orbit") || orbit;
  progressOrbit.setAttribute("aria-label", `Weekly study progress: ${weeklyFocusTargetPercent} percent`);
}

function updateUIState(loggedIn) {
  isLoggedIn = loggedIn;
  if (adminPanel) adminPanel.hidden = !isAdmin;
  const adminRouteTab = document.getElementById("admin-route-tab");
  if (adminRouteTab) adminRouteTab.hidden = !isAdmin;
  document.querySelectorAll(".reply-button, .reply-form input").forEach((control) => {
    control.disabled = !loggedIn;
    if (control.matches(".reply-button")) {
      control.textContent = "➤";
      control.setAttribute("aria-label", loggedIn ? "Send reply" : "Login to reply");
      control.title = loggedIn ? "Post a reply" : "Log in to participate.";
    } else {
      control.placeholder = loggedIn ? "Write a reply..." : "Login to reply...";
    }
  });
  const uploadForm = document.getElementById("upload-notes-form");
  if (uploadForm) {
    uploadForm.querySelectorAll("input, button").forEach((control) => {
      control.disabled = !loggedIn;
      control.title = loggedIn ? "Upload notes or documents" : "Log in to participate.";
    });
    syncUploadSourceUI();
  }
  const postQuestionButton = document.getElementById("post-question-button");
  if (postQuestionButton) postQuestionButton.disabled = !loggedIn;
  document.querySelectorAll("#poll-create-form input, #poll-create-form button").forEach((control) => {
    control.disabled = !loggedIn;
  });
  const profile = document.getElementById("user-profile");
  if (profile) profile.hidden = !loggedIn;
  if (typeof updateCoinWalletUI === "function") updateCoinWalletUI();
}

function showWelcomePage() {
  activeSession = null;
  isAdmin = false;
  appView.hidden = true;
  welcomePage.hidden = false;
  loginModal.hidden = true;
  updateUIState(false);
}

function titleCaseName(name) {
  return name.trim().replace(/\s+/g, " ").split(" ").map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join(" ");
}

function getRollNo(record) {
  return record.rollNo || record.roll_number || record.standard || record.std || record.studentClass || "-";
}

async function releaseActiveSession(session = activeSession) {
  const currentSession = session || activeSession;
  if (!currentSession?.rollNo || currentSession.rollNo === "-" || !currentSession.division) return;
  try {
    const response = await fetch(`${SUPABASE_URL}rpc/release_credentials_session`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_division: currentSession.division,
        p_roll_number: String(currentSession.rollNo),
        p_access_code: currentSession.accessCode || currentSession.access_code,
        p_device_token: currentSession.deviceToken || currentSession.device_token || getDeviceToken()
      }),
      keepalive: true
    });
    if (!response.ok) throw new Error(`Session release failed (${response.status}).`);
  } catch (error) {
    console.error("Unable to release the active roll number.", error);
  }
}

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "just now";
  const minutesAgo = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutesAgo < 1) return "just now";
  if (minutesAgo < 60) return `${minutesAgo} min ago`;
  const hoursAgo = Math.floor(minutesAgo / 60);
  if (hoursAgo < 24) return `${hoursAgo} hr ago`;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function subjectClass(subject) {
  return subject.toLowerCase().replace(/\s+/g, "-");
}

function renderFilteredQuestions() {
  const feed = document.getElementById("questions-feed");
  const homeFeed = document.getElementById("home-questions-feed");
  if (!feed) return;
  feed.replaceChildren(...allQuestions.map((item) => renderQuestionCard(item, "all")));
  const recentQuestions = allQuestions.slice(0, 3);
  if (homeFeed) {
    homeFeed.replaceChildren(...recentQuestions.map((item) => renderQuestionCard(item, "home")));
    if (!recentQuestions.length) {
      const emptyState = document.createElement("p");
      emptyState.className = "home-questions-empty";
      emptyState.textContent = "No questions yet. Be the first to ask your classmates.";
      homeFeed.appendChild(emptyState);
    }
  }
  applyQuestionFilters();
  [...new Set([...allQuestions, ...recentQuestions]
    .map((item) => item.id)
    .filter((id) => id !== undefined && id !== null))]
    .forEach((questionId) => void fetchAnswersForQuestion(questionId));
}

function applyQuestionFilters() {
  const feed = document.getElementById("questions-feed");
  const emptyState = document.getElementById("questions-empty-state");
  if (!feed || !emptyState) return;

  const normalizedSearch = searchTerm.trim().toLocaleLowerCase();
  const cards = [...feed.querySelectorAll(".question-card")];
  let visibleCount = 0;
  const hasPendingReplyCounts = unansweredOnly && cards.some((card) => {
    const matchesSubject = activeSubject === "All"
      || (card.dataset.subject || "General").toLocaleLowerCase() === activeSubject.toLocaleLowerCase();
    const searchableText = card.dataset.searchText || card.textContent.toLocaleLowerCase();
    const matchesSearch = !normalizedSearch || searchableText.includes(normalizedSearch);
    return matchesSubject && matchesSearch && card.dataset.replyCount === "unknown";
  });

  cards.forEach((card) => {
    const matchesSubject = activeSubject === "All"
      || (card.dataset.subject || "General").toLocaleLowerCase() === activeSubject.toLocaleLowerCase();
    const searchableText = card.dataset.searchText || card.textContent.toLocaleLowerCase();
    const matchesSearch = !normalizedSearch || searchableText.includes(normalizedSearch);
    const matchesUnanswered = !unansweredOnly || card.dataset.replyCount === "0";
    const isVisible = matchesSubject && matchesSearch && matchesUnanswered;
    card.hidden = !isVisible;
    if (isVisible) visibleCount += 1;
  });

  emptyState.hidden = visibleCount > 0;
  const message = emptyState.querySelector("p");
  const resetButton = document.getElementById("reset-question-filters");
  if (message) {
    message.textContent = hasPendingReplyCounts
      ? "Checking reply counts..."
      : cards.length
        ? "No questions match these filters."
        : "No questions have been posted yet.";
  }
  if (resetButton) resetButton.hidden = hasPendingReplyCounts || (!cards.length && !normalizedSearch && activeSubject === "All" && !unansweredOnly);
}

function populateSubjectOptions() {
  const questionSubject = document.getElementById("question-subject");
  const questionFilter = document.getElementById("question-subject-filter");
  const noteCategory = document.getElementById("note-category-input");
  const questionPills = document.getElementById("question-subject-pills");

  SUBJECTS.forEach((subject) => {
    const questionOption = new Option(subject, subject);
    questionSubject.add(questionOption);
    questionFilter.add(new Option(subject, subject));
    noteCategory.add(new Option(subject, subject));
  });

  if (questionPills) {
    const featuredSubjects = ["Algebra", "Geometry", "Science I", "Science II"];
    const orderedSubjects = [
      "All",
      ...featuredSubjects.filter((subject) => SUBJECTS.includes(subject)),
      ...SUBJECTS.filter((subject) => !featuredSubjects.includes(subject))
    ];
    questionPills.replaceChildren(...orderedSubjects.map((subject) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "subject-filter-pill";
      pill.dataset.subjectFilter = subject;
      pill.setAttribute("aria-pressed", String(subject === "All"));
      pill.textContent = subject;
      return pill;
    }));
  }
}

function renderNotes() {
  const notesContainer = document.getElementById("notes-list-container");
  const emptyState = document.getElementById("notes-empty-state");
  if (!notesContainer) return;
  const normalizedSearch = activeNotesSearch.trim().toLocaleLowerCase();
  const filteredNotes = allNotes.filter((note) => {
    const matchesSubject = activeNotesSubject === "All"
      || String(note.subject || "").toLocaleLowerCase() === activeNotesSubject.toLocaleLowerCase();
    const fileName = String(note.file_url || "").split(/[/?#]/).pop().replace(/%20/g, " ");
    const searchableText = [
      note.title,
      note.subject,
      note.uploaded_by,
      note.uploader_name,
      note.student_name,
      note.author_name,
      fileName
    ].filter(Boolean).join(" ").toLocaleLowerCase();
    return matchesSubject && (!normalizedSearch || searchableText.includes(normalizedSearch));
  });
  notesContainer.replaceChildren(...filteredNotes.map(renderNoteCard));
  if (emptyState) {
    emptyState.hidden = filteredNotes.length > 0;
    emptyState.textContent = allNotes.length
      ? "No notes match your search or subject filter."
      : "No study notes have been uploaded yet.";
  }
  document.querySelectorAll(".notes-filter-chip").forEach((chip) => {
    const isActive = chip.dataset.notesSubject === activeNotesSubject;
    chip.classList.toggle("is-active", isActive);
    chip.setAttribute("aria-pressed", String(isActive));
  });
  const resetButton = document.getElementById("reset-notes-filters");
  if (resetButton) resetButton.hidden = activeNotesSubject === "All" && !activeNotesSearch;
  updateNotesCount();
}

function showMessage(element, message, isError = false) {
  if (!element) return;
  element.textContent = message;
  element.style.color = isError ? "#c05252" : "";
}

function updateNotesCount() {
  const notesList = document.getElementById("notes-list-container");
  const notesCount = document.getElementById("notes-count");
  if (notesList && notesCount) {
    const fileCount = notesList.querySelectorAll(".note-card").length;
    notesCount.textContent = `${fileCount} ${fileCount === 1 ? "file" : "files"}`;
  }
}

function renderUser(session) {
  const nameElement = document.getElementById("user-display-name");
  const rollElement = document.getElementById("header-class");
  const welcomeElement = document.getElementById("welcome-name");
  const avatarElement = document.getElementById("header-avatar");
  const profileName = document.getElementById("profile-student-name");
  const profileDivision = document.getElementById("profile-student-division");
  const profileRoll = document.getElementById("profile-student-roll");
  if (nameElement) nameElement.textContent = session.name;
  if (rollElement) rollElement.textContent = isAdmin
    ? "Portal administrator"
    : `Roll no ${getRollNo(session)} · ${session.division || "Division not set"}`;
  if (welcomeElement) welcomeElement.textContent = session.name.split(" ")[0];
  if (avatarElement) avatarElement.textContent = session.name.charAt(0).toUpperCase();
  if (profileName) profileName.textContent = session.name || "Student";
  if (profileDivision) profileDivision.textContent = session.division || "-";
  if (profileRoll) profileRoll.textContent = getRollNo(session);
  if (adminPanel) adminPanel.hidden = !isAdmin;
  if (questionSection) questionSection.hidden = String(session.role || "").toLowerCase() === "admin";
}

