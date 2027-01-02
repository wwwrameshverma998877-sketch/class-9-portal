import { baseClient } from "../lib/supabase.js";
import {
  DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT,
  getFocusRingGeometry,
  normalizeWeeklyFocusTargetPercent
} from "../lib/focus.js";
import { escapeHtml, icon } from "../ui/dom.js";
import { getSession, isLoggedIn, isStudent, getActivityFocusScore } from "../ui/session.js";
import { renderWalletIndicators, onWalletChange } from "../ui/wallet.js";
import { fetchPortalNotices, renderPortalNoticeBanner } from "../ui/notifications.js";

let weeklyFocusTargetPercent = DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
let focusTargetRequestStarted = false;
let cleanupHomeListeners = null;
let focusCountUpToken = 0;

export function getWeeklyFocusPercent() {
  return weeklyFocusTargetPercent;
}

export function updateFocusRing() {
  const wrap = document.getElementById("weekly-focus-ring");
  if (!wrap) return;
  const geom = getFocusRingGeometry(weeklyFocusTargetPercent, 50);
  const dasharray = String(Number(geom.strokeDasharray.toFixed(4)));
  const dashoffset = String(Number(geom.strokeDashoffset.toFixed(4)));
  const reduceMotion = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const countUpToken = ++focusCountUpToken;
  const initialOffset = reduceMotion ? dashoffset : dasharray;

  wrap.innerHTML = `
    <div class="focus-ring-visual">
      <svg class="focus-ring-svg" viewBox="0 0 120 120" width="132" height="132" role="img" aria-label="${escapeHtml(geom.ariaLabel)}" data-focus-percent="${geom.percent}">
        <circle class="focus-ring-track" cx="60" cy="60" r="50" fill="none" stroke-width="10"></circle>
        <circle class="focus-ring-progress" cx="60" cy="60" r="50" fill="none" stroke-width="10" stroke-linecap="round" transform="rotate(-90 60 60)" stroke-dasharray="${dasharray}" stroke-dashoffset="${initialOffset}" data-target-offset="${dashoffset}"></circle>
      </svg>
      <div class="focus-ring-center"><strong class="focus-ring-percent" data-target-percent="${escapeHtml(geom.percent)}">${reduceMotion ? escapeHtml(geom.percent) : "0"}%</strong><span>weekly focus</span></div>
    </div>`;

  const progressEl = wrap.querySelector(".focus-ring-progress");
  const percentEl = wrap.querySelector(".focus-ring-percent");
  if (progressEl && !reduceMotion) {
    window.requestAnimationFrame(() => {
      progressEl.style.strokeDashoffset = dashoffset;
    });
  }
  if (percentEl && !reduceMotion) {
    const token = countUpToken;
    const target = Number(geom.percent) || 0;
    const duration = 900;
    const start = performance.now();
    const tick = (now) => {
      if (token !== focusCountUpToken || !percentEl.isConnected) return;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      percentEl.textContent = `${Math.round(target * eased)}%`;
      if (t < 1) requestAnimationFrame(tick);
      else percentEl.textContent = `${target}%`;
    };
    requestAnimationFrame(tick);
  }

  const activityEl = document.getElementById("weekly-focus-activity-note");
  if (activityEl) {
    const activityScore = getActivityFocusScore();
    activityEl.textContent = activityScore !== null
      ? `Your activity score is ${activityScore}/100 - keep it up!`
      : "Class weekly focus target from portal settings.";
  }
}

async function loadWeeklyFocusTarget() {
  if (focusTargetRequestStarted) return;
  focusTargetRequestStarted = true;
  try {
    const { data, error } = await baseClient
      .from("portal_settings")
      .select("key, value_numeric")
      .eq("key", "target_percent")
      .maybeSingle();
    if (error || !data) return;
    weeklyFocusTargetPercent = normalizeWeeklyFocusTargetPercent(data.value_numeric);
    updateFocusRing();
  } catch {
    // Keep default target when settings are unavailable.
  }
}
export function renderHomeView(container) {
  cleanupHomeListeners?.();
  cleanupHomeListeners = null;
  const session = getSession();
  const student = isStudent();
  const loggedIn = isLoggedIn();
  const greetingName = session ? session.name.split(/\s+/)[0] : "";

  container.innerHTML = `
    <section class="page-section home-page" aria-labelledby="home-title">
      <div class="home-hero">
        <div class="home-hero-main">
          <span class="hero-eyebrow">Northstar - Class 9 - Karma &amp; Shraddha</span>
          <h1 id="home-title" class="hero-title">
            ${loggedIn ? `Welcome back, ${escapeHtml(greetingName)}.` : "Learn, practice, and grow together."}
          </h1>
          <p class="hero-marathi" lang="mr">शिका, सराव करा, पुढे जा.</p>
          <p class="hero-desc">
            ${loggedIn
              ? `You're signed in to <strong>${escapeHtml(session.division)}</strong> (Roll ${escapeHtml(session.roll_number)}). Pick up a quiz, ask a doubt, or explore the Study Vault.`
              : "Class 9 notes, doubt-solving, live polls, chapter quizzes, and a coin-powered Study Vault - all in one calm, focused portal."}
          </p>
          <div class="hero-actions">
            ${loggedIn
              ? `<a class="btn btn-hero-primary" href="/quizzes" data-route-link>Start a Quiz ${icon("arrowRight", 17)}</a>
                 <a class="btn btn-hero-ghost" href="/notes" data-route-link>Browse Notes</a>`
              : `<button type="button" class="btn btn-hero-primary" data-open-login>Sign in to Northstar ${icon("arrowRight", 17)}</button>
                 <a class="btn btn-hero-ghost" href="/quizzes" data-route-link>Browse Quizzes</a>`}
          </div>
        </div>

        <div class="focus-card" aria-label="Weekly Focus">
          <div class="focus-card-header">
            <span class="focus-card-label">Weekly Focus</span>
            <span class="focus-card-chip">Goal</span>
          </div>
          <div id="weekly-focus-ring" class="weekly-focus-ring"></div>
          <p id="weekly-focus-activity-note" class="focus-card-foot">Class weekly focus target from portal settings.</p>
        </div>
      </div>

      <div id="portal-notices-banner" class="portal-notices-banner" hidden></div>

      ${student
        ? `<div class="wallet-card">
            <div class="wallet-info">
              <span class="wallet-coin-badge">${icon("coin", 28)}</span>
              <div>
                <span class="wallet-label">Northstar Coins</span>
                <div class="wallet-balance-line"><strong class="wallet-balance" data-coin-balance>${icon("coin", 18)}</strong><span class="wallet-unit">coins</span></div>
              </div>
            </div>
            <div class="wallet-actions">
              <button type="button" class="btn btn-primary" id="coin-checkin-button"></button>
              <p id="coin-checkin-status" class="wallet-status">Check in once a day to earn 10 Northstar Coins.</p>
            </div>
          </div>`
        : `<div class="info-banner">
            <span class="info-banner-icon">${icon("coin", 24)}</span>
            <div class="info-banner-body">
              <strong>Earn Northstar Coins as you study</strong>
              <p>${loggedIn
                ? "Administrator accounts manage content and verify answers. Student accounts earn and spend Northstar Coins."
                : "Sign in with your division, roll number, and access code to claim daily coins, earn quiz rewards, and unlock Study Vault PDFs."}</p>
            </div>
            ${!loggedIn ? `<button type="button" class="btn btn-primary" data-open-login>Sign in</button>` : ""}
          </div>`}

      <section class="home-explore" aria-labelledby="home-explore-title">
        <div class="section-heading-row">
          <h2 id="home-explore-title" class="section-title">Explore the portal</h2>
          <span class="section-subtitle">Everything for Class 9, in one place</span>
        </div>
        <div class="feature-grid">
          <a class="feature-card" href="/quizzes" data-route-link>
            <span class="feature-icon">${icon("quiz", 24)}</span>
            <h3>Chapter Quizzes</h3>
            <p>Practice published MCQs with instant answers and explanations.</p>
            <span class="feature-link">Open Quizzes ${icon("arrowRight", 16)}</span>
          </a>
          <a class="feature-card" href="/qa" data-route-link>
            <span class="feature-icon">${icon("qa", 24)}</span>
            <h3>Questions &amp; Answers</h3>
            <p>Post doubts by subject and read verified answers from your teachers.</p>
            <span class="feature-link">Open Q&amp;A ${icon("arrowRight", 16)}</span>
          </a>
          <a class="feature-card" href="/polls" data-route-link>
            <span class="feature-icon">${icon("poll", 24)}</span>
            <h3>Class Polls</h3>
            <p>Vote on class questions and see live results update in real time.</p>
            <span class="feature-link">Open Polls ${icon("arrowRight", 16)}</span>
          </a>
          <a class="feature-card" href="/notes" data-route-link>
            <span class="feature-icon">${icon("notes", 24)}</span>
            <h3>Study Notes</h3>
            <p>Find lesson PDFs across subjects - including Marathi and Hindi titles.</p>
            <span class="feature-link">Open Notes ${icon("arrowRight", 16)}</span>
          </a>
          <a class="feature-card" href="/vault" data-route-link>
            <span class="feature-icon">${icon("vault", 24)}</span>
            <h3>Study Vault</h3>
            <p>Unlock premium study packs with coins and read them in a protected viewer.</p>
            <span class="feature-link">Open Vault ${icon("arrowRight", 16)}</span>
          </a>
          <div class="feature-card feature-card-static">
            <span class="feature-icon">${icon("trophy", 24)}</span>
            <h3>Rewarded Consistently</h3>
            <p>Daily check-ins, helpful answers, and quizzes all earn coins toward Vault unlocks.</p>
            <span class="feature-link">Server-verified rewards</span>
          </div>
        </div>
      </section>
    </section>`;

  updateFocusRing();
  renderWalletIndicators();
  void loadWeeklyFocusTarget();
  void fetchPortalNotices().then(() => renderPortalNoticeBanner());
  renderPortalNoticeBanner();

  const unsubscribeWallet = onWalletChange(() => {
    if (!container.isConnected) {
      cleanupHomeListeners?.();
      return;
    }
    renderWalletIndicators();
  });

  const onFocusEvent = () => {
    if (!container.isConnected) {
      cleanupHomeListeners?.();
      return;
    }
    updateFocusRing();
  };
  window.addEventListener("northstar:focus-changed", onFocusEvent);
  cleanupHomeListeners = () => {
    unsubscribeWallet();
    window.removeEventListener("northstar:focus-changed", onFocusEvent);
    cleanupHomeListeners = null;
  };
}