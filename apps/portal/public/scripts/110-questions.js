function renderQuestionCard(item, feedName) {
  const card = document.createElement("article");
  const summary = document.createElement("button");
  const avatar = document.createElement("div");
  const body = document.createElement("div");
  const metadata = document.createElement("div");
  const author = document.createElement("strong");
  const division = document.createElement("span");
  const time = document.createElement("span");
  const question = document.createElement("p");
  const answers = document.createElement("div");
  const badge = document.createElement("span");
  const subject = item.subject || "General";
  const divisionName = item.division || item.student_division || "";
  const thread = document.createElement("div");

  card.className = "question-card";
  card.dataset.subject = subject;
  card.dataset.searchText = `${item.author_name || item.author || ""} ${divisionName} ${subject} ${item.question_text || item.question || ""}`.toLocaleLowerCase();
  card.dataset.replyCount = "unknown";
  card.dataset.feed = feedName;
  summary.className = "question-summary";
  summary.type = "button";
  summary.setAttribute("aria-expanded", "false");
  avatar.className = "feed-avatar blue";
  avatar.textContent = (item.author_name || item.author || "S").charAt(0).toUpperCase();
  body.className = "question-body";
  metadata.className = "question-meta";
  author.textContent = item.author_name || item.author || "Student";
  time.className = "question-time";
  time.textContent = formatTimestamp(item.created_at || item.timestamp);
  question.textContent = item.question_text || item.question || "";
  answers.className = "answer-count";
  answers.textContent = "ðŸ’¬ â€¦";
  badge.className = "question-subject-badge";
  badge.textContent = subject;
  division.className = "question-division-badge";
  division.textContent = divisionName;
  if (divisionName) metadata.append(author, division);
  else metadata.append(author);
  metadata.append(time);
  body.append(metadata, badge, question, answers);
  thread.className = "question-thread";
  thread.hidden = true;
  renderReplySection(thread, item);
  const threadHeader = thread.querySelector(".question-thread-header");
  if (threadHeader) {
    threadHeader.hidden = true;
    card.appendChild(threadHeader);
  }
  summary.append(avatar, body);
  summary.addEventListener("click", () => toggleQuestionThread(summary));
  card.append(summary, thread);
  return card;
}

function toggleQuestionThread(summary) {
  const thread = summary.closest(".question-card")?.querySelector(".question-thread");
  if (!thread) return;
  const expanded = summary.getAttribute("aria-expanded") === "true";
  summary.setAttribute("aria-expanded", String(!expanded));
  const threadHeader = summary.closest(".question-card")?.querySelector(".question-thread-header");
  if (threadHeader) threadHeader.hidden = expanded;
  thread.hidden = expanded;
}

document.querySelectorAll("#questions-feed .question-summary").forEach((summary) => {
  summary.addEventListener("click", () => toggleQuestionThread(summary));
});

document.querySelectorAll("#questions-feed .question-thread-back").forEach((backButton) => {
  backButton.addEventListener("click", () => {
    const summary = backButton.closest(".question-card")?.querySelector(".question-summary");
    if (!summary) return;
    toggleQuestionThread(summary);
    summary.focus();
  });
});

async function fetchQuestions() {
  const feed = document.getElementById("questions-feed");
  const { data: questions, error } = await supabaseClient
    .from("questions")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    feed.replaceChildren();
    showMessage(document.getElementById("feed-title"), "Questions feed unavailable", true);
    return;
  }

  allQuestions = questions;
  renderFilteredQuestions();
  void checkForRecentQuestionReplies(questions);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = loginForm.querySelector("button[type='submit']");
  const formData = new FormData(loginForm);
  const rollNo = String(formData.get("rollNo") || "").trim();
  const division = String(formData.get("division") || "").trim();
  submitButton.disabled = true;
  showMessage(loginMessage, "Checking access...");

  try {
    const session = await login(rollNo, division, formData.get("accessCode"));
    if (session?.limitReached) {
      showMessage(loginMessage, "This account is already active on 2 devices. Log out on one device before signing in here.", true);
      return;
    }
    if (!session) {
      showMessage(loginMessage, "No account matches that division, roll number, and access code.", true);
      return;
    }
    persistSession(session);
    loginForm.reset();
    showMessage(loginMessage, "");
    await showApp(session);
  } catch (error) {
    showMessage(loginMessage, error.message || "Unable to verify your Roll Number and Access Code.", true);
    console.error(error);
  } finally {
    submitButton.disabled = false;
  }
});

