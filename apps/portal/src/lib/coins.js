// Northstar coin rewards are granted exclusively through these Postgres RPC functions.
// Clients never write directly to the coin ledger table.

export const COIN_RPC_NAMES = Object.freeze({
  daily_checkin: "claim_daily_checkin",
  quiz: "claim_quiz_reward",
  answer: "claim_answer_reward",
  question: "claim_question_reward",
  poll_vote: "claim_poll_vote_reward",
  note_open: "claim_note_open_reward"
});

export const COIN_REWARD_RPCS = COIN_RPC_NAMES;

const DEFAULT_REWARD_AMOUNTS = Object.freeze({
  daily_checkin: 10,
  question: 5,
  answer: 8,
  poll_vote: 3,
  note_open: 2
});

const OPTIONAL_INSERT_COLUMNS = Object.freeze([
  "coin_owner_division",
  "coin_owner_roll_number",
  "roll_number",
  "author_role"
]);

export function getCoinRpcCall(reason, refId, answers) {
  const rpcName = COIN_RPC_NAMES[reason];
  if (!rpcName) return null;

  if (reason === "daily_checkin") {
    return { name: rpcName, params: {} };
  }

  const reference = String(refId ?? "").trim();
  if (!reference) return null;

  if (reason === "quiz") {
    if (!Array.isArray(answers) || !answers.length) return null;
    const normalizedAnswers = answers.map((value) =>
      typeof value === "string" && value.trim() !== "" ? Number(value) : value
    );
    const valid = normalizedAnswers.every(
      (value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 3
    );
    if (!valid) return null;
    return {
      name: rpcName,
      params: { p_quiz_id: reference, p_answers: normalizedAnswers }
    };
  }

  const paramByReason = {
    answer: "p_answer_id",
    question: "p_question_id",
    poll_vote: "p_poll_id",
    note_open: "p_note_id"
  };
  return { name: rpcName, params: { [paramByReason[reason]]: reference } };
}

export function isRpcMissingError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || error.details || "");
  return (
    code === "PGRST202"
    || code === "42883"
    || Number(error.status) === 404
    || /could not find the function|does not exist.*schema cache/i.test(message)
  );
}

export function getIndiaDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export const getCoinLocalDate = getIndiaDateString;

export function isMissingColumnError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || error.details || "");
  return (
    code === "42703"
    || code === "PGRST204"
    || /column .* does not exist|could not find the .* column/i.test(message)
  );
}

function extractMissingColumnName(error) {
  const message = String(error?.message || "");
  let match = message.match(/Could not find the '([^']+)' column/i);
  if (match) return match[1];
  match = message.match(/column ["']?([a-zA-Z_][a-zA-Z0-9_.]*)["']? (?:of relation [^ ]+ )?does not exist/i);
  if (match) return match[1].split(".").pop().replace(/"/g, "");
  return null;
}

/**
 * Inserts a row including coin_owner_* attribution columns when the database schema
 * provides them. If a pending migration has not been applied yet and PostgREST rejects
 * an optional coin/owner column, retries without only those optional columns while
 * preserving every required field.
 */
export async function insertWithOptionalCoinColumns(client, table, payload, selectColumns = "*") {
  const currentPayload = { ...payload };
  let lastError = null;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data, error } = await client
      .from(table)
      .insert(currentPayload)
      .select(selectColumns);

    if (!error) {
      const row = Array.isArray(data) ? data[0] || null : data || null;
      return { data: row, error: null };
    }

    lastError = error;
    const code = String(error.code || "");
    const message = String(error.message || "");
    const isColumnError =
      code === "42703" ||
      code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(message);

    if (!isColumnError) break;

    const missingColumn = extractMissingColumnName(error);
    let candidates = [];
    if (missingColumn && OPTIONAL_INSERT_COLUMNS.includes(missingColumn) && missingColumn in currentPayload) {
      candidates = [missingColumn];
    } else {
      candidates = OPTIONAL_INSERT_COLUMNS.filter((column) => column in currentPayload);
    }

    if (!candidates.length) break;
    for (const column of candidates) delete currentPayload[column];
  }

  return { data: null, error: lastError };
}

/**
 * Claims a coin reward through its dedicated RPC only.
 * Returns { awarded, amount, reason, unavailable?, result? } and never throws for
 * ordinary claim rejections (caps, duplicate claims, or not-yet-deployed RPCs).
 */
export async function awardCoins(client, reason, refId = "", extra = {}) {
  const options = Array.isArray(extra) ? { answers: extra } : extra || {};
  const call = getCoinRpcCall(reason, refId, options.answers);
  if (!call) {
    return { awarded: false, reason: "invalid-reward" };
  }
  if (!client || typeof client.rpc !== "function") {
    return { awarded: false, reason: "no-client" };
  }

  let response;
  try {
    response = await client.rpc(call.name, call.params);
  } catch (error) {
    if (isRpcMissingError(error)) {
      return { awarded: false, unavailable: true, reason: "rpc-unavailable", error };
    }
    return { awarded: false, reason: error?.message || "network-error", error };
  }

  const { data, error } = response || {};
  if (error) {
    if (error.code === "23505" || error.code === "23514") {
      return { awarded: false, reason: "already-awarded-or-capped" };
    }
    if (isRpcMissingError(error)) {
      return { awarded: false, unavailable: true, reason: "rpc-unavailable", error };
    }
    return { awarded: false, reason: error.message || "claim-failed", error };
  }

  const result = data && typeof data === "object" ? data : {};
  let awarded;
  let amount;

  if (reason === "quiz") {
    awarded = Boolean(result.completion_awarded || result.mastery_awarded);
    amount = (result.completion_awarded ? 15 : 0) + (result.mastery_awarded ? 10 : 0);
  } else {
    awarded = Boolean(result.awarded);
    amount = result.amount !== undefined && result.amount !== null
      ? Number(result.amount)
      : DEFAULT_REWARD_AMOUNTS[reason] || 0;
  }

  if (awarded && typeof options.onRefresh === "function") {
    try {
      await options.onRefresh(result);
    } catch {
      // Balance refresh is best-effort; the reward itself was already recorded.
    }
  }

  return {
    awarded,
    amount,
    result,
    reason: awarded ? "awarded" : String(result.status || "already-awarded")
  };
}
