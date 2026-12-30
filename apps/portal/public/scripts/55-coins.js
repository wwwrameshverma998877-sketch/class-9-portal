let coinWallet = null;
let coinWalletStudentId = "";
let coinWalletLoading = false;
let coinWalletLoadError = false;
let coinWalletRequestId = 0;
let coinClient = null;
let coinClientIdentity = "";
let coinToastTimer = null;

const COIN_REWARD_RULES = {
  daily_checkin: { amount: 10, dailyCap: 1 },
  quiz_completion: { amount: 15 },
  quiz_mastery: { amount: 10 },
  answer: { amount: 8, dailyCap: 3 },
  question: { amount: 5, dailyCap: 2 },
  poll_vote: { amount: 3 },
  note_open: { amount: 2, dailyCap: 5 }
};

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
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function getCoinTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch (error) {
    return "Asia/Kolkata";
  }
}

function getCoinClient() {
  const identity = getCoinIdentity();
  if (!identity || !isLoggedIn || isAdmin) return null;
  const timeZone = getCoinTimeZone();
  const key = `${identity.division}\u0000${identity.rollNumber}\u0000${identity.deviceToken}\u0000${timeZone}`;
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
        "x-northstar-device-token": identity.deviceToken,
        "x-northstar-timezone": timeZone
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

async function awardCoins(studentId, amount, reason, refId, dailyCap) {
  const identity = getCoinIdentity();
  const client = getCoinClient();
  const rule = COIN_REWARD_RULES[reason];
  const today = getCoinLocalDate();
  const expectedStudentId = getCoinStudentId();
  if (!identity || !client || !expectedStudentId || studentId !== expectedStudentId) {
    throw new Error("Please sign in as a student before earning coins.");
  }
  if (!rule || Number(amount) !== rule.amount || !String(refId || "").trim()) {
    throw new Error("This coin reward is invalid.");
  }
  const effectiveDailyCap = dailyCap ?? rule.dailyCap;
  if (rule.dailyCap && effectiveDailyCap !== rule.dailyCap) {
    throw new Error("This coin reward has an invalid daily limit.");
  }

  let priorRewardsQuery = client
    .from("coin_transactions")
    .select("id, ref_id")
    .eq("division", identity.division)
    .eq("roll_number", identity.rollNumber)
    .eq("reason", reason);
  if (effectiveDailyCap) {
    priorRewardsQuery = priorRewardsQuery.eq("activity_date", today);
  } else {
    priorRewardsQuery = priorRewardsQuery.eq("ref_id", String(refId)).limit(1);
  }
  const { data: priorRewards, error: lookupError } = await priorRewardsQuery;
  if (lookupError) throw lookupError;
  const previousRewards = priorRewards || [];
  if (previousRewards.some((reward) => String(reward.ref_id) === String(refId))) {
    return { awarded: false, reason: "already-awarded" };
  }
  if (effectiveDailyCap && previousRewards.length >= effectiveDailyCap) {
    return { awarded: false, reason: "daily-cap-reached" };
  }

  const { data: transaction, error: insertError } = await client
    .from("coin_transactions")
    .insert({
      division: identity.division,
      roll_number: identity.rollNumber,
      amount,
      reason,
      ref_id: String(refId),
      activity_date: today
    })
    .select("id, amount")
    .single();
  if (insertError) {
    if (insertError.code === "23505" || insertError.code === "23514") {
      return { awarded: false, reason: "already-awarded-or-capped" };
    }
    throw insertError;
  }

  if (getCoinStudentId() !== studentId) {
    return { awarded: true, amount: Number(transaction.amount) };
  }
  try {
    await refreshCoinWallet();
  } catch (error) {
    console.error("Coin reward was saved, but its balance could not be refreshed.", error);
  }
  showCoinToast(reason === "daily_checkin"
    ? `+${Number(transaction.amount)} 🪙 Daily Check-In!`
    : `+${Number(transaction.amount)} 🪙 Coins earned!`);
  return { awarded: true, amount: Number(transaction.amount) };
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

  const today = getCoinLocalDate();
  if (coinWallet?.last_checkin_date === today) {
    updateCoinWalletUI();
    return;
  }
  const button = document.getElementById("coin-checkin-button");
  if (button) button.disabled = true;
  let reward;
  try {
    reward = await awardCoins(getCoinStudentId(), 10, "daily_checkin", today, 1);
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
