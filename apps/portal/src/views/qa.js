import { SUBJECTS } from "../lib/constants.js";
import { baseClient } from "../lib/supabase.js";
import { awardCoins } from "../lib/coins.js";
import { insertWithOptionalCoinColumns, buildQuestionInsert, buildAnswerInsert } from "../lib/payloads.js";
import { escapeHtml, icon, setStatus, formatRelativeTime, showToast, getInitials } from "../ui/dom.js";
import {
  getClient,
  getRollNumber,
  getSession,
  isAdmin,
  isLoggedIn,
  isStudent,
  trackFocusActivity
} from "../ui/session.js";
import { refreshWallet } from "../ui/wallet.js";

let allQuestions = [];
let allAnswers = [];
let activeSubject = "All";
let searchTerm = "";
let unansweredOnly = false;
let expandedIds = new Set();
let askFormOpen = false;
let loadedOnce = false;

function getAnswersFor(questionId) {
  const list = allAnswers.filter((a) => String(a.doubt_id) === String(questionId));
  return [...list].sort((left, right) => {
    const v = Number(Boolean(right.is_verified)) - Number(Boolean(left.is_verified));
    if (v) return v;
    return (Date.parse(left.created_at) || 0) - (Date.parse(right.created_at) || 0);
  });
}

function getVisibleQuestions() {
  const query = searchTerm.trim().toLowerCase();
  return allQuestions.filter((question) => {
    if (activeSubject !== "All" && String(question.subject || "Other") !== activeSubject) return false;
    if (unansweredOnly && getAnswersFor(question.id).length > 0) return false;
    if (!query) return true;
    return (
      String(question.question_text || "").toLowerCase().includes(query)
      || String(question.author_name || "").toLowerCase().includes(query)
      || String(question.subject || "").toLowerCase().includes(query)
    );
  });
}

export function renderQaView(container) {
  const admin = isAdmin();
  container.innerHTML = `
    <section class="page-section full-width-page qa-page" aria-labelledby="qa-page-title">
      <div class="page-header-row">
        <div>
          <span class="page-eyebrow">Class Discussion</span>
          <h1 id="qa-page-title" class="page-title">Questions &amp; Answers</h1>
          <p class="page-desc">Ask doubts by subject, help classmates, and find answers verified by your teachers.</p>
        </div>
      </div>

      ${admin
        ? `<div class="info-banner compact-banner"><span class="info-banner-icon">${icon("shield", 22)}</span><div class="info-banner-body"><strong>Administrator mode</strong><p>You can reply to threads and pin verified answers. Coin rewards apply to student posts.</p></div></div>`
        : `<div class="ask-card">
            <button type="button" class="ask-card-toggle" id="ask-doubt-toggle" aria-expanded="${String(askFormOpen)}" aria-controls="ask-doubt-panel">
              <span class="ask-card-toggle-left">${icon("qa", 22)}<span>Ask a Question</span></span>
              <span class="ask-toggle-hint">${askFormOpen ? "Hide form" : "+5 coins per question"}</span>
            </button>
            <form id="question-form" class="stack-form ask-form-body" ${askFormOpen ? "" : "hidden"}>
              <div class="form-grid-2">
                <div class="field-group">
                  <label for="question-subject">Subject</label>
                  <select id="question-subject" required>
                    <option value="">Choose a subject</option>
                    ${SUBJECTS.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("")}
                  </select>
                </div>
              </div>
              <div class="field-group">
                <label for="question-text">Your question</label>
                <textarea id="question-text" rows="4" maxlength="2000" required placeholder="Describe what you're stuck on (chapter, exercise, or concept)..."></textarea>
              </div>
              <p id="question-message" class="form-status" data-tone="neutral" hidden></p>
              <div class="form-actions-row">
                <button type="submit" class="btn btn-primary" id="question-submit-btn">${icon("arrowRight", 17)}<span>Post Question</span></button>
              </div>
            </form>
          </div>`}

      <div class="feed-toolbar">
        <div class="search-field">
          <span class="search-icon" aria-hidden="true">${icon("search", 19)}</span>
          <input type="search" id="question-search" class="search-input" placeholder="Search questions, subjects, or classmates..." value="${escapeHtml(searchTerm)}" aria-label="Search questions" />
        </div>
        <div class="feed-toolbar-secondary">
          <label class="filter-checkbox-pill">
            <input type="checkbox" id="unanswered-only-filter" ${unansweredOnly ? "checked" : ""} />
            <span>Unanswered only</span>
          </label>
          <button type="button" class="btn btn-quiet btn-small" id="reset-question-filters">Reset</button>
          <button type="button" class="btn btn-outline btn-small" id="qa-refresh-btn">${icon("refresh", 16)}<span>Refresh</span></button>
        </div>
      </div>

      <div id="question-subject-pills" class="filter-pills" role="group" aria-label="Filter questions by subject"></div>

      <p id="qa-status" class="panel-status" data-tone="neutral">Loading questions...</p>
      <div id="question-feed" class="question-feed full-width-list"></div>
    </section>`;

  document.getElementById("ask-doubt-toggle")?.addEventListener("click", () => {
    askFormOpen = !askFormOpen;
    const toggle = document.getElementById("ask-doubt-toggle");
    const form = document.getElementById("question-form");
    toggle?.setAttribute("aria-expanded", String(askFormOpen));
    if (toggle) toggle.querySelector(".ask-toggle-hint").textContent = askFormOpen ? "Hide form" : "+5 coins per question";
    if (form) form.hidden = !askFormOpen;
  });

  document.getElementById("question-form")?.addEventListener("submit", handleQuestionSubmit);
  document.getElementById("question-search")?.addEventListener("input", (event) => {
    searchTerm = event.target.value || "";
    renderQuestionList();
  });
  document.getElementById("unanswered-only-filter")?.addEventListener("change", (event) => {
    unansweredOnly = event.target.checked;
    renderQuestionList();
  });
  document.getElementById("question-subject-pills")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-qa-subject]");
    if (!pill) return;
    activeSubject = pill.dataset.qaSubject || "All";
    renderQuestionList();
  });
  document.getElementById("reset-question-filters")?.addEventListener("click", () => {
    activeSubject = "All";
    searchTerm = "";
    unansweredOnly = false;
    const searchInput = document.getElementById("question-search");
    const check = document.getElementById("unanswered-only-filter");
    if (searchInput) searchInput.value = "";
    if (check) check.checked = false;
    renderQuestionList();
  });
  document.getElementById("qa-refresh-btn")?.addEventListener("click", () => void fetchQaData(true));

  renderQuestionList();
  void fetchQaData(false);
}

async function fetchQaData(isRefresh) {
  const statusEl = document.getElementById("qa-status");
  const refreshBtn = document.getElementById("qa-refresh-btn");
  if (!loadedOnce || isRefresh) {
    if (statusEl) {
      statusEl.textContent = "Loading questions...";
      statusEl.hidden = false;
      statusEl.dataset.tone = "neutral";
    }
  }
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    const [questionsRes, answersRes] = await Promise.all([
      baseClient.from("questions").select("*").order("created_at", { ascending: false }).limit(500),
      baseClient.from("answers").select("*").order("created_at", { ascending: true }).limit(5000)
    ]);

    if (questionsRes.error) throw questionsRes.error;
    allQuestions = questionsRes.data || [];
    allAnswers = answersRes.error ? [] : answersRes.data || [];
    loadedOnce = true;

    if (statusEl) {
      statusEl.textContent = "";
      statusEl.hidden = true;
    }
  } catch (error) {
    console.error("Unable to load Q&A:", error);
    if (statusEl) {
      statusEl.textContent = loadedOnce
        ? "Couldn't refresh questions. Showing the last loaded list."
        : "Questions could not be loaded. Please check your connection and tap Refresh.";
      statusEl.hidden = false;
      statusEl.dataset.tone = "error";
    }
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }

  renderQuestionList();
}

function renderQuestionList() {
  const pillsEl = document.getElementById("question-subject-pills");
  const feedEl = document.getElementById("question-feed");
  const statusEl = document.getElementById("qa-status");
  if (!pillsEl || !feedEl) return;

  const present = new Set(allQuestions.map((q) => String(q.subject || "Other").trim() || "Other"));
  const subjects = ["All", ...SUBJECTS.filter((s) => present.has(s)), ...[...present].filter((s) => !SUBJECTS.includes(s)).sort()];
  pillsEl.innerHTML = subjects
    .map((subject) => {
      const active = subject === activeSubject;
      return `<button type="button" class="pill${active ? " is-active" : ""}" data-qa-subject="${escapeHtml(subject)}" aria-pressed="${active}">${escapeHtml(subject)}</button>`;
    })
    .join("");

  if (loadedOnce && statusEl && !statusEl.dataset.tone?.includes("error")) {
    statusEl.hidden = true;
  }

  const visible = getVisibleQuestions();
  if (!visible.length) {
    feedEl.innerHTML = `
      <div class="empty-card full-width-card">
        <p>${allQuestions.length ? "No questions match these filters." : loadedOnce ? "No questions have been posted yet. Be the first to ask!" : "Loading questions..."}</p>
      </div>`;
    return;
  }

  const loggedIn = isLoggedIn();
  const admin = isAdmin();
  const session = getSession();

  feedEl.innerHTML = visible
    .map((question) => {
      const qid = String(question.id);
      const answers = getAnswersFor(question.id);
      const expanded = expandedIds.has(qid);
      const verifiedCount = answers.filter((a) => a.is_verified).length;
      const divisionLabel = question.coin_owner_division || question.division || "";

      return `<article class="question-card${expanded ? " is-expanded" : ""}" data-question-card="${escapeHtml(qid)}">
        <div class="question-summary">
          <div class="question-card-top">
            <span class="subject-badge">${escapeHtml(question.subject || "Other")}</span>
            ${divisionLabel ? `<span class="division-chip">${escapeHtml(divisionLabel)}</span>` : ""}
            <span class="question-time">${escapeHtml(formatRelativeTime(question.created_at))}</span>
          </div>
          <p class="question-body-text">${escapeHtml(question.question_text)}</p>
          <div class="question-card-bottom">
            <span class="question-author">${icon("user", 15)}<span>${escapeHtml(question.author_name || "Student")}${question.standard ? ` · Roll ${escapeHtml(question.standard)}` : ""}</span></span>
            <div class="question-actions-right">
              ${verifiedCount ? `<span class="verified-chip">${icon("shield", 14)} ${verifiedCount} verified</span>` : ""}
              <button type="button" class="btn btn-small btn-outline thread-toggle-btn" data-toggle-thread="${escapeHtml(qid)}" aria-expanded="${String(expanded)}" aria-controls="thread-${escapeHtml(qid)}">
                ${icon("qa", 15)}<span>${answers.length} ${answers.length === 1 ? "reply" : "replies"}</span>
              </button>
            </div>
          </div>
        </div>
        <div class="question-thread" id="thread-${escapeHtml(qid)}" ${expanded ? "" : "hidden"}>
          <div class="answers-list">
            ${answers.length
              ? answers.map((answer) => renderAnswerHtml(answer, admin)).join("")
              : `<p class="muted-text replies-empty">No replies yet. You can share the first answer below.</p>`}
          </div>
          <form class="reply-form" data-reply-question="${escapeHtml(qid)}">
            <input type="text" class="reply-input" maxlength="2000" required placeholder="${loggedIn ? "Write a clear, helpful reply..." : "Sign in to write a reply..."}" aria-label="Write a reply" />
            <button type="submit" class="btn btn-primary btn-small reply-submit-btn">Post reply</button>
          </form>
        </div>
      </article>`;
    })
    .join("");

  feedEl.querySelectorAll("[data-toggle-thread]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleThread;
      const thread = document.getElementById(`thread-${id}`);
      const card = feedEl.querySelector(`[data-question-card="${CSS.escape(id)}"]`);
      if (!thread) return;
      const open = thread.hidden;
      thread.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      card?.classList.toggle("is-expanded", open);
      expandedIds[open ? "add" : "delete"](id);
    });
  });

  feedEl.querySelectorAll(".reply-form").forEach((form) => {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = form.querySelector(".reply-input");
      const submitBtn = form.querySelector(".reply-submit-btn");
      void handleReplySubmit(form.dataset.replyQuestion, input, submitBtn);
    });
  });

  if (admin) {
    feedEl.querySelectorAll("[data-verify-answer]").forEach((btn) => {
      btn.addEventListener("click", () => void handleToggleVerify(btn));
    });
  }
  void session;
}

function renderAnswerHtml(answer, admin) {
  const verified = Boolean(answer.is_verified);
  const authorRole = String(answer.author_role || "student").toLowerCase() === "admin" ? "Admin" : "Student";
  return `<article class="answer-card${verified ? " is-verified" : ""}">
    <div class="answer-card-top">
      <div class="answer-author-wrap">
        <span class="answer-avatar" aria-hidden="true">${escapeHtml(getInitials(answer.answered_by))}</span>
        <div>
          <div class="answer-author-line">
            <strong>${escapeHtml(answer.answered_by || "Student")}</strong>
            <span class="role-chip">${authorRole}</span>
          </div>
          <span class="answer-time">${escapeHtml(formatRelativeTime(answer.created_at))}</span>
        </div>
      </div>
      ${verified ? `<span class="verified-chip">${icon("shield", 14)}<span>Admin Verified</span></span>` : ""}
    </div>
    <p class="answer-body-text">${escapeHtml(answer.answer_text)}</p>
    ${admin
      ? `<div class="answer-admin-controls">
          <button type="button" class="btn btn-small btn-outline" data-verify-answer="${escapeHtml(answer.id)}" data-verified="${String(verified)}" aria-pressed="${String(verified)}">${verified ? "Unverify" : "Verify / Pin Answer"}</button>
        </div>`
      : ""}
  </article>`;
}

async function handleQuestionSubmit(event) {
  event.preventDefault();
  if (!isLoggedIn() || !getSession()) {
    window.dispatchEvent(new CustomEvent("northstar:open-login"));
    return;
  }
  if (isAdmin()) return;

  const subject = document.getElementById("question-subject")?.value || "";
  const questionText = document.getElementById("question-text")?.value.trim() || "";
  const messageEl = document.getElementById("question-message");
  const submitBtn = document.getElementById("question-submit-btn");

  if (!subject || !questionText) {
    setStatus(messageEl, "Please choose a subject and write your question.", "neutral");
    return;
  }

  const session = getSession();

  submitBtn.disabled = true;
  setStatus(messageEl, "Posting your question...", "neutral");

  const { data: inserted, error } = await insertWithOptionalCoinColumns(
    getClient(),
    "questions",
    buildQuestionInsert({ session, subject, questionText }),
    "id"
  );

  submitBtn.disabled = false;
  if (error || !inserted) {
    setStatus(messageEl, error?.message || "Unable to post your question. Please try again.", "error");
    return;
  }

  document.getElementById("question-text").value = "";
  trackFocusActivity("question");
  setStatus(messageEl, "Your question is now in the feed.", "success");
  askFormOpen = true;

  if (isStudent() && inserted.id !== undefined) {
    void awardCoins(getClient(), "question", inserted.id, { onRefresh: refreshWallet }).then((reward) => {
      if (reward.awarded) showToast(`+${reward.amount || 5} coins for asking a question!`, "success");
    });
  }

  await fetchQaData(false);
}

async function handleReplySubmit(questionId, input, submitBtn) {
  if (!isLoggedIn() || !getSession()) {
    window.dispatchEvent(new CustomEvent("northstar:open-login"));
    return;
  }
  const text = String(input?.value || "").trim();
  if (!text) return;

  const session = getSession();
  submitBtn.disabled = true;

  const { data: inserted, error } = await insertWithOptionalCoinColumns(
    getClient(),
    "answers",
    buildAnswerInsert({ session, questionId, answerText: text, isAdmin: isAdmin() }),
    "id"
  );

  submitBtn.disabled = false;
  if (error || !inserted) {
    showToast(error?.message || "Unable to post your reply.", "error");
    return;
  }

  if (input) input.value = "";
  expandedIds.add(String(questionId));
  if (isStudent()) trackFocusActivity("answer");

  if (isStudent() && inserted.id !== undefined) {
    void awardCoins(getClient(), "answer", inserted.id, { onRefresh: refreshWallet }).then((reward) => {
      if (reward.awarded) showToast(`+${reward.amount || 8} coins for answering!`, "success");
    });
  }

  await fetchQaData(false);
}

async function handleToggleVerify(btn) {
  const session = getSession();
  if (!isAdmin() || !session) return;
  const answerId = btn.dataset.verifyAnswer;
  const nextValue = btn.dataset.verified !== "true";
  btn.disabled = true;

  try {
    const { data: updated, error } = await getClient().rpc("set_answer_verified", {
      p_division: session.division,
      p_roll_number: String(getRollNumber()),
      p_access_code: session.access_code,
      p_answer_id: String(answerId),
      p_is_verified: nextValue
    });
    if (error) throw error;
    if (!updated) throw new Error("That reply could not be found.");
    const answer = allAnswers.find((item) => String(item.id) === String(answerId));
    if (answer) answer.is_verified = nextValue;
    showToast(nextValue ? "Answer marked as verified." : "Answer verification removed.", "success");
    renderQuestionList();
  } catch (error) {
    showToast(error.message || "Unable to update verification.", "error");
    btn.disabled = false;
  }
}
