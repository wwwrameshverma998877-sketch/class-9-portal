import { SUBJECTS, STORAGE_KEYS } from "../lib/constants.js";
import { baseClient } from "../lib/supabase.js";
import { normalizeQuizRecords, scoreQuiz } from "../lib/quiz.js";
import { awardCoins } from "../lib/coins.js";
import { escapeHtml, icon, formatDate } from "../ui/dom.js";
import { getClient, isStudent, isLoggedIn } from "../ui/session.js";
import { refreshWallet } from "../ui/wallet.js";

let quizzes = [];
let activeSubject = "All";
let activeQuiz = null;
let currentQuestionIndex = 0;
let selections = [];
let mode = "feed"; // feed | player | results
let lastQuizFetchError = false;
let quizLoadedOnce = false;

function readQuizCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.quizCache);
    if (!raw) return [];
    return normalizeQuizRecords(JSON.parse(raw)).quizzes;
  } catch {
    return [];
  }
}

function writeQuizCache(list) {
  try {
    localStorage.setItem(STORAGE_KEYS.quizCache, JSON.stringify(list));
  } catch {
    // Ignore storage errors.
  }
}

function getSubjects() {
  const present = new Set(quizzes.map((q) => String(q.subject || "Other").trim() || "Other"));
  const ordered = SUBJECTS.filter((s) => present.has(s));
  for (const s of present) {
    if (!ordered.includes(s)) ordered.push(s);
  }
  return ["All", ...ordered];
}

export function renderQuizzesView(container, ctx) {
  container.innerHTML = `
    <section class="page-section quizzes-page" aria-labelledby="quizzes-page-title">
      <div class="page-header-row">
        <div>
          <span class="page-eyebrow">Practice &amp; Mastery</span>
          <h1 id="quizzes-page-title" class="page-title">Quizzes</h1>
          <p class="page-desc">Test yourself on published Class 9 chapter quizzes with instant explanations.</p>
        </div>
        <div class="page-header-actions" id="quiz-header-actions">
          <button type="button" class="btn btn-outline" id="quiz-refresh-btn">${icon("refresh", 17)}<span>Refresh</span></button>
        </div>
      </div>

      <div id="quiz-feed-view" ${mode === "feed" ? "" : "hidden"}>
        <div id="quiz-subject-filters" class="filter-pills" role="group" aria-label="Filter quizzes by subject"></div>
        <p id="quiz-loading-status" class="panel-status" data-tone="neutral" hidden>Loading published quizzes...</p>
        <p id="quiz-feed-status" class="panel-status" data-tone="neutral" hidden></p>
        <div id="quiz-list" class="quiz-grid"></div>
      </div>

      <div id="quiz-player-view" ${mode === "player" ? "" : "hidden"}>
        <div id="quiz-player-inner"></div>
      </div>

      <div id="quiz-results-view" ${mode === "results" ? "" : "hidden"}>
        <div id="quiz-results-inner"></div>
      </div>
    </section>`;

  document.getElementById("quiz-subject-filters")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-quiz-subject]");
    if (!pill) return;
    activeSubject = pill.dataset.quizSubject || "All";
    renderFeed();
  });

  document.getElementById("quiz-refresh-btn")?.addEventListener("click", () => {
    if (mode !== "feed") {
      mode = "feed";
      activeQuiz = null;
      syncViews();
    }
    void fetchQuizzes(true);
  });

  document.getElementById("quiz-list")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-quiz-id]");
    if (!btn) return;
    startQuiz(btn.dataset.quizId);
  });

  syncViews();
  renderFeed();
  if (mode === "player") renderPlayer();
  if (mode === "results") renderResults();

  if (!quizLoadedOnce) {
    void fetchQuizzes(false);
  }

  void ctx;
}

function syncViews() {
  const feed = document.getElementById("quiz-feed-view");
  const player = document.getElementById("quiz-player-view");
  const results = document.getElementById("quiz-results-view");
  if (!feed || !player || !results) return;
  feed.hidden = mode !== "feed";
  player.hidden = mode !== "player";
  results.hidden = mode !== "results";
}

function renderFilterPills() {
  const filtersEl = document.getElementById("quiz-subject-filters");
  if (!filtersEl) return;
  const subjects = getSubjects();
  if (!subjects.some((s) => s.toLowerCase() === activeSubject.toLowerCase())) activeSubject = "All";
  filtersEl.innerHTML = subjects
    .map((subject) => {
      const active = subject.toLowerCase() === activeSubject.toLowerCase();
      return `<button type="button" class="pill${active ? " is-active" : ""}" data-quiz-subject="${escapeHtml(subject)}" aria-pressed="${active}">${escapeHtml(subject)}</button>`;
    })
    .join("");
}

function renderFeed() {
  const listEl = document.getElementById("quiz-list");
  const statusEl = document.getElementById("quiz-feed-status");
  if (!listEl || !statusEl) return;
  renderFilterPills();

  const matching = activeSubject === "All"
    ? quizzes
    : quizzes.filter((quiz) => quiz.subject.toLowerCase() === activeSubject.toLowerCase());

  listEl.innerHTML = matching
    .map((quiz) => {
      const dateLabel = quiz.created_at ? formatDate(quiz.created_at) : "";
      return `<article class="quiz-card">
        <div class="quiz-card-top">
          <span class="subject-badge">${escapeHtml(quiz.subject)}</span>
          <span class="quiz-count-chip">${quiz.questions.length} ${quiz.questions.length === 1 ? "Question" : "Questions"}</span>
        </div>
        <h3 class="quiz-card-title">${escapeHtml(quiz.topic)}</h3>
        <p class="quiz-card-meta">${dateLabel ? `Published ${escapeHtml(dateLabel)}` : "Published quiz"} · Earn up to 25 coins</p>
        <button type="button" class="btn btn-primary quiz-start-button" data-quiz-id="${escapeHtml(quiz.id)}">Start Quiz</button>
      </article>`;
    })
    .join("");

  statusEl.hidden = false;
  if (!quizLoadedOnce && !lastQuizFetchError && quizzes.length === 0) {
    statusEl.textContent = "";
    statusEl.hidden = true;
    return;
  }
  if (matching.length) {
    statusEl.textContent = lastQuizFetchError
      ? "Showing saved quizzes. Check your connection and refresh for the latest list."
      : `${matching.length} ${matching.length === 1 ? "quiz" : "quizzes"} available${activeSubject !== "All" ? ` for ${activeSubject}` : ""}.`;
    statusEl.dataset.tone = lastQuizFetchError ? "warning" : "neutral";
  } else {
    statusEl.textContent = quizzes.length
      ? `No quizzes found for ${activeSubject}.`
      : lastQuizFetchError
        ? "Quizzes could not be loaded right now. Please try refreshing."
        : "No published quizzes are available yet.";
    statusEl.dataset.tone = lastQuizFetchError && !quizzes.length ? "error" : "neutral";
  }
}

async function fetchQuizzes(force = false) {
  const loadingEl = document.getElementById("quiz-loading-status");
  const refreshBtn = document.getElementById("quiz-refresh-btn");
  if (loadingEl) {
    loadingEl.textContent = "Loading published quizzes...";
    loadingEl.hidden = false;
  }
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    const { data, error } = await baseClient
      .from("quizzes")
      .select("id, subject, topic, questions, created_at")
      .order("created_at", { ascending: false });

    if (error) {
      lastQuizFetchError = true;
      if (!quizzes.length) quizzes = readQuizCache();
    } else {
      const normalized = normalizeQuizRecords(data);
      quizzes = normalized.quizzes;
      lastQuizFetchError = false;
      writeQuizCache(quizzes);
    }
    quizLoadedOnce = true;
  } catch {
    lastQuizFetchError = true;
    if (!quizzes.length) quizzes = readQuizCache();
    quizLoadedOnce = true;
  } finally {
    quizLoadedOnce = true;
    if (loadingEl) {
      loadingEl.textContent = "";
      loadingEl.hidden = true;
    }
    if (refreshBtn) refreshBtn.disabled = false;
    if (mode === "feed") renderFeed();
  }
  void force;
}

function startQuiz(quizId) {
  const quiz = quizzes.find((item) => item.id === String(quizId));
  if (!quiz) return;
  activeQuiz = quiz;
  currentQuestionIndex = 0;
  selections = new Array(quiz.questions.length).fill(null);
  mode = "player";
  syncViews();
  renderPlayer();
}

function renderPlayer() {
  const playerInner = document.getElementById("quiz-player-inner");
  if (!playerInner || !activeQuiz) return;
  const question = activeQuiz.questions[currentQuestionIndex];
  if (!question) return;

  const selectedIndex = selections[currentQuestionIndex];
  const hasSelected = selectedIndex !== null && selectedIndex !== undefined;
  const isLast = currentQuestionIndex === activeQuiz.questions.length - 1;
  const total = activeQuiz.questions.length;
  const progressPercent = Math.round(((currentQuestionIndex + 1) / total) * 100);

  const optionsHtml = question.options
    .map((option, index) => {
      let stateClass = "";
      if (hasSelected) {
        if (index === question.correctIndex) stateClass = " is-correct";
        else if (index === selectedIndex) stateClass = " is-incorrect";
      } else {
        stateClass = " is-choosable";
      }
      const statusIcon = hasSelected
        ? index === question.correctIndex
          ? icon("check", 18)
          : index === selectedIndex
            ? icon("close", 18)
            : ""
        : "";
      return `<button type="button" class="quiz-option-btn${stateClass}" data-option-index="${index}" ${hasSelected ? "disabled" : ""} aria-pressed="${String(selectedIndex === index)}">
        <span class="quiz-option-label">${escapeHtml(option.label)}</span>
        <span class="quiz-option-text">${escapeHtml(option.text)}</span>
        <span class="quiz-option-status">${statusIcon}</span>
      </button>`;
    })
    .join("");

  let explanationHtml = "";
  if (hasSelected) {
    const correct = selectedIndex === question.correctIndex;
    explanationHtml = `
      <div class="quiz-explanation ${correct ? "is-correct" : "is-incorrect"}" id="quiz-explanation" role="status">
        <h4>${correct ? icon("check", 18) + " Correct!" : icon("alert", 18) + " Not quite"}</h4>
        ${!correct ? `<p class="quiz-correct-line"><strong>Correct answer:</strong> ${escapeHtml(question.options[question.correctIndex].label)}. ${escapeHtml(question.options[question.correctIndex].text)}</p>` : ""}
        <p class="quiz-explanation-text">${escapeHtml(question.explanation || "No explanation was provided for this question.")}</p>
      </div>`;
  }

  playerInner.innerHTML = `
    <div class="quiz-player-card">
      <div class="quiz-player-topbar">
        <button type="button" class="btn btn-quiet btn-small" id="quiz-exit-btn">${icon("arrowLeft", 16)}<span>Back to Quizzes</span></button>
        <span class="subject-badge">${escapeHtml(activeQuiz.subject)}</span>
      </div>
      <h2 class="quiz-player-topic">${escapeHtml(activeQuiz.topic)}</h2>
      <div class="quiz-progress-meta">
        <span>Question <strong>${currentQuestionIndex + 1}</strong> of ${total}</span>
        <span>${progressPercent}%</span>
      </div>
      <div class="quiz-progress-track" role="progressbar" aria-valuenow="${currentQuestionIndex + 1}" aria-valuemin="1" aria-valuemax="${total}">
        <div class="quiz-progress-fill" style="width: ${progressPercent}%"></div>
      </div>
      <h3 class="quiz-question-prompt">${escapeHtml(question.prompt)}</h3>
      <div class="quiz-options-list">${optionsHtml}</div>
      ${explanationHtml}
      <div class="quiz-player-footer">
        ${hasSelected
          ? `<button type="button" class="btn btn-primary btn-lg" id="quiz-next-btn">${isLast ? "See Results" : "Next Question"} ${icon("arrowRight", 17)}</button>`
          : `<span class="quiz-hint">Choose an option to see the answer and explanation.</span>`}
      </div>
    </div>`;

  document.getElementById("quiz-exit-btn")?.addEventListener("click", () => {
    mode = "feed";
    activeQuiz = null;
    syncViews();
    renderFeed();
  });

  playerInner.querySelectorAll("[data-option-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const optionIndex = Number(btn.dataset.optionIndex);
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 3) return;
      if (selections[currentQuestionIndex] !== null) return;
      selections[currentQuestionIndex] = optionIndex; // Strictly zero-based (0-3).
      renderPlayer();
    });
  });

  document.getElementById("quiz-next-btn")?.addEventListener("click", () => {
    if (isLast) {
      showResults();
    } else {
      currentQuestionIndex += 1;
      renderPlayer();
    }
  });
}

function showResults() {
  mode = "results";
  syncViews();
  renderResults();
  void claimQuizRewardOnce();
}

async function claimQuizRewardOnce() {
  if (!activeQuiz) return;
  const rewardNote = document.getElementById("quiz-reward-note");
  const result = scoreQuiz(activeQuiz.questions, selections);

  if (!isStudent()) {
    if (rewardNote) {
      rewardNote.hidden = false;
      rewardNote.dataset.tone = "neutral";
      rewardNote.innerHTML = isLoggedIn()
        ? "Signed in with an administrator account — coin rewards are for student accounts."
        : `Want coins for your score? <button type="button" class="btn-link" id="quiz-result-login-btn">Sign in</button> as a student before retaking a quiz.`;
      document.getElementById("quiz-result-login-btn")?.addEventListener("click", () => {
        window.dispatchEvent(new CustomEvent("northstar:open-login"));
      });
    }
    return;
  }

  if (!result.rewardAnswers || result.rewardAnswers.length !== activeQuiz.questions.length) {
    if (rewardNote) {
      rewardNote.hidden = false;
      rewardNote.dataset.tone = "neutral";
      rewardNote.textContent = "Answer all questions to claim quiz coins.";
    }
    return;
  }

  if (rewardNote) {
    rewardNote.hidden = false;
    rewardNote.dataset.tone = "neutral";
    rewardNote.textContent = "Claiming your quiz coins...";
  }

  const reward = await awardCoins(getClient(), "quiz", activeQuiz.id, {
    answers: result.rewardAnswers,
    onRefresh: () => refreshWallet()
  });

  if (!document.getElementById("quiz-reward-note")) return;
  rewardNote.dataset.tone = reward.awarded ? "success" : "neutral";
  if (reward.awarded) {
    const parts = [];
    if (reward.result?.completion_awarded) parts.push("completion");
    if (reward.result?.mastery_awarded) parts.push("mastery bonus");
    rewardNote.textContent = `+${reward.amount} coins earned${parts.length ? ` (${parts.join(" + ")})` : ""}!`;
  } else if (reward.unavailable) {
    rewardNote.textContent = "Quiz coin rewards are being activated on the server and aren't available yet.";
  } else {
    rewardNote.textContent = "Quiz reward already claimed for this quiz (or today's quiz reward cap reached).";
  }
}

function renderResults() {
  const resultsInner = document.getElementById("quiz-results-inner");
  if (!resultsInner || !activeQuiz) return;

  const result = scoreQuiz(activeQuiz.questions, selections);
  const quizSnapshot = activeQuiz;

  // Only render "Review incorrect answers" when the student actually missed questions (never at 100%).
  const reviewSectionHtml = result.showReviewIncorrect
    ? `<section class="quiz-review-section" aria-labelledby="quiz-review-heading">
        <h3 id="quiz-review-heading">Review incorrect answers</h3>
        <ul class="quiz-review-list">
          ${result.wrongAnswers
            .map(({ question, selectedIndex, questionNumber }) => {
              const yourAnswer = selectedIndex !== null ? question.options[selectedIndex]?.text : "Not answered";
              const correctOption = question.options[question.correctIndex];
              return `<li class="quiz-review-item">
                <h4>${questionNumber}. ${escapeHtml(question.prompt)}</h4>
                <p class="review-your-answer">Your answer: ${escapeHtml(yourAnswer || "No answer")}</p>
                <p class="review-correct-answer">Correct answer: ${escapeHtml(correctOption.label)}. ${escapeHtml(correctOption.text)}</p>
                ${question.explanation ? `<p class="review-explanation">${escapeHtml(question.explanation)}</p>` : ""}
              </li>`;
            })
            .join("")}
        </ul>
      </section>`
    : "";

  resultsInner.innerHTML = `
    <div class="quiz-results-card">
      <div class="quiz-results-hero">
        <span class="quiz-results-icon">${icon(result.isPerfect ? "trophy" : "quiz", 34)}</span>
        <span class="subject-badge">${escapeHtml(quizSnapshot.subject)}</span>
        <h2>${escapeHtml(quizSnapshot.topic)}</h2>
        <div class="quiz-score-display"><strong id="quiz-score-value">${result.score} / ${result.total}</strong><span id="quiz-percent-value">${result.percentage}%</span></div>
        ${result.isPerfect
          ? `<div class="perfect-score-banner">${icon("sparkles", 20)}<span>Perfect score! Every answer was spot on — no review needed.</span></div>`
          : `<p class="quiz-results-subtitle">You got ${result.wrongAnswers.length} question${result.wrongAnswers.length === 1 ? "" : "s"} to review below. Every retry sharpens your understanding.</p>`}
        <p id="quiz-reward-note" class="form-status" data-tone="neutral" hidden></p>
      </div>
      ${reviewSectionHtml}
      <div class="quiz-results-actions">
        <button type="button" class="btn btn-outline" id="quiz-retake-btn">Retake Quiz</button>
        <button type="button" class="btn btn-primary" id="quiz-back-btn">Back to Quizzes</button>
      </div>
    </div>`;

  document.getElementById("quiz-retake-btn")?.addEventListener("click", () => {
    startQuiz(quizSnapshot.id);
  });
  document.getElementById("quiz-back-btn")?.addEventListener("click", () => {
    mode = "feed";
    activeQuiz = null;
    selections = [];
    syncViews();
    renderFeed();
  });
}
