import assert from "node:assert/strict";
import test from "node:test";
import {
  parseQuizQuestions,
  normalizeQuizQuestion,
  normalizeQuizRecords,
  getQuizCorrectIndex,
  isValidOptionIndex,
  buildQuizRewardAnswers,
  scoreQuiz
} from "../src/lib/quiz.js";

const FOUR_OPTIONS = ["One", "Two", "Three", "Four"];

test("normalizes q as question text and preserves answer details", () => {
  const result = normalizeQuizQuestion({
    q: "  Which planet is known as the Red Planet?  ",
    options: ["Earth", "Mars", "Jupiter", "Venus"],
    answer: "B",
    explanation: "Mars appears red because of iron oxide on its surface."
  });

  assert.deepEqual(result, {
    prompt: "Which planet is known as the Red Planet?",
    options: [
      { label: "A", text: "Earth", isCorrect: false },
      { label: "B", text: "Mars", isCorrect: false },
      { label: "C", text: "Jupiter", isCorrect: false },
      { label: "D", text: "Venus", isCorrect: false }
    ],
    correctIndex: 1,
    explanation: "Mars appears red because of iron oxide on its surface."
  });
});

test("supports question_text, question, prompt, text, choices, correct_answer and rationale aliases", () => {
  for (const promptKey of ["question_text", "question", "prompt", "text"]) {
    const result = normalizeQuizQuestion({
      [promptKey]: "Existing prompt",
      choices: ["One", "Two", "Three", "Four"],
      correct_answer: "C",
      rationale: "Existing explanation"
    });

    assert.ok(result, `${promptKey} produces a valid question`);
    assert.equal(result.prompt, "Existing prompt");
    assert.deepEqual(
      result.options.map((option) => option.text),
      FOUR_OPTIONS
    );
    assert.equal(result.correctIndex, 2);
    assert.equal(result.explanation, "Existing explanation");
  }
});

test("treats numeric answers as strict zero-based indices 0-3 and rejects out-of-range values", () => {
  for (const answer of [0, 1, 2, 3]) {
    const result = normalizeQuizQuestion({
      q: "Live schema question",
      options: ["A opt", "B opt", "C opt", "D opt"],
      answer,
      explanation: ""
    });
    assert.ok(result, `numeric answer ${answer} is accepted`);
    assert.equal(result.correctIndex, answer);
  }

  for (const answer of [4, -1, 1.5, Number.NaN, Infinity, -0.5]) {
    const result = normalizeQuizQuestion({
      question: "Choose an option",
      options: FOUR_OPTIONS,
      answer
    });
    assert.equal(result, null, `numeric answer ${String(answer)} must be rejected`);
  }
});

test("supports 1-based numeric strings, option letters, and exact option text", () => {
  for (const [answer, expected] of [
    ["1", 0],
    ["2", 1],
    ["3", 2],
    ["4", 3],
    ["A", 0],
    ["d", 3],
    ["Option C", 2],
    ["option b.", 1],
    ["Three", 2]
  ]) {
    assert.equal(
      getQuizCorrectIndex({ answer, options: FOUR_OPTIONS }, normalizeOptions()),
      expected,
      `answer ${answer} maps to index ${expected}`
    );
  }

  // Numeric string "0" is not a 1-based label; exact-text lookup fails -> invalid (-1).
  assert.equal(normalizeQuizQuestion({ question: "Q", options: FOUR_OPTIONS, answer: "5" }), null);
});

function normalizeOptions() {
  return FOUR_OPTIONS.map((text, index) => ({
    label: "ABCD"[index],
    text,
    isCorrect: false
  }));
}

test("rejects malformed questions and reports invalidCount in normalizeQuizRecords", () => {
  assert.equal(normalizeQuizQuestion(null), null);
  assert.equal(normalizeQuizQuestion({ question: "", options: FOUR_OPTIONS, answer: 0 }), null);
  assert.equal(normalizeQuizQuestion({ question: "Q", options: ["A", "B"], answer: 0 }), null);
  assert.equal(normalizeQuizQuestion({ question: "Q", options: ["A", "", "C", "D"], answer: 0 }), null);

  assert.deepEqual(parseQuizQuestions("not json"), []);
  assert.deepEqual(parseQuizQuestions('{"questions":[{"q":"x"}]}'), [{ q: "x" }]);

  const { quizzes, invalidCount } = normalizeQuizRecords([
    {
      id: "quiz-1",
      subject: "Science I",
      topic: "Motion",
      questions: [{ q: "Q1", options: FOUR_OPTIONS, answer: 0 }]
    },
    {
      id: "quiz-bad",
      subject: "Science I",
      topic: "Broken",
      questions: [{ q: "Q2", options: FOUR_OPTIONS, answer: 4 }]
    },
    { id: "empty-quiz", questions: [] }
  ]);

  assert.equal(quizzes.length, 1);
  assert.equal(invalidCount, 2);
  assert.equal(quizzes[0].id, "quiz-1");
  assert.equal(quizzes[0].topic, "Motion");
});

test("isValidOptionIndex and buildQuizRewardAnswers enforce 0-3 integers for p_answers", () => {
  assert.equal(isValidOptionIndex(0), true);
  assert.equal(isValidOptionIndex(3), true);
  assert.equal(isValidOptionIndex(4), false);
  assert.equal(isValidOptionIndex(-1), false);
  assert.equal(isValidOptionIndex(1.5), false);
  assert.equal(isValidOptionIndex(NaN), false);

  assert.deepEqual(buildQuizRewardAnswers([0, 1, 2, 3]), [0, 1, 2, 3]);
  assert.deepEqual(buildQuizRewardAnswers(["0", "3"]), [0, 3]);

  for (const bad of [[-1], [4], [1.5], [NaN], [], ["", 1], [null, 1], null, "0,1"]) {
    assert.equal(buildQuizRewardAnswers(bad), null, `buildQuizRewardAnswers rejects ${JSON.stringify(bad)}`);
  }
});

test("scoreQuiz hides Review incorrect answers at 100% and reports wrong answers otherwise", () => {
  const questions = [
    normalizeQuizQuestion({ q: "Q1", options: FOUR_OPTIONS, answer: 0, explanation: "First" }),
    normalizeQuizQuestion({ q: "Q2", options: FOUR_OPTIONS, answer: 2, explanation: "Second" }),
    normalizeQuizQuestion({ q: "Q3", options: FOUR_OPTIONS, answer: 3 })
  ];

  const perfect = scoreQuiz(questions, [0, 2, 3]);
  assert.equal(perfect.score, 3);
  assert.equal(perfect.total, 3);
  assert.equal(perfect.percentage, 100);
  assert.equal(perfect.isPerfect, true);
  assert.equal(perfect.showReviewIncorrect, false);
  assert.deepEqual(perfect.wrongAnswers, []);
  assert.deepEqual(perfect.rewardAnswers, [0, 2, 3]);

  const imperfect = scoreQuiz(questions, [0, 1, 3]);
  assert.equal(imperfect.score, 2);
  assert.equal(imperfect.percentage, 67);
  assert.equal(imperfect.isPerfect, false);
  assert.equal(imperfect.showReviewIncorrect, true);
  assert.equal(imperfect.wrongAnswers.length, 1);
  assert.equal(imperfect.wrongAnswers[0].questionNumber, 2);
  assert.equal(imperfect.wrongAnswers[0].selectedIndex, 1);
  assert.ok(imperfect.rewardAnswers.every((value) => Number.isInteger(value) && value >= 0 && value <= 3));

  const unanswered = scoreQuiz(questions, [0]);
  assert.equal(unanswered.score, 1);
  assert.equal(unanswered.wrongAnswers[1].selectedIndex, null);
  assert.equal(unanswered.rewardAnswers, null);
});
