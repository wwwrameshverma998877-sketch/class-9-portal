let coinWallet = null;
let coinWalletStudentId = "";
let coinWalletLoading = false;
let coinWalletLoadError = false;
let coinWalletRequestId = 0;
let coinClient = null;
let coinClientIdentity = "";
let coinToastTimer = null;

function getCoinStudentId(session = activeSession) {
  if (!session || String(session.role || "").toLowerCase() !== "student") return "";
  const division = String(session.division || "").trim();
  const rollNumber = String(session.roll_number || session.rollNo || "").trim();
  if (!division || !rollNumber || rollNumber === "-") return "";
  return `${division}:${rollNumber}`;
}

function getCoinIdentity(session = activeSession) {
  const division = String(session?.division || "").trim();
  const rollNumber = String(session?.roll_number || session?.rollNo || "").trim();
  const deviceToken = String(session?.deviceToken || session?.device_token || "").trim();
  if (!division || !rollNumber || !deviceToken) return null;
  return { division, rollNumber, deviceToken };
}

function getCoinLocalDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getCoinClient() {
  const identity = getCoinIdentity();
  if (!identity || !isLoggedIn || isAdmin) return null;
  const key = `${identity.division}\u0000${identity.rollNumber}\u0000${identity.deviceToken}`;
  if (coinClient && coinClientIdentity === key) return coinClient;

  coinClient = supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
      storageKey: `northstar.coin.${encodeURIComponent(key)}`
    },
    global: {
      headers: {
        "x-northstar-division": identity.division,
        "x-northstar-roll-number": identity.rollNumber,
        "x-northstar-device-token": identity.deviceToken
      }
    }
  });
  coinClientIdentity = key;
  return coinClient;
}

function showCoinToast(message, isError = false) {
  const toast = document.getElementById("coin-toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.toggle("is-error", isError);
  toast.hidden = false;
  if (coinToastTimer) clearTimeout(coinToastTimer);
  coinToastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

function updateCoinWalletUI() {
  const isStudent = Boolean(isLoggedIn && activeSession && !isAdmin && getCoinStudentId());
  const headerWallet = document.getElementById("header-coin-wallet");
  const homeWallet = document.getElementById("home-coin-wallet");
  const checkinButton = document.getElementById("coin-checkin-button");
  const status = document.getElementById("coin-checkin-status");
  if (headerWallet) headerWallet.hidden = !isStudent;
  if (homeWallet) homeWallet.hidden = !isStudent;
  if (!isStudent) return;

  const balanceText = coinWalletLoading
    ? "…"
    : coinWalletLoadError || !coinWallet
      ? "—"
      : String(coinWallet.balance);
  ["header-coin-balance", "home-coin-balance"].forEach((id) => {
    const balance = document.getElementById(id);
    if (balance) balance.textContent = balanceText;
  });

  if (coinWalletLoading) {
    if (checkinButton) {
      checkinButton.disabled = true;
      checkinButton.textContent = "Loading coins…";
    }
    if (status) status.textContent = "Loading your coin balance.";
    return;
  }
  if (coinWalletLoadError) {
    if (checkinButton) {
      checkinButton.disabled = false;
      checkinButton.textContent = "Retry coin balance";
    }
    if (status) status.textContent = "Your coin balance could not be loaded.";
    return;
  }

  const checkedInToday = coinWallet?.last_checkin_date === getCoinLocalDate();
  if (checkinButton) {
    checkinButton.disabled = checkedInToday;
    checkinButton.textContent = checkedInToday ? "Checked in today ✓" : "Daily Check-In (+10 🪙)";
  }
  if (status) {
    status.textContent = checkedInToday
      ? "You’re checked in for today. Come back tomorrow for 10 coins."
      : "Check in once each day to earn 10 coins.";
  }
}

async function refreshCoinWallet() {
  const identity = getCoinIdentity();
  const client = getCoinClient();
  if (!identity || !client) {
    coinWallet = null;
    coinWalletStudentId = "";
    coinWalletLoading = false;
    coinWalletLoadError = false;
    updateCoinWalletUI();
    return null;
  }

  const studentId = getCoinStudentId();
  if (coinWalletStudentId !== studentId) coinWallet = null;
  coinWalletStudentId = studentId;
  const requestId = ++coinWalletRequestId;
  coinWalletLoading = true;
  coinWalletLoadError = false;
  updateCoinWalletUI();
  try {
    const { data, error } = await client
      .from("coin_wallets")
      .select("balance, last_checkin_date")
      .eq("division", identity.division)
      .eq("roll_number", identity.rollNumber)
      .maybeSingle();
    if (error) throw error;
    if (requestId !== coinWalletRequestId || getCoinStudentId() !== studentId) return null;
    coinWallet = data
      ? { balance: Number(data.balance || 0), last_checkin_date: data.last_checkin_date || null }
      : { balance: 0, last_checkin_date: null };
    coinWalletLoadError = false;
    return coinWallet;
  } catch (error) {
    console.error("Unable to load coin balance.", error);
    if (requestId !== coinWalletRequestId || getCoinStudentId() !== studentId) return null;
    coinWalletLoadError = true;
    throw error;
  } finally {
    if (requestId === coinWalletRequestId) {
      coinWalletLoading = false;
      updateCoinWalletUI();
    }
  }
}

async function awardCoins(studentId, reason, refId, answers) {
  const identity = getCoinIdentity();
  const client = getCoinClient();
  const expectedStudentId = getCoinStudentId();
  if (!identity || !client || !expectedStudentId || studentId !== expectedStudentId) {
    throw new Error("Please sign in as a student before earning coins.");
  }
  const reference = String(refId ?? "").trim();
  const rpcClaims = {
    daily_checkin: ["claim_daily_checkin", {}],
    quiz: ["claim_quiz_reward", { p_quiz_id: reference, p_answers: answers }],
    answer: ["claim_answer_reward", { p_answer_id: reference }],
    question: ["claim_question_reward", { p_question_id: reference }],
    poll_vote: ["claim_poll_vote_reward", { p_poll_id: reference }],
    note_open: ["claim_note_open_reward", { p_note_id: reference }]
  };
  const claim = rpcClaims[reason];
  if (!claim || (reason !== "daily_checkin" && !reference)
      || (reason === "quiz" && !Array.isArray(answers))) {
    throw new Error("This coin reward is invalid.");
  }
  const { data, error } = await client.rpc(claim[0], claim[1]);
  if (error) {
    if (error.code === "23505" || error.code === "23514") {
      return { awarded: false, reason: "already-awarded-or-capped" };
    }
    throw error;
  }
  const result = data && typeof data === "object" ? data : {};
  const awarded = reason === "quiz"
    ? Boolean(result.completion_awarded || result.mastery_awarded)
    : Boolean(result.awarded);
  if (!awarded) return { awarded: false, reason: result.status || "already-awarded" };
  const amount = reason === "quiz"
    ? (result.completion_awarded ? 15 : 0) + (result.mastery_awarded ? 10 : 0)
    : Number(result.amount || (reason === "daily_checkin" ? 10 : 0));

  if (getCoinStudentId() !== studentId) {
    return { awarded: true, amount };
  }
  try {
    await refreshCoinWallet();
  } catch (error) {
    console.error("Coin reward was saved, but its balance could not be refreshed.", error);
  }
  showCoinToast(reason === "daily_checkin"
    ? `+${amount} 🪙 Daily Check-In!`
    : `+${amount} 🪙 Coins earned!`);
  return { awarded: true, amount, result };
}

function handleCoinAwardError(error) {
  console.error("Unable to save Northstar coin reward.", error);
  showCoinToast("Activity saved, but its coin reward could not be saved.", true);
}

async function submitDailyCheckin() {
  if (coinWalletLoadError) {
    try {
      await refreshCoinWallet();
    } catch (error) {
      showCoinToast("Coin balance could not be loaded. Please try again.", true);
    }
    return;
  }

  if (coinWallet?.last_checkin_date === getCoinLocalDate()) {
    updateCoinWalletUI();
    return;
  }
  const button = document.getElementById("coin-checkin-button");
  if (button) button.disabled = true;
  let reward;
  try {
    reward = await awardCoins(getCoinStudentId(), "daily_checkin");
  } catch (error) {
    handleCoinAwardError(error);
    updateCoinWalletUI();
    return;
  }
  if (!reward.awarded) {
    try {
      await refreshCoinWallet();
    } catch (error) {
      showCoinToast("Coin balance could not be loaded. Please try again.", true);
    }
  }
  updateCoinWalletUI();
}

const coinCheckinButton = document.getElementById("coin-checkin-button");
if (coinCheckinButton) coinCheckinButton.addEventListener("click", () => void submitDailyCheckin());
