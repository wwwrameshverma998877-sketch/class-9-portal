import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL("../../../supabase/migrations/20270101000000_harden_northstar_coin_claims.sql", import.meta.url),
  "utf8"
);
const syncMigration = readFileSync(
  new URL("../../../supabase/migrations/20270102000000_sync_portal_notes_quiz_coins.sql", import.meta.url),
  "utf8"
);
const coinClient = readFileSync(new URL("../public/scripts/55-coins.js", import.meta.url), "utf8");
const quizClient = readFileSync(new URL("../public/scripts/60-quizzes.js", import.meta.url), "utf8");
const pollClient = readFileSync(new URL("../public/scripts/100-polls.js", import.meta.url), "utf8");
const answerClient = readFileSync(new URL("../public/scripts/80-answers.js", import.meta.url), "utf8");
const questionClient = readFileSync(new URL("../public/scripts/130-forms.js", import.meta.url), "utf8");
const notesClient = readFileSync(new URL("../public/scripts/30-notifications.js", import.meta.url), "utf8");
const dailyClaim = migration.match(/CREATE OR REPLACE FUNCTION public\.claim_daily_checkin\(\)[\s\S]*?\n\$\$;/)?.[0];
const quizClaim = migration.match(/CREATE OR REPLACE FUNCTION public\.claim_quiz_reward\(p_quiz_id uuid, p_answers jsonb\)[\s\S]*?\n\$\$;/)?.[0];
const quizCorrectIndex = migration.match(/CREATE OR REPLACE FUNCTION public\.northstar_coin_quiz_correct_index\(p_question jsonb\)[\s\S]*?\n\$\$;/)?.[0];
const grantHelper = migration.match(/CREATE OR REPLACE FUNCTION public\.northstar_coin_grant_reward\([\s\S]*?\n\$\$;/)?.[0];

test("coin activity dates are fixed to India time and client timezone headers are unused", () => {
  assert.match(migration, /now\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date/);
  assert.doesNotMatch(migration, /clock_timestamp\(\).*Asia\/Kolkata/);
  assert.doesNotMatch(migration, /x-northstar-timezone/);
  assert.doesNotMatch(coinClient, /x-northstar-timezone|getCoinTimeZone/);
  assert.match(coinClient, /timeZone: "Asia\/Kolkata"/);
  assert.match(dailyClaim || "", /northstar_coin_student_identity\(\)/);
});

test("daily check-in uses server date and serializes replay checks before insertion", () => {
  assert.ok(dailyClaim, "daily check-in RPC exists");
  assert.match(dailyClaim, /activity_date date := \(now\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date/);
  assert.match(dailyClaim, /'daily_checkin', to_char\(activity_date, 'YYYY-MM-DD'\), activity_date/);
  assert.ok(grantHelper, "internal reward helper exists");
  assert.ok(grantHelper.indexOf("pg_advisory_xact_lock") < grantHelper.indexOf("IF EXISTS"));
  assert.ok(grantHelper.indexOf("IF EXISTS") < grantHelper.indexOf("INSERT INTO public.coin_transactions"));
  assert.match(migration, /REVOKE INSERT ON TABLE public\.coin_transactions FROM PUBLIC, anon, authenticated/);
});

test("quiz reward validates persisted questions and answer indices before calculating mastery", () => {
  assert.ok(quizClaim, "quiz reward RPC exists");
  assert.match(quizClaim, /jsonb_array_length\(p_answers\) <> question_count/);
  assert.match(quizClaim, /northstar_coin_quiz_correct_index\(question\)/);
  assert.match(quizClaim, /score := score \+ 1/);
  assert.match(quizClaim, /score::numeric \/ question_count >= 0\.8/);
  assert.match(quizClaim, /northstar_coin_grant_reward\(\s*credential, 15, 'quiz_completion'/);
  assert.match(quizCorrectIndex || "", /regexp_replace\([\s\S]*?\[\[:space:\]\]/);
  assert.match(quizCorrectIndex || "", /lower\(answer_text\)/);
});

test("quiz scoring mirrors normalized option schemas and zero-based correct indices", () => {
  assert.ok(quizCorrectIndex, "persisted quiz answer normalizer exists");
  assert.equal(
    quizCorrectIndex.split("'^[[:space:]]+|[[:space:]]+$'").length - 1,
    4,
    "prompt, options, answer key, and option comparison trim whitespace"
  );
  assert.match(quizCorrectIndex, /answer_text ~\* '\^\(option\\s\*\)\?\(\[a-d\]\)/);
  assert.match(quizCorrectIndex, /answer_text ~ '\^\[1-4\]\$'/);
  for (const field of [
    "'options'",
    "'choices'",
    "'option_a'",
    "'option1'",
    "'correctIndex'",
    "'correct_index'",
    "'correct_answer_index'",
    "'correct_option_index'",
    "'correct_answer'",
    "'correctAnswer'",
    "'correct_option'",
    "'answer_key'",
    "'answer'"
  ]) {
    assert.ok(quizCorrectIndex.includes(field), `${field} remains supported`);
  }
  assert.match(quizCorrectIndex, /jsonb_typeof\(answer_value\) = 'number'/);
  assert.match(quizCorrectIndex, /explicit_number = trunc\(explicit_number\) AND explicit_number BETWEEN 0 AND 3/);
  assert.match(quizClaim || "", /p_answers ->> answer_index\)::integer = correct_index/);
});

test("poll and QA rewards bind source rows to the validated student identity", () => {
  for (const ownerColumn of ["coin_owner_division", "coin_owner_roll_number"]) {
    assert.ok(migration.includes(`ADD COLUMN IF NOT EXISTS ${ownerColumn} text`));
  }
  assert.match(migration, /answer\.coin_owner_division = credential\.division/);
  assert.match(migration, /question\.coin_owner_roll_number = credential\.roll_number::text/);
  assert.match(migration, /vote\.coin_owner_division = credential\.division/);
  assert.match(migration, /option\.poll_id = vote\.poll_id/);
});

test("frontend sends claims only through reward RPCs", () => {
  assert.doesNotMatch(coinClient, /\.from\(["']coin_transactions["']\)/);
  for (const rpcName of [
    "claim_daily_checkin",
    "claim_quiz_reward",
    "claim_answer_reward",
    "claim_question_reward",
    "claim_poll_vote_reward",
    "claim_note_open_reward"
  ]) {
    assert.ok(coinClient.includes(rpcName), `${rpcName} is routed from the coin client`);
    assert.ok(migration.includes(`public.${rpcName}(`), `${rpcName} exists in the migration`);
  }
  assert.match(quizClient, /awardCoins\(studentId, "quiz", activeQuiz\.id, activeQuizSelections\)/);
  assert.match(pollClient, /awardCoins\(studentId, "poll_vote", poll\.poll_id\)/);
  assert.match(answerClient, /awardCoins\(studentId, "answer", insertedAnswer\.id\)/);
  assert.match(questionClient, /awardCoins\(studentId, "question", insertedQuestion\.id\)/);
  assert.match(notesClient, /awardCoins\(studentId, "note_open", noteLink\.dataset\.noteId\)/);
  assert.match(pollClient, /coin_owner_division:/);
  assert.match(answerClient, /coin_owner_roll_number:/);
  assert.match(questionClient, /coin_owner_roll_number:/);
});

test("sync migration supplies every wallet column used by coin reward updates", () => {
  for (const column of ["balance", "last_checkin_date", "updated_at"]) {
    assert.match(
      syncMigration,
      new RegExp(`ADD COLUMN IF NOT EXISTS ${column}\\b`),
      `${column} is present for the wallet update trigger`
    );
  }
  assert.match(syncMigration, /GRANT EXECUTE ON FUNCTION public\.claim_quiz_reward\(uuid, jsonb\)/);
  assert.doesNotMatch(syncMigration, /CREATE OR REPLACE FUNCTION public\.claim_quiz_reward/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.claim_quiz_reward\(p_quiz_id uuid, p_answers jsonb\)/);
});
