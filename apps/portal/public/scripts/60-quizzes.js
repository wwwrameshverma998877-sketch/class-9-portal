function parseQuizQuestions(value) {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch (error) {
      console.error("A quiz contains invalid question JSON.", error);
      return [];
    }
  }
  if (Array.isArray(parsed)) return parsed;
  return Array.isArray(parsed?.questions) ? parsed.questions : [];
}

function normalizeQuizOption(rawOption, index) {
  const text = rawOption && typeof rawOption === "object"
    ? rawOption.text ?? rawOption.value ?? rawOption.label ?? ""
    : rawOption;
  return {
    label: "ABCD"[index],
    text: String(text ?? "").trim(),
    isCorrect: Boolean(rawOption && typeof rawOption === "object" && (rawOption.is_correct || rawOption.isCorrect || rawOption.correct))
  };
}

function getQuizOptions(rawQuestion) {
  const source = rawQuestion.options ?? rawQuestion.choices;
  if (Array.isArray(source)) return source.slice(0, 4).map(normalizeQuizOption);

  const optionKeys = ["A", "B", "C", "D"];
  return optionKeys.map((letter, index) => {
    const option = source && typeof source === "object"
      ? source[letter] ?? source[letter.toLowerCase()]
      : undefined;
    return normalizeQuizOption(
      option ?? rawQuestion[`option_${letter.toLowerCase()}`] ?? rawQuestion[`option${index + 1}`],
      index
    );
  });
}

function getQuizCorrectIndex(rawQuestion, options) {
  const markedIndex = options.findIndex((option) => option.isCorrect);
  if (markedIndex >= 0) return markedIndex;

  const explicitIndex = rawQuestion.correctIndex
    ?? rawQuestion.correct_index
    ?? rawQuestion.correct_answer_index
    ?? rawQuestion.correct_option_index;
  if (explicitIndex !== undefined && explicitIndex !== null) {
    const index = Number(explicitIndex);
    if (Number.isInteger(index) && index >= 0 && index < options.length) return index;
  }

  let answer = rawQuestion.correct_answer
    ?? rawQuestion.correctAnswer
    ?? rawQuestion.correct_option
    ?? rawQuestion.answer_key
    ?? rawQuestion.answer;

  if (answer && typeof answer === "object") {
    if (answer.index !== undefined && answer.index !== null) {
      const index = Number(answer.index);
      if (Number.isInteger(index) && index >= 0 && index < options.length) return index;
    }
    answer = answer.label ?? answer.text ?? answer.value;
  }
  if (typeof answer === "number" && Number.isInteger(answer)) {
    if (answer === 0) return 0;
    if (answer > 0 && answer <= options.length) return answer - 1;
  }

  const answerText = String(answer ?? "").trim();
  const letterMatch = answerText.match(/^(?:option\s*)?([a-d])(?:[\s).:-]|$)/i);
  if (letterMatch) return "ABCD".indexOf(letterMatch[1].toUpperCase());
  if (/^[1-4]$/.test(answerText)) return Number(answerText) - 1;
  return options.findIndex((option) => option.text.toLocaleLowerCase() === answerText.toLocaleLowerCase());
}

function normalizeQuizQuestion(rawQuestion) {
  if (!rawQuestion || typeof rawQuestion !== "object") return null;
  const prompt = String(rawQuestion.question_text ?? rawQuestion.question ?? rawQuestion.prompt ?? rawQuestion.text ?? rawQuestion.q ?? "").trim();
  const options = getQuizOptions(rawQuestion);
  const correctIndex = getQuizCorrectIndex(rawQuestion, options);
  if (!prompt || options.length !== 4 || options.some((option) => !option.text) || correctIndex < 0) return null;
  return {
    prompt,
    options,
    correctIndex,
    explanation: String(rawQuestion.explanation ?? rawQuestion.rationale ?? "").trim()
  };
}

function normalizeQuizRecord(rawQuiz, fallbackIndex = 0) {
  if (!rawQuiz || typeof rawQuiz !== "object") return null;
  const rawQuestions = parseQuizQuestions(rawQuiz.questions);
  if (!rawQuestions.length) return null;
  const questions = rawQuestions.map(normalizeQuizQuestion);
  if (questions.some((question) => !question)) return null;
  const subject = String(rawQuiz.subject || "Other").trim() || "Other";
  const topic = String(rawQuiz.topic || rawQuiz.title || "Untitled quiz").trim() || "Untitled quiz";
  return {
    id: String(rawQuiz.id ?? rawQuiz.quiz_id ?? `local-quiz-${fallbackIndex}`),
    subject,
    topic,
    created_at: typeof rawQuiz.created_at === "string" ? rawQuiz.created_at : "",
    questions
  };
}

function normalizeQuizRecords(rows) {
  const quizzes = [];
  let invalidCount = 0;
  (Array.isArray(rows) ? rows : []).forEach((row, index) => {
    const quiz = normalizeQuizRecord(row, index);
    if (quiz) quizzes.push(quiz);
    else {
      invalidCount += 1;
      console.error("A quiz was skipped because its question data is incomplete or invalid.", row?.id || index);
    }
  });
  return { quizzes, invalidCount };
}

function readQuizCache() {
  try {
    const raw = localStorage.getItem(QUIZ_CACHE_KEY);
    if (!raw) return [];
    const cached = JSON.parse(raw);
    if (!Array.isArray(cached)) {
      console.error("Saved quiz cache has an invalid format.");
      return [];
    }
    return normalizeQuizRecords(cached).quizzes;
  } catch (error) {
    console.error("Unable to read the saved quiz cache.", error);
    return [];
  }
}

function writeQuizCache(quizzes) {
  try {
    localStorage.setItem(QUIZ_CACHE_KEY, JSON.stringify(quizzes));
  } catch (error) {
    console.error("Unable to save quizzes to the local cache.", error);
  }
}

function renderQuizSubjectFilters() {
  const filters = document.getElementById("quiz-subject-filters");
  if (!filters) return;
  const subjectLabels = new Map();
  [...SUBJECTS, ...studentQuizzes.map((quiz) => quiz.subject)].forEach((subject) => {
    const label = String(subject || "").trim();
    if (label && label.toLocaleLowerCase() !== "all" && !subjectLabels.has(label.toLocaleLowerCase())) {
      subjectLabels.set(label.toLocaleLowerCase(), label);
    }
  });
  const subjects = ["All", ...subjectLabels.values()];
  filters.replaceChildren(...subjects.map((subject) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quiz-subject-pill";
    button.dataset.quizSubject = subject;
    button.setAttribute("aria-pressed", String(subject.toLocaleLowerCase() === activeQuizSubject.toLocaleLowerCase()));
    button.classList.toggle("is-active", subject.toLocaleLowerCase() === activeQuizSubject.toLocaleLowerCase());
    button.textContent = subject;
    return button;
  }));
}

function renderQuizFeed() {
  const list = document.getElementById("quiz-list");
  const status = document.getElementById("quiz-feed-status");
  if (!list || !status) return;
  renderQuizSubjectFilters();

  const matchingQuizzes = activeQuizSubject === "All"
    ? studentQuizzes
    : studentQuizzes.filter((quiz) => quiz.subject.toLocaleLowerCase() === activeQuizSubject.toLocaleLowerCase());
  list.replaceChildren(...matchingQuizzes.map((quiz) => {
    const card = document.createElement("article");
    const heading = document.createElement("div");
    const badge = document.createElement("span");
    const topic = document.createElement("h4");
    const questionCount = document.createElement("p");
    const startButton = document.createElement("button");

    card.className = "quiz-card";
    heading.className = "quiz-card-heading";
    badge.className = "quiz-subject-badge";
    badge.textContent = quiz.subject;
    topic.className = "quiz-card-topic";
    topic.textContent = quiz.topic;
    questionCount.className = "quiz-question-count";
    questionCount.textContent = `${quiz.questions.length} ${quiz.questions.length === 1 ? "Question" : "Questions"}`;
    startButton.type = "button";
    startButton.className = "button button-primary quiz-start-button";
    startButton.dataset.quizId = quiz.id;
    startButton.textContent = "Start Quiz";

    heading.append(badge, questionCount);
    card.append(heading, topic, startButton);
    return card;
  }));

  if (matchingQuizzes.length) {
    status.textContent = quizFeedStatusMessage || `${matchingQuizzes.length} ${matchingQuizzes.length === 1 ? "quiz" : "quizzes"} available.`;
    status.classList.toggle("is-error", quizFeedStatusIsError);
  } else {
    status.textContent = studentQuizzes.length
      ? `No quizzes found for ${activeQuizSubject}.`
      : quizFeedStatusMessage || "No published quizzes are available yet.";
    status.classList.toggle("is-error", quizFeedStatusIsError && !studentQuizzes.length);
  }
}

async function fetchQuizzes() {
  if (quizFeedRequestPending) return;
  const refreshButton = document.getElementById("quiz-refresh");
  quizFeedRequestPending = true;
  if (refreshButton) refreshButton.disabled = true;
  quizFeedStatusMessage = "Loading published quizzes...";
  quizFeedStatusIsError = false;
  renderQuizFeed();

  try {
    const { data, error } = await supabaseClient
      .from("quizzes")
      .select("id, subject, topic, questions, created_at")
      .order("created_at", { ascending: false });
    if (error) {
      console.error("Unable to load published quizzes.", error);
      studentQuizzes = readQuizCache();
      quizFeedStatusMessage = studentQuizzes.length
        ? "Showing saved quizzes. Refresh when your connection is restored."
        : "Quizzes could not be loaded. Please try again.";
      quizFeedStatusIsError = true;
    } else {
      const result = normalizeQuizRecords(data);
      studentQuizzes = result.quizzes;
      writeQuizCache(studentQuizzes);
      quizFeedStatusMessage = result.invalidCount
        ? `${result.invalidCount} quiz${result.invalidCount === 1 ? " was" : "zes were"} skipped because the question data is incomplete.`
        : "";
      quizFeedStatusIsError = result.invalidCount > 0;
    }
  } catch (error) {
    console.error("Unable to load published quizzes.", error);
    studentQuizzes = readQuizCache();
    quizFeedStatusMessage = studentQuizzes.length
      ? "Showing saved quizzes. Refresh when your connection is restored."
      : "Quizzes could not be loaded. Please try again.";
    quizFeedStatusIsError = true;
  } finally {
    quizFeedRequestPending = false;
    if (refreshButton) refreshButton.disabled = false;
    renderQuizFeed();
  }
}

function startQuiz(quizId) {
  const quiz = studentQuizzes.find((item) => item.id === String(quizId));
  if (!quiz) return;
  activeQuiz = quiz;
  activeQuizQuestionIndex = 0;
  activeQuizSelections = new Array(quiz.questions.length).fill(null);
  document.getElementById("quiz-feed-view").hidden = true;
  document.getElementById("quiz-results-view").hidden = true;
  document.getElementById("quiz-player-view").hidden = false;
  renderQuizQuestion();
}

function renderQuizQuestion() {
  if (!activeQuiz) return;
  const question = activeQuiz.questions[activeQuizQuestionIndex];
  const selectedIndex = activeQuizSelections[activeQuizQuestionIndex];
  const questionCard = document.getElementById("quiz-question-card");
  const explanation = document.getElementById("quiz-explanation");
  const nextButton = document.getElementById("quiz-next");
  const progress = document.getElementById("quiz-progress");

  document.getElementById("quiz-progress-label").textContent =
    `Question ${activeQuizQuestionIndex + 1} of ${activeQuiz.questions.length}`;
  progress.max = activeQuiz.questions.length;
  progress.value = activeQuizQuestionIndex + 1;

  const prompt = document.createElement("h3");
  prompt.className = "quiz-question-prompt";
  prompt.textContent = question.prompt;
  const options = document.createElement("div");
  options.className = "quiz-options";
  question.options.forEach((option, index) => {
    const button = document.createElement("button");
    const label = document.createElement("span");
    const text = document.createElement("span");
    button.type = "button";
    button.className = "quiz-option-button";
    button.disabled = selectedIndex !== null;
    button.setAttribute("aria-pressed", String(selectedIndex === index));
    label.className = "quiz-option-label";
    label.textContent = "ABCD"[index];
    text.className = "quiz-option-text";
    text.textContent = option.text;
    if (selectedIndex !== null && index === question.correctIndex) button.classList.add("is-correct");
    else if (selectedIndex === index) button.classList.add("is-incorrect");
    button.append(label, text);
    button.addEventListener("click", () => selectQuizAnswer(index));
    options.append(button);
  });
  questionCard.replaceChildren(prompt, options);

  explanation.hidden = selectedIndex === null;
  explanation.classList.toggle("is-correct", selectedIndex === question.correctIndex);
  if (selectedIndex !== null) {
    const heading = document.createElement("h4");
    const detail = document.createElement("p");
    heading.textContent = selectedIndex === question.correctIndex ? "Correct!" : "Not quite";
    detail.textContent = question.explanation || "No explanation was provided for this question.";
    explanation.replaceChildren(heading, detail);
  } else {
    explanation.replaceChildren();
  }

  nextButton.hidden = selectedIndex === null;
  nextButton.textContent = activeQuizQuestionIndex === activeQuiz.questions.length - 1
    ? "See Results"
    : "Next Question \u2192";
}

function selectQuizAnswer(optionIndex) {
  if (!activeQuiz || activeQuizSelections[activeQuizQuestionIndex] !== null) return;
  activeQuizSelections[activeQuizQuestionIndex] = optionIndex;
  renderQuizQuestion();
}

function showQuizResults() {
  if (!activeQuiz) return;
  const score = activeQuizSelections.reduce(
    (total, selectedIndex, index) => total + Number(selectedIndex === activeQuiz.questions[index].correctIndex),
    0
  );
  const total = activeQuiz.questions.length;
  const studentId = getCoinStudentId();
  if (studentId) {
    void awardCoins(studentId, 15, "quiz_completion", activeQuiz.id).catch(handleCoinAwardError);
    if (score / total >= 0.8) {
      void awardCoins(studentId, 10, "quiz_mastery", activeQuiz.id).catch(handleCoinAwardError);
    }
  }
  const wrongQuestions = activeQuiz.questions
    .map((question, index) => ({ question, selectedIndex: activeQuizSelections[index], questionNumber: index + 1 }))
    .filter((entry) => entry.selectedIndex !== entry.question.correctIndex);
  const reviewList = document.getElementById("quiz-review-list");
  document.getElementById("quiz-score").textContent = `${score} / ${total}`;
  document.getElementById("quiz-percentage").textContent = `${Math.round((score / total) * 100)}%`;
  document.getElementById("quiz-perfect-score").hidden = wrongQuestions.length > 0;
  reviewList.replaceChildren(...wrongQuestions.map(({ question, selectedIndex, questionNumber }) => {
    const item = document.createElement("li");
    const prompt = document.createElement("h5");
    const selected = document.createElement("p");
    const correct = document.createElement("p");
    const explanation = document.createElement("p");
    item.className = "quiz-review-item";
    prompt.textContent = `${questionNumber}. ${question.prompt}`;
    selected.className = "quiz-review-your-answer";
    selected.textContent = `Your answer: ${question.options[selectedIndex]?.text || "No answer"}`;
    correct.className = "quiz-review-correct-answer";
    correct.textContent = `Correct answer: ${question.options[question.correctIndex].label}. ${question.options[question.correctIndex].text}`;
    explanation.className = "quiz-review-explanation";
    explanation.textContent = question.explanation || "No explanation was provided.";
    item.append(prompt, selected, correct, explanation);
    return item;
  }));
  document.getElementById("quiz-player-view").hidden = true;
  document.getElementById("quiz-results-view").hidden = false;
}

function returnToQuizFeed() {
  activeQuiz = null;
  activeQuizSelections = [];
  document.getElementById("quiz-player-view").hidden = true;
  document.getElementById("quiz-results-view").hidden = true;
  document.getElementById("quiz-feed-view").hidden = false;
}

