import { insertWithOptionalCoinColumns } from "./coins.js";

export { insertWithOptionalCoinColumns };

export function buildQuestionInsert({ session, subject, questionText }) {
  const rollNumber = String(session?.roll_number ?? session?.rollNo ?? "").trim();
  return {
    author_name: String(session?.name || "").trim() || `Student ${rollNumber}`,
    standard: rollNumber,
    subject: String(subject || "Other").trim() || "Other",
    question_text: String(questionText || "").trim(),
    coin_owner_division: String(session?.division || "").trim(),
    coin_owner_roll_number: rollNumber
  };
}

export function buildAnswerInsert({ session, questionId, answerText, isAdmin = false }) {
  const rollNumber = String(session?.roll_number ?? session?.rollNo ?? "").trim();
  return {
    doubt_id: Number.isFinite(Number(questionId)) && String(questionId).trim() !== ""
      ? Number(questionId)
      : questionId,
    answer_text: String(answerText || "").trim(),
    answered_by: String(session?.name || "").trim() || `Student ${rollNumber}`,
    author_role: isAdmin ? "admin" : "student",
    roll_number: rollNumber,
    coin_owner_division: String(session?.division || "").trim(),
    coin_owner_roll_number: rollNumber
  };
}

export function buildPollVoteInsert({ session, pollId, optionId }) {
  return {
    poll_id: pollId,
    roll_number: String(session?.roll_number ?? session?.rollNo ?? "").trim(),
    option_id: Number(optionId),
    coin_owner_division: String(session?.division || "").trim()
  };
}
