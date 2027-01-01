import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/scripts/60-quizzes.js", import.meta.url), "utf8");
const functionNames = [
  "normalizeQuizOption",
  "getQuizOptions",
  "getQuizCorrectIndex",
  "normalizeQuizQuestion"
];
const functions = functionNames.map((name) => {
  const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
  assert.ok(match, `${name} is present`);
  return match[0];
}).join("\n");
const normalizeQuizQuestion = runInNewContext(
  `${functions}\nnormalizeQuizQuestion`
);

test("normalizes q as question text and preserves answer details", () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalizeQuizQuestion({
      q: "  Which planet is known as the Red Planet?  ",
      options: ["Earth", "Mars", "Jupiter", "Venus"],
      answer: "B",
      explanation: "Mars appears red because of iron oxide on its surface."
    }))),
    {
      prompt: "Which planet is known as the Red Planet?",
      options: [
        { label: "A", text: "Earth", isCorrect: false },
        { label: "B", text: "Mars", isCorrect: false },
        { label: "C", text: "Jupiter", isCorrect: false },
        { label: "D", text: "Venus", isCorrect: false }
      ],
      correctIndex: 1,
      explanation: "Mars appears red because of iron oxide on its surface."
    }
  );
});

test("keeps existing question, choice, answer, and explanation aliases", () => {
  for (const promptKey of ["question_text", "question", "prompt", "text"]) {
    const result = normalizeQuizQuestion({
      [promptKey]: "Existing prompt",
      choices: ["One", "Two", "Three", "Four"],
      correct_answer: "C",
      rationale: "Existing explanation"
    });

    assert.equal(result.prompt, "Existing prompt", `${promptKey} remains supported`);
    assert.deepEqual(
      JSON.parse(JSON.stringify(result.options)),
      [
        { label: "A", text: "One", isCorrect: false },
        { label: "B", text: "Two", isCorrect: false },
        { label: "C", text: "Three", isCorrect: false },
        { label: "D", text: "Four", isCorrect: false }
      ]
    );
    assert.equal(result.correctIndex, 2);
    assert.equal(result.explanation, "Existing explanation");
  }
});

test("interprets numeric answers as zero-based option indices", () => {
  for (const answer of [0, 1, 2, 3]) {
    const result = normalizeQuizQuestion({
      question: "Choose an option",
      options: ["One", "Two", "Three", "Four"],
      answer
    });

    assert.equal(result.correctIndex, answer);
  }
});

test("rejects numeric answers outside the zero-based option range", () => {
  for (const answer of [4, -1, 1.5, Number.NaN]) {
    const result = normalizeQuizQuestion({
      question: "Choose an option",
      options: ["One", "Two", "Three", "Four"],
      answer
    });

    assert.equal(result, null, `answer ${String(answer)} is invalid`);
  }
});
