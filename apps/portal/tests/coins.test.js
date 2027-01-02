import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";
import {
  COIN_RPC_NAMES,
  getCoinRpcCall,
  awardCoins,
  getIndiaDateString,
  insertWithOptionalCoinColumns,
  isRpcMissingError,
  isMissingColumnError
} from "../src/lib/coins.js";
import {
  buildQuestionInsert,
  buildAnswerInsert,
  buildPollVoteInsert
} from "../src/lib/payloads.js";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

function listSourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...listSourceFiles(full));
    else if (full.endsWith(".js")) files.push(full);
  }
  return files;
}

function createRpcClient(handler) {
  const calls = [];
  return {
    calls,
    async rpc(name, params) {
      calls.push({ name, params });
      return handler(name, params);
    }
  };
}

test("all six coin reward reasons route to their exact RPC names and parameter shapes", () => {
  assert.deepEqual(COIN_RPC_NAMES, {
    daily_checkin: "claim_daily_checkin",
    quiz: "claim_quiz_reward",
    answer: "claim_answer_reward",
    question: "claim_question_reward",
    poll_vote: "claim_poll_vote_reward",
    note_open: "claim_note_open_reward"
  });

  assert.deepEqual(getCoinRpcCall("daily_checkin", ""), { name: "claim_daily_checkin", params: {} });
  assert.deepEqual(getCoinRpcCall("quiz", "quiz-uuid", [0, 2, 3, 1]), {
    name: "claim_quiz_reward",
    params: { p_quiz_id: "quiz-uuid", p_answers: [0, 2, 3, 1] }
  });
  assert.deepEqual(getCoinRpcCall("answer", 42), {
    name: "claim_answer_reward",
    params: { p_answer_id: "42" }
  });
  assert.deepEqual(getCoinRpcCall("question", 7), {
    name: "claim_question_reward",
    params: { p_question_id: "7" }
  });
  assert.deepEqual(getCoinRpcCall("poll_vote", 9), {
    name: "claim_poll_vote_reward",
    params: { p_poll_id: "9" }
  });
  assert.deepEqual(getCoinRpcCall("note_open", 15), {
    name: "claim_note_open_reward",
    params: { p_note_id: "15" }
  });

  assert.equal(getCoinRpcCall("direct_credit", "1"), null);
  assert.equal(getCoinRpcCall("question", ""), null);
});

test("awardCoins rejects invalid quiz p_answers without ever calling the RPC", async () => {
  for (const badAnswers of [[-1], [4], [1.5], [NaN], [], null, ["nope"], [0, 99]]) {
    const client = createRpcClient(() => ({ data: { completion_awarded: true }, error: null }));
    const result = await awardCoins(client, "quiz", "quiz-1", { answers: badAnswers });
    assert.equal(result.awarded, false);
    assert.equal(result.reason, "invalid-reward");
    assert.equal(client.calls.length, 0, `no RPC call for invalid answers ${JSON.stringify(badAnswers)}`);
  }
});

test("awardCoins passes strict 0-3 integer p_answers and computes quiz completion/mastery amounts", async () => {
  const cases = [
    [{ completion_awarded: true, mastery_awarded: false }, 15, true],
    [{ completion_awarded: false, mastery_awarded: true }, 10, true],
    [{ completion_awarded: true, mastery_awarded: true }, 25, true],
    [{ completion_awarded: false, mastery_awarded: false }, 0, false]
  ];

  for (const [rpcData, expectedAmount, expectedAwarded] of cases) {
    let refreshCount = 0;
    const client = createRpcClient(() => ({ data: rpcData, error: null }));
    const result = await awardCoins(client, "quiz", "quiz-uuid-9", {
      answers: [0, 3, 1, 2],
      onRefresh: async () => { refreshCount += 1; }
    });

    assert.equal(result.awarded, expectedAwarded);
    assert.equal(result.amount, expectedAmount);
    assert.deepEqual(client.calls, [
      { name: "claim_quiz_reward", params: { p_quiz_id: "quiz-uuid-9", p_answers: [0, 3, 1, 2] } }
    ]);
    assert.equal(refreshCount, expectedAwarded ? 1 : 0, "wallet refresh only runs when coins were awarded");
  }
});

test("awardCoins handles daily check-in params, non-quiz defaults, missing RPCs (PGRST202), and duplicate claims (23505)", async () => {
  const dailyClient = createRpcClient(() => ({ data: { awarded: true }, error: null }));
  const daily = await awardCoins(dailyClient, "daily_checkin");
  assert.deepEqual(dailyClient.calls, [{ name: "claim_daily_checkin", params: {} }]);
  assert.equal(daily.awarded, true);
  assert.equal(daily.amount, 10);

  const defaults = [
    ["question", "claim_question_reward", "p_question_id", 5],
    ["answer", "claim_answer_reward", "p_answer_id", 8],
    ["poll_vote", "claim_poll_vote_reward", "p_poll_id", 3],
    ["note_open", "claim_note_open_reward", "p_note_id", 2]
  ];
  for (const [reason, rpcName, paramKey, amount] of defaults) {
    const client = createRpcClient(() => ({ data: { awarded: true }, error: null }));
    const result = await awardCoins(client, reason, 101);
    assert.equal(result.awarded, true);
    assert.equal(result.amount, amount);
    assert.deepEqual(client.calls, [{ name: rpcName, params: { [paramKey]: "101" } }]);
  }

  const missingClient = createRpcClient(() => ({
    data: null,
    error: { code: "PGRST202", message: "Could not find the function public.claim_daily_checkin", status: 404 }
  }));
  const missing = await awardCoins(missingClient, "daily_checkin");
  assert.equal(missing.awarded, false);
  assert.equal(missing.unavailable, true);
  assert.equal(missing.reason, "rpc-unavailable");

  const throwingClient = {
    async rpc() {
      throw { code: "42883", message: "function claim_daily_checkin() does not exist" };
    }
  };
  const thrownMissing = await awardCoins(throwingClient, "daily_checkin");
  assert.equal(thrownMissing.unavailable, true);
  assert.equal(thrownMissing.reason, "rpc-unavailable");

  const duplicateClient = createRpcClient(() => ({
    data: null,
    error: { code: "23505", message: "duplicate key value violates unique constraint" }
  }));
  const duplicate = await awardCoins(duplicateClient, "daily_checkin");
  assert.equal(duplicate.awarded, false);
  assert.equal(duplicate.reason, "already-awarded-or-capped");
  assert.equal(duplicate.unavailable, undefined);

  const deniedClient = createRpcClient(() => ({
    data: null,
    error: { code: "42501", message: "permission denied for function" }
  }));
  const denied = await awardCoins(deniedClient, "daily_checkin");
  assert.equal(denied.awarded, false);
  assert.equal(denied.unavailable, undefined);
});

test("isRpcMissingError and getIndiaDateString follow India (Asia/Kolkata) date boundaries", () => {
  assert.equal(isRpcMissingError({ code: "PGRST202" }), true);
  assert.equal(isRpcMissingError({ code: "42883" }), true);
  assert.equal(isRpcMissingError({ code: "23505" }), false);
  assert.equal(isMissingColumnError({ code: "42703" }), true);
  assert.equal(isMissingColumnError({ code: "PGRST204" }), true);

  // 2026-12-31 18:30 UTC is 2027-01-01 00:00 in Asia/Kolkata (UTC+05:30).
  assert.equal(getIndiaDateString(new Date("2026-12-31T18:30:00.000Z")), "2027-01-01");
  assert.equal(getIndiaDateString(new Date("2026-12-31T18:29:59.000Z")), "2026-12-31");
});

test("question, answer, and poll vote inserts include coin_owner_* attribution columns", () => {
  const session = { name: "Asha", roll_number: "12", division: "Karma" };

  const question = buildQuestionInsert({ session, subject: "Science I", questionText: "  What is inertia?  " });
  assert.equal(question.author_name, "Asha");
  assert.equal(question.standard, "12");
  assert.equal(question.subject, "Science I");
  assert.equal(question.question_text, "What is inertia?");
  assert.equal(question.coin_owner_division, "Karma");
  assert.equal(question.coin_owner_roll_number, "12");
  assert.equal("division" in question, false);
  assert.equal("roll_number" in question, false);

  const answer = buildAnswerInsert({
    session: { name: "Ravi", roll_number: "5", division: "Shraddha" },
    questionId: "33",
    answerText: " Because of mass.",
    isAdmin: false
  });
  assert.equal(answer.doubt_id, 33);
  assert.equal(answer.roll_number, "5");
  assert.equal(answer.coin_owner_roll_number, "5");
  assert.equal(answer.coin_owner_division, "Shraddha");
  assert.equal(answer.author_role, "student");
  assert.equal(buildAnswerInsert({ session, questionId: 1, answerText: "x", isAdmin: true }).author_role, "admin");

  const vote = buildPollVoteInsert({ session, pollId: "poll-1", optionId: "4" });
  assert.equal(vote.coin_owner_division, "Karma");
  assert.equal(vote.roll_number, "12");
  assert.equal(vote.option_id, 4);
});

function createInsertClient(sequence) {
  const attempts = [];
  let index = 0;
  return {
    attempts,
    from(table) {
      return {
        insert(payload) {
          const snapshot = { ...payload };
          return {
            select(columns) {
              attempts.push({ table, payload: snapshot, columns });
              const next = sequence[index++];
              if (next === undefined) return Promise.resolve({ data: [{ id: 99 }], error: null });
              return Promise.resolve(next);
            }
          };
        }
      };
    }
  };
}

test("insertWithOptionalCoinColumns strips only rejected optional columns on 42703/PGRST204 and retries", async () => {
  const client = createInsertClient([
    {
      data: null,
      error: { code: "42703", message: 'column "coin_owner_division" of relation "questions" does not exist' }
    },
    {
      data: null,
      error: { code: "PGRST204", message: "Could not find the 'coin_owner_roll_number' column of 'questions' in the schema cache" }
    }
  ]);

  const basePayload = buildQuestionInsert({
    session: { name: "Asha", roll_number: "12", division: "Karma" },
    subject: "Algebra",
    questionText: "Solve for x"
  });

  const result = await insertWithOptionalCoinColumns(client, "questions", basePayload, "id");
  assert.equal(result.error, null);
  assert.deepEqual(result.data, { id: 99 });
  assert.equal(client.attempts.length, 3);

  assert.equal(client.attempts[0].payload.coin_owner_division, "Karma");
  assert.equal("coin_owner_division" in client.attempts[1].payload, false);
  assert.equal("coin_owner_roll_number" in client.attempts[1].payload, true);

  assert.equal("coin_owner_division" in client.attempts[2].payload, false);
  assert.equal("coin_owner_roll_number" in client.attempts[2].payload, false);
  assert.equal(client.attempts[2].payload.standard, "12");
  assert.equal(client.attempts[2].payload.question_text, "Solve for x");
  assert.equal(client.attempts[2].payload.subject, "Algebra");
});

test("insertWithOptionalCoinColumns never retries non-column errors (e.g. RLS 42501 or duplicate 23505)", async () => {
  const client = createInsertClient([
    { data: null, error: { code: "42501", message: "new row violates row-level security policy" } }
  ]);
  const payload = buildQuestionInsert({
    session: { name: "Asha", roll_number: "12", division: "Karma" },
    subject: "Algebra",
    questionText: "Solve for x"
  });
  const result = await insertWithOptionalCoinColumns(client, "questions", payload);
  assert.equal(result.data, null);
  assert.equal(result.error.code, "42501");
  assert.equal(client.attempts.length, 1);
});

test("security scan: src never writes to coin_transactions, never uses timezone headers, and routes all six RPCs", () => {
  const files = listSourceFiles(SRC_DIR);
  assert.ok(files.length > 10, "scans the full src tree");

  for (const file of files) {
    const content = readFileSync(file, "utf8");
    assert.doesNotMatch(content, /\.from\(\s*["']coin_transactions["']\s*\)/, `no direct coin_transactions access in ${file}`);
    assert.doesNotMatch(content, /x-northstar-timezone/i, `no timezone header in ${file}`);
    assert.doesNotMatch(content, /getCoinTimeZone/, `no client timezone helper in ${file}`);
  }

  const coinsSource = readFileSync(path.join(SRC_DIR, "lib", "coins.js"), "utf8");
  for (const rpcName of Object.values(COIN_RPC_NAMES)) {
    assert.ok(coinsSource.includes(rpcName), `coins.js routes ${rpcName}`);
  }
  assert.match(coinsSource, /timeZone:\s*"Asia\/Kolkata"/);
});
