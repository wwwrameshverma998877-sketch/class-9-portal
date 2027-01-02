import { getIndiaDateString, awardCoins } from "../lib/coins.js";
import { icon, showToast } from "./dom.js";
import { getClient, getSession, isStudent, onSessionChange } from "./session.js";

const walletState = {
  balance: null,
  last_checkin_date: null,
  loading: false,
  error: false,
  studentKey: ""
};

const walletListeners = new Set();

export function getWalletState() {
  return { ...walletState };
}

export function onWalletChange(listener) {
  walletListeners.add(listener);
  return () => walletListeners.delete(listener);
}

function emitWalletChange() {
  renderWalletIndicators();
  for (const listener of walletListeners) {
    try {
      listener(getWalletState());
    } catch (error) {
      console.error("Wallet listener failed:", error);
    }
  }
}

export function isCheckedInToday() {
  return Boolean(walletState.last_checkin_date && walletState.last_checkin_date === getIndiaDateString());
}

export function renderWalletIndicators() {
  const showStudentWallet = isStudent();
  document.querySelectorAll("[data-student-wallet]").forEach((el) => {
    el.hidden = !showStudentWallet;
  });

  const balanceText = walletState.loading
    ? "…" : walletState.error || walletState.balance === null
      ? "--"
      : String(walletState.balance);

  document.querySelectorAll("[data-coin-balance]").forEach((el) => {
    el.textContent = balanceText;
  });

  const checkinBtn = document.getElementById("coin-checkin-button");
  const statusEl = document.getElementById("coin-checkin-status");
  if (!showStudentWallet) return;

  if (checkinBtn) {
    if (walletState.loading) {
      checkinBtn.disabled = true;
      checkinBtn.innerHTML = `${icon("coin", 18)}<span>Checking coins...</span>`;
    } else if (isCheckedInToday()) {
      checkinBtn.disabled = true;
      checkinBtn.innerHTML = `${icon("check", 18)}<span>Checked in today</span>`;
    } else {
      checkinBtn.disabled = false;
      checkinBtn.innerHTML = `${icon("coin", 18)}<span>Daily Check-In (+10 coins)</span>`;
    }
  }

  if (statusEl) {
    if (walletState.loading) {
      statusEl.textContent = "Loading your coin wallet...";
    } else if (walletState.error) {
      statusEl.textContent = "Coin balance couldn't be loaded. Tap check-in or refresh to retry.";
    } else if (isCheckedInToday()) {
      statusEl.textContent = "You're checked in for today. Come back tomorrow for 10 more coins.";
    } else {
      statusEl.textContent = "Check in once a day to earn 10 Northstar Coins.";
    }
  }
}

export async function refreshWallet() {
  if (!isStudent()) {
    walletState.balance = null;
    walletState.last_checkin_date = null;
    walletState.loading = false;
    walletState.error = false;
    walletState.studentKey = "";
    emitWalletChange();
    return null;
  }

  const session = getSession();
  const key = `${session.division}:${session.roll_number}`;
  if (walletState.studentKey !== key) {
    walletState.balance = null;
    walletState.last_checkin_date = null;
    walletState.studentKey = key;
  }
  walletState.loading = true;
  walletState.error = false;
  emitWalletChange();

  const client = getClient();
  const { data, error } = await client
    .from("coin_wallets")
    .select("balance, last_checkin_date")
    .eq("division", session.division)
    .eq("roll_number", String(session.roll_number))
    .maybeSingle();

  if (walletState.studentKey !== key) return null;
  walletState.loading = false;
  if (error) {
    walletState.error = true;
    emitWalletChange();
    return null;
  }
  walletState.balance = data ? Number(data.balance || 0) : 0;
  walletState.last_checkin_date = data?.last_checkin_date || null;
  walletState.error = false;
  emitWalletChange();
  return getWalletState();
}

let checkinInFlight = false;

export async function submitDailyCheckin() {
  if (!isStudent() || checkinInFlight) return;
  if (isCheckedInToday()) {
    renderWalletIndicators();
    return;
  }
  if (walletState.error) {
    await refreshWallet();
    return;
  }

  checkinInFlight = true;
  renderWalletIndicators();
  const btn = document.getElementById("coin-checkin-button");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${icon("coin", 18)}<span>Checking in...</span>`;
  }

  const client = getClient();
  const reward = await awardCoins(client, "daily_checkin", "", {
    onRefresh: () => refreshWallet()
  });

  await refreshWallet().catch(() => null);

  if (reward.awarded) {
    showToast(`+${reward.amount || 10} coins! Daily check-in complete.`, "success");
  } else if (reward.unavailable) {
    showToast("Daily check-in rewards are being activated on the server. Please try again later.", "info");
  } else if (reward.reason === "already_claimed" || reward.reason === "already-awarded-or-capped" || reward.reason === "already-awarded") {
    showToast("Today's check-in reward has already been claimed.", "info");
  } else {
    showToast("Daily check-in couldn't be completed right now. Please try again.", "error");
  }

  checkinInFlight = false;
  renderWalletIndicators();
}

export function initWallet() {
  document.addEventListener("click", (event) => {
    if (event.target.closest("#coin-checkin-button")) {
      void submitDailyCheckin();
    }
  });
  onSessionChange(() => {
    void refreshWallet();
  });
  renderWalletIndicators();
}
