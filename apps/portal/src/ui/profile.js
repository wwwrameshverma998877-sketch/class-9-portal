import { APP_VERSION, DIVISIONS, SUBJECTS } from "../lib/constants.js";
import { baseClient } from "../lib/supabase.js";
import { escapeHtml, icon, openModal, closeModal, setStatus, showToast, formatRelativeTime, getInitials, confirmDialog } from "./dom.js";
import {
  getClient,
  getRollNumber,
  getSession,
  isAdmin,
  isLoggedIn,
  logoutSession
} from "./session.js";
import { fetchPortalNotices, getActivePortalNotices } from "./notifications.js";
import { getViewedNotes } from "./activity.js";

let onThemeChangeHandler = null;
let onLogoutHandler = null;
let activeTab = "appearance";

export function openProfileModal(initialTab = "appearance") {
  activeTab = initialTab;
  const modal = document.getElementById("profile-modal");
  if (!modal) return;
  renderProfileShell();
  openModal(modal);
  void loadTabContent(activeTab);
}

export function closeProfileModal() {
  const modal = document.getElementById("profile-modal");
  if (modal && !modal.hidden) closeModal(modal);
}

function getTabs() {
  const tabs = [
    { key: "appearance", label: "Appearance", iconName: "sparkles" },
    { key: "activity", label: "My Activity", iconName: "poll" },
    { key: "about", label: "About Northstar", iconName: "shield" },
    { key: "help", label: "Help & Support", iconName: "qa" }
  ];
  if (isAdmin()) tabs.push({ key: "admin", label: "Admin Tools", iconName: "settings" });
  return tabs;
}

function renderProfileShell() {
  const session = getSession();
  const tabs = getTabs();
  if (!tabs.some((tab) => tab.key === activeTab)) activeTab = "appearance";

  const titleEl = document.getElementById("profile-modal-heading");
  if (titleEl) titleEl.textContent = session ? "Profile & Settings" : "Settings";

  const userSummary = document.getElementById("profile-user-summary");
  if (userSummary) {
    if (session) {
      userSummary.innerHTML = `
        <div class="profile-avatar" aria-hidden="true">${escapeHtml(getInitials(session.name))}</div>
        <div class="profile-user-text">
          <strong class="profile-user-name">${escapeHtml(session.name)}</strong>
          <span class="profile-user-meta">${isAdmin() ? "Administrator" : "Student"} · ${escapeHtml(session.division)} · Roll ${escapeHtml(getRollNumber())}</span>
        </div>`;
    } else {
      userSummary.innerHTML = `
        <div class="profile-avatar" aria-hidden="true">${icon("user", 22)}</div>
        <div class="profile-user-text">
          <strong class="profile-user-name">Guest visitor</strong>
          <span class="profile-user-meta">Sign in to track your progress and earn coins</span>
        </div>`;
    }
  }

  const nav = document.getElementById("profile-tab-nav");
  if (nav) {
    nav.innerHTML = tabs
      .map((tab) => `<button type="button" class="profile-tab${tab.key === activeTab ? " is-active" : ""}" data-profile-tab="${tab.key}" aria-selected="${String(tab.key === activeTab)}" role="tab">${icon(tab.iconName, 17)}<span>${escapeHtml(tab.label)}</span></button>`)
      .join("");
  }

  const body = document.getElementById("profile-modal-body");
  if (!body) return;

  if (activeTab === "appearance") {
    const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    body.innerHTML = `
      <section class="settings-section" role="tabpanel" aria-label="Appearance">
        <h3 class="settings-section-title">Appearance</h3>
        <p class="settings-section-desc">Choose a theme that's comfortable for reading and solving questions.</p>
        <div class="theme-choice-grid">
          <label class="theme-choice${current === "dark" ? " is-selected" : ""}">
            <input type="radio" name="appearance-theme" value="dark" ${current === "dark" ? "checked" : ""} />
            <span class="theme-swatch theme-swatch-dark" aria-hidden="true"><i></i><b></b><em></em></span>
            <span class="theme-choice-copy"><strong>Dark theme</strong><small>Deep slate with bright mint accents</small></span>
          </label>
          <label class="theme-choice${current === "light" ? " is-selected" : ""}">
            <input type="radio" name="appearance-theme" value="light" ${current === "light" ? "checked" : ""} />
            <span class="theme-swatch theme-swatch-light" aria-hidden="true"><i></i><b></b><em></em></span>
            <span class="theme-choice-copy"><strong>Light theme</strong><small>Crisp daylight surface with deep teal buttons</small></span>
          </label>
        </div>
        <p class="settings-footnote">Your theme preference is saved on this device.</p>
      </section>`;
  } else if (activeTab === "activity") {
    body.innerHTML = `
      <section class="settings-section" role="tabpanel" aria-label="My Activity">
        <h3 class="settings-section-title">My Activity</h3>
        <p class="settings-section-desc">Your classroom contributions and study activity.</p>
        <div id="profile-activity-content" class="profile-activity-content">
          <p class="panel-status" data-tone="neutral">Loading your activity...</p>
        </div>
      </section>`;
  } else if (activeTab === "about") {
    body.innerHTML = `
      <section class="settings-section" role="tabpanel" aria-label="About Northstar">
        <div class="about-brand-row">
          <span class="about-badge">Northstar</span>
          <span class="muted-text">Version ${escapeHtml(APP_VERSION)}</span>
        </div>
        <h3 class="settings-section-title">About Northstar</h3>
        <p class="settings-section-desc">A focused study portal built for Class 9 students of Divisions Karma and Shraddha — notes, doubts, polls, quizzes, and a coin-powered Study Vault in one calm place.</p>
        <div class="reward-table-wrap">
          <h4 class="settings-subheading">Northstar Coins reward guide</h4>
          <table class="reward-table">
            <thead><tr><th>Activity</th><th>Reward</th></tr></thead>
            <tbody>
              <tr><td>Daily check-in</td><td>+10 coins</td></tr>
              <tr><td>Complete a quiz</td><td>+15 coins</td></tr>
              <tr><td>Quiz mastery (80% or higher score)</td><td>+10 bonus coins</td></tr>
              <tr><td>Ask a question</td><td>+5 coins</td></tr>
              <tr><td>Post an answer</td><td>+8 coins</td></tr>
              <tr><td>Vote in a poll</td><td>+3 coins</td></tr>
              <tr><td>Open a study note</td><td>+2 coins</td></tr>
            </tbody>
          </table>
          <p class="settings-footnote">All coin rewards are verified and issued by secure server functions with daily caps. Coins can be used to unlock materials in the Study Vault.</p>
        </div>
        <div class="about-links">
          <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>
          <a href="/terms.html" target="_blank" rel="noopener">Terms of Use</a>
        </div>
      </section>`;
  } else if (activeTab === "help") {
    body.innerHTML = `
      <section class="settings-section" role="tabpanel" aria-label="Help and Support">
        <h3 class="settings-section-title">Help &amp; Support</h3>
        <p class="settings-section-desc">Quick answers for common questions about the portal.</p>
        <div class="faq-list">
          <details class="faq-item" open>
            <summary>How do I sign in?</summary>
            <p>Choose your division (Karma or Shraddha), enter your Roll Number and the Access Code given by your teacher or admin, then tap Sign In.</p>
          </details>
          <details class="faq-item">
            <summary>Why can't I sign in on a third device?</summary>
            <p>Each account can be active on up to two devices at once. Sign out on one of your other devices, or ask an admin to release an old session.</p>
          </details>
          <details class="faq-item">
            <summary>How do I unlock Study Vault materials?</summary>
            <p>Earn Northstar Coins through daily check-ins, quizzes, Q&amp;A, polls, and reading notes. Open the Vault page and tap Unlock on any material.</p>
          </details>
          <details class="faq-item">
            <summary>I found a wrong answer or missing note. What should I do?</summary>
            <p>Post a question in Q&amp;A mentioning the subject and chapter, or tell your class teacher or portal administrator.</p>
          </details>
        </div>
        <div class="help-actions">
          ${isLoggedIn()
            ? `<button type="button" class="btn btn-danger-outline" id="profile-signout-btn">${icon("logout", 18)}<span>Sign out of this device</span></button>`
            : `<button type="button" class="btn btn-primary" id="profile-goto-login-btn">Sign in to Northstar</button>`}
        </div>
      </section>`;
  } else if (activeTab === "admin") {
    body.innerHTML = `
      <section class="settings-section" role="tabpanel" aria-label="Admin Tools">
        <h3 class="settings-section-title">Portal Notice Manager</h3>
        <p class="settings-section-desc">Publish announcements to every student's Home feed.</p>
        <form id="admin-notice-form" class="stack-form">
          <div class="field-group">
            <label for="admin-notice-text">Notice message</label>
            <textarea id="admin-notice-text" rows="3" maxlength="400" placeholder="Type an announcement for Class 9..." required></textarea>
          </div>
          <div class="field-group">
            <label for="admin-notice-target">Target date &amp; time (optional)</label>
            <input type="datetime-local" id="admin-notice-target" />
          </div>
          <p id="admin-notice-status" class="form-status" data-tone="neutral" hidden></p>
          <button type="submit" class="btn btn-primary" id="admin-notice-submit">${icon("megaphone", 17)}<span>Publish Notice</span></button>
        </form>
        <div id="admin-notice-list" class="admin-notice-list"></div>

        <hr class="section-divider" />

        <h3 class="settings-section-title">Create Access Code</h3>
        <p class="settings-section-desc">Assign a new student or admin login.</p>
        <form id="admin-code-form" class="stack-form">
          <div class="form-grid-2">
            <div class="field-group">
              <label for="admin-code-name">Full name</label>
              <input type="text" id="admin-code-name" required maxlength="80" placeholder="Student name" />
            </div>
            <div class="field-group">
              <label for="admin-code-role">Role</label>
              <select id="admin-code-role"><option value="student">Student</option><option value="admin">Admin</option></select>
            </div>
            <div class="field-group">
              <label for="admin-code-division">Division</label>
              <select id="admin-code-division" required>${DIVISIONS.map((d) => `<option value="${d}">${d}</option>`).join("")}</select>
            </div>
            <div class="field-group">
              <label for="admin-code-roll">Roll Number</label>
              <input type="number" id="admin-code-roll" min="1" max="99" required />
            </div>
            <div class="field-group form-span-2">
              <label for="admin-code-value">Access code</label>
              <input type="text" id="admin-code-value" required maxlength="30" placeholder="e.g. STAR123" />
            </div>
          </div>
          <p id="admin-code-status" class="form-status" data-tone="neutral" hidden></p>
          <button type="submit" class="btn btn-primary" id="admin-code-submit">Create code</button>
        </form>
      </section>`;
    renderAdminNoticeList();
    document.getElementById("admin-notice-form")?.addEventListener("submit", handleAdminNoticeSubmit);
    document.getElementById("admin-code-form")?.addEventListener("submit", handleAdminCodeSubmit);
  }

  if (activeTab === "help") {
    document.getElementById("profile-signout-btn")?.addEventListener("click", async () => {
      const confirmed = await confirmDialog({
        title: "Sign out?",
        message: "You can sign back in anytime with your division, roll number, and access code.",
        confirmLabel: "Sign out",
        tone: "danger"
      });
      if (!confirmed) return;
      await logoutSession();
      closeProfileModal();
      onLogoutHandler?.();
      showToast("You have been signed out.", "info");
    });
    document.getElementById("profile-goto-login-btn")?.addEventListener("click", () => {
      closeProfileModal();
      window.dispatchEvent(new CustomEvent("northstar:open-login"));
    });
  }

  body.querySelectorAll('input[name="appearance-theme"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const theme = radio.value === "light" ? "light" : "dark";
      body.querySelectorAll(".theme-choice").forEach((label) => {
        const input = label.querySelector("input");
        label.classList.toggle("is-selected", input?.value === theme);
      });
      onThemeChangeHandler?.(theme);
    });
  });
}

async function loadTabContent(tab) {
  if (tab !== "activity") return;
  const container = document.getElementById("profile-activity-content");
  if (!container) return;

  if (!isLoggedIn()) {
    container.innerHTML = `
      <div class="empty-card">
        <p>Sign in with your roll number to see your questions, votes, and study activity.</p>
        <button type="button" class="btn btn-primary" id="activity-signin-btn">Sign in</button>
      </div>`;
    document.getElementById("activity-signin-btn")?.addEventListener("click", () => {
      closeProfileModal();
      window.dispatchEvent(new CustomEvent("northstar:open-login"));
    });
    return;
  }

  const rollNo = getRollNumber();
  const client = getClient();
  container.innerHTML = `<p class="panel-status" data-tone="neutral">Loading your activity...</p>`;

  const [questionsRes, votesRes] = await Promise.all([
    client
      .from("questions")
      .select("id, subject, question_text, created_at", { count: "exact" })
      .eq("standard", rollNo)
      .order("created_at", { ascending: false })
      .limit(5),
    client
      .from("poll_votes")
      .select("poll_id, option_id", { count: "exact" })
      .eq("roll_number", String(rollNo))
  ]);

  if (!document.getElementById("profile-activity-content")) return;

  const viewedNotes = getViewedNotes();
  const questionCount = questionsRes.count ?? (questionsRes.data ? questionsRes.data.length : 0);
  const voteCount = votesRes.count ?? (votesRes.data ? votesRes.data.length : 0);
  const recentQuestions = questionsRes.data || [];

  container.innerHTML = `
    <div class="stat-grid">
      <div class="stat-card"><strong>${escapeHtml(questionCount)}</strong><span>Questions asked</span></div>
      <div class="stat-card"><strong>${escapeHtml(voteCount)}</strong><span>Poll votes cast</span></div>
      <div class="stat-card"><strong>${escapeHtml(viewedNotes.length)}</strong><span>Notes opened</span></div>
    </div>
    <div class="recent-activity-block">
      <h4 class="settings-subheading">Recent questions</h4>
      ${recentQuestions.length
        ? `<ul class="recent-list">${recentQuestions
            .map((q) => `<li class="recent-item"><span class="subject-tag">${escapeHtml(q.subject || "Other")}</span><p class="recent-item-title">${escapeHtml(q.question_text)}</p><span class="recent-item-date">${escapeHtml(formatRelativeTime(q.created_at))}</span></li>`)
            .join("")}</ul>`
        : `<p class="muted-text">You haven't posted a question yet. Ask a doubt on the Q&amp;A page anytime.</p>`}
    </div>
    ${viewedNotes.length
      ? `<div class="recent-activity-block">
          <h4 class="settings-subheading">Recently opened notes</h4>
          <ul class="recent-list">${viewedNotes.slice(0, 5).map((note) => `<li class="recent-item"><span class="subject-tag">${escapeHtml(note.subject || "Note")}</span><p class="recent-item-title">${escapeHtml(note.title)}</p><span class="recent-item-date">${escapeHtml(formatRelativeTime(note.viewedAt))}</span></li>`).join("")}</ul>
        </div>`
      : ""}`;

  void SUBJECTS;
}

function renderAdminNoticeList() {
  const listEl = document.getElementById("admin-notice-list");
  if (!listEl) return;
  const notices = getActivePortalNotices();
  listEl.innerHTML = notices.length
    ? `<h4 class="settings-subheading">Active notices</h4>${notices
        .map(
          (notice) => `<div class="admin-notice-row">
            <p>${escapeHtml(notice.notice_text)}</p>
            <button type="button" class="btn btn-small btn-outline" data-remove-notice="${escapeHtml(notice.notice_id || "")}" data-notice-text="${escapeHtml(notice.notice_text)}">Remove</button>
          </div>`
        )
        .join("")}`
    : `<p class="muted-text">No active portal notices right now.</p>`;

  listEl.querySelectorAll("[data-remove-notice]").forEach((btn) => {
    btn.addEventListener("click", () => void removeAdminNotice(btn));
  });
}

async function persistNotice({ noticeId = null, isActive, noticeText = null, targetAt = null }) {
  const session = getSession();
  if (!session || !isAdmin()) throw new Error("Only an administrator can manage portal notices.");
  const { error } = await baseClient.rpc("set_portal_notice", {
    p_division: session.division,
    p_roll_number: String(getRollNumber()),
    p_access_code: session.access_code,
    p_notice_text: noticeText,
    p_target_at: targetAt,
    p_is_active: isActive,
    p_notice_id: noticeId || null
  });
  if (error) throw error;
}

async function handleAdminNoticeSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const status = document.getElementById("admin-notice-status");
  const submitBtn = document.getElementById("admin-notice-submit");
  const text = document.getElementById("admin-notice-text")?.value.trim();
  const dateVal = document.getElementById("admin-notice-target")?.value;
  if (!text) {
    setStatus(status, "Enter a notice message before publishing.", "neutral");
    return;
  }
  const targetAt = dateVal ? new Date(dateVal) : null;
  submitBtn.disabled = true;
  setStatus(status, "Publishing notice...", "neutral");
  try {
    await persistNotice({
      isActive: true,
      noticeText: text,
      targetAt: targetAt && !Number.isNaN(targetAt.getTime()) ? targetAt.toISOString() : null
    });
    form.reset();
    setStatus(status, "Notice published.", "success");
    await fetchPortalNotices();
    renderAdminNoticeList();
  } catch (error) {
    setStatus(status, error.message || "Could not publish the notice.", "error");
  } finally {
    submitBtn.disabled = false;
  }
}

async function removeAdminNotice(btn) {
  const status = document.getElementById("admin-notice-status");
  btn.disabled = true;
  try {
    await persistNotice({
      noticeId: btn.dataset.removeNotice || null,
      isActive: false,
      noticeText: btn.dataset.noticeText || null
    });
    setStatus(status, "Notice removed.", "success");
    await fetchPortalNotices();
    renderAdminNoticeList();
  } catch (error) {
    setStatus(status, error.message || "Could not remove the notice.", "error");
    btn.disabled = false;
  }
}

async function handleAdminCodeSubmit(event) {
  event.preventDefault();
  const status = document.getElementById("admin-code-status");
  const submitBtn = document.getElementById("admin-code-submit");
  const name = document.getElementById("admin-code-name")?.value.trim();
  const role = document.getElementById("admin-code-role")?.value || "student";
  const division = document.getElementById("admin-code-division")?.value;
  const rollNo = String(document.getElementById("admin-code-roll")?.value || "").trim();
  const code = String(document.getElementById("admin-code-value")?.value || "").trim().toUpperCase();

  if (!name || !division || !rollNo || !code) {
    setStatus(status, "Fill in every field to create an access code.", "neutral");
    return;
  }

  submitBtn.disabled = true;
  setStatus(status, "Creating access code...", "neutral");
  try {
    const { error } = await baseClient
      .from("Credentials")
      .insert({
        student_name: name,
        role,
        division,
        roll_number: rollNo,
        access_code: code
      });
    if (error) {
      setStatus(
        status,
        error.code === "23505" ? "An account with this division and roll number already exists." : error.message,
        "error"
      );
      return;
    }
    setStatus(status, `Access code created for ${name}.`, "success");
    document.getElementById("admin-code-name").value = "";
    document.getElementById("admin-code-roll").value = "";
    document.getElementById("admin-code-value").value = "";
  } catch (error) {
    setStatus(status, error.message || "Unable to create the code.", "error");
  } finally {
    submitBtn.disabled = false;
  }
}

export function initProfileModal({ onThemeChange, onLogout }) {
  onThemeChangeHandler = onThemeChange;
  onLogoutHandler = onLogout;

  document.getElementById("profile-tab-nav")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-profile-tab]");
    if (!btn) return;
    activeTab = btn.dataset.profileTab;
    renderProfileShell();
    void loadTabContent(activeTab);
  });

  window.addEventListener("northstar:open-login", () => {
    closeProfileModal();
  });
}
