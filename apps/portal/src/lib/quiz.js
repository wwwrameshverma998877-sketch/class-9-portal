const OPTION_LETTERS = "ABCD";

export function parseQuizQuestions(value) {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (Array.isArray(parsed)) return parsed;
  return Array.isArray(parsed?.questions) ? parsed.questions : [];
}

function toFlag(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value.trim() !== "" && value.trim().toLowerCase() !== "false";
  return Boolean(value);
}

export function normalizeQuizOption(rawOption, index) {
  const isObject = Boolean(rawOption && typeof rawOption === "object" && !Array.isArray(rawOption));
  const text = isObject
    ? rawOption.text ?? rawOption.value ?? rawOption.label ?? ""
    : rawOption;
  return {
    label: OPTION_LETTERS[index] || String(index + 1),
    text: String(text ?? "").trim(),
    isCorrect: isObject
      ? toFlag(rawOption.is_correct) || toFlag(rawOption.isCorrect) || toFlag(rawOption.correct)
      : false
  };
}

export function getQuizOptions(rawQuestion) {
  const source = rawQuestion.options ?? rawQuestion.choices;
  if (Array.isArray(source)) {
    return source.slice(0, 4).map((option, index) => normalizeQuizOption(option, index));
  }

  return OPTION_LETTERS.split("").map((letter, index) => {
    const option = source && typeof source === "object"
      ? source[letter] ?? source[letter.toLowerCase()]
      : undefined;
    return normalizeQuizOption(
      option ?? rawQuestion[`option_${letter.toLowerCase()}`] ?? rawQuestion[`option${index + 1}`],
      index
    );
  });
}

function toValidExplicitIndex(value, optionsLength) {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0 || num >= optionsLength || num < 0 || num > 3) return null;
  return num;
}

export function getQuizCorrectIndex(rawQuestion, options) {
  const markedIndex = options.findIndex((option) => option.isCorrect);
  if (markedIndex >= 0) return markedIndex;

  const explicitIndex = rawQuestion.correctIndex
    ?? rawQuestion.correct_index
    ?? rawQuestion.correct_answer_index
    ?? rawQuestion.correct_option_index;
  const explicitResolved = toValidExplicitIndex(explicitIndex, options.length);
  if (explicitResolved !== null) return explicitResolved;

  let answer = rawQuestion.correct_answer
    ?? rawQuestion.correctAnswer
    ?? rawQuestion.correct_option
    ?? rawQuestion.answer_key
    ?? rawQuestion.answer;

  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const indexResolved = toValidExplicitIndex(answer.index, options.length);
    if (indexResolved !== null) return indexResolved;
    answer = answer.label ?? answer.text ?? answer.value;
  }

  if (typeof answer === "number") {
    // Numeric answers in public.quizzes are strictly zero-based option indices (0-3).
    return Number.isInteger(answer) && answer >= 0 && answer < options.length && answer <= 3
      ? answer
      : -1;
  }

  const answerText = String(answer ?? "").trim();
  if (!answerText) return -1;

  const letterMatch = answerText.match(/^(?:option\s*)?([a-d])(?:[\s).:-]|$)/i);
  if (letterMatch) return OPTION_LETTERS.indexOf(letterMatch[1].toUpperCase());
  if (/^[1-4]$/.test(answerText)) return Number(answerText) - 1;
  return options.findIndex((option) => option.text.toLocaleLowerCase() === answerText.toLocaleLowerCase());
}

function firstText(source, keys) {
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "";
}

export function normalizeQuizQuestion(rawQuestion) {
  if (!rawQuestion || typeof rawQuestion !== "object" || Array.isArray(rawQuestion)) return null;
  const prompt = firstText(rawQuestion, ["question_text", "question", "prompt", "text", "q"]);
  const options = getQuizOptions(rawQuestion);
  const correctIndex = getQuizCorrectIndex(rawQuestion, options);
  if (
    !prompt
    || options.length !== 4
    || options.some((option) => !option.text)
    || !Number.isInteger(correctIndex)
    || correctIndex < 0
    || correctIndex > 3
  ) {
    return null;
  }
  return {
    prompt,
    options,
    correctIndex,
    explanation: String(rawQuestion.explanation ?? rawQuestion.rationale ?? "").trim()
  };
}

export function normalizeQuizRecord(rawQuiz, fallbackIndex = 0) {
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

export function normalizeQuizRecords(rows) {
  const quizzes = [];
  let invalidCount = 0;
  (Array.isArray(rows) ? rows : []).forEach((row, index) => {
    const quiz = normalizeQuizRecord(row, index);
    if (quiz) quizzes.push(quiz);
    else invalidCount += 1;
  });
  return { quizzes, invalidCount };
}

export function isValidOptionIndex(value) {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof num === "number" && Number.isInteger(num) && num >= 0 && num <= 3;
}

export function buildQuizRewardAnswers(selections) {
  if (!Array.isArray(selections) || !selections.length) return null;
  const normalized = selections.map((value) => {
    if (typeof value === "number") return value;
    if (typeof value === "string" && value.trim() !== "") return Number(value);
    return NaN;
  });
  if (!normalized.every((value) => Number.isInteger(value) && value >= 0 && value <= 3)) {
    return null;
  }
  return normalized;
}

export function scoreQuiz(questions, selections) {
  const list = Array.isArray(questions) ? questions : [];
  const chosen = Array.isArray(selections) ? selections : [];
  const total = list.length;
  let score = 0;

  const wrongAnswers = [];
  list.forEach((question, index) => {
    const selectedIndex = chosen[index];
    const isCorrect = Number.isInteger(selectedIndex) && selectedIndex === question.correctIndex;
    if (isCorrect) score += 1;
    else {
      wrongAnswers.push({
        index,
        questionNumber: index + 1,
        question,
        selectedIndex: Number.isInteger(selectedIndex) ? selectedIndex : null
      });
    }
  });

  const percentage = total > 0 ? Math.round((score / total) * 100) : 0;
  const isPerfect = total > 0 && score === total;

  return {
    score,
    total,
    percentage,
    isPerfect,
    wrongAnswers,
    showReviewIncorrect: !isPerfect && wrongAnswers.length > 0,
    rewardAnswers: total > 0 && chosen.length === total ? buildQuizRewardAnswers(chosen) : null
  };
}
