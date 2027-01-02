import { awardCoins } from "../lib/coins.js";
import { baseClient } from "../lib/supabase.js";
import { insertWithOptionalCoinColumns, buildPollVoteInsert } from "../lib/payloads.js";
import { escapeHtml, icon, setStatus, formatRelativeTime, showToast } from "../ui/dom.js";
import {
  getClient,
  getRollNumber,
  getSession,
  isLoggedIn,
  isStudent,
  trackFocusActivity
} from "../ui/session.js";
import { refreshWallet } from "../ui/wallet.js";

let polls = [];
let pollOptions = [];
let userVotes = [];
let loadedOnce = false;

function getOptionsForPoll(pollId) {
  return pollOptions
    .filter((option) => String(option.poll_id) === String(pollId))
    .sort((a, b) => Number(a.id) - Number(b.id));
}

function getUserVoteForPoll(pollId) {
  return userVotes.find((vote) => String(vote.poll_id) === String(pollId)) || null;
}

export function renderPollsView(container) {
  container.innerHTML = `
    <section class="page-section full-width-page polls-page" aria-labelledby="polls-page-title">
      <div class="page-header-row">
        <div>
          <span class="page-eyebrow">Class Voice</span>
          <h1 id="polls-page-title" class="page-title">Polls</h1>
          <p class="page-desc">Vote on class questions, see results instantly, and earn Northstar Coins for participating.</p>
        </div>
        <div class="page-header-actions">
          <button type="button" class="btn btn-outline btn-small" id="polls-refresh-btn">${icon("refresh", 16)}<span>Refresh</span></button>
        </div>
      </div>

      <div class="poll-create-card">
        <div class="poll-create-header">
          <h2>Create a Poll</h2>
          <span class="muted-text">2 to 4 options</span>
        </div>
        <form id="poll-create-form" class="stack-form">
          <div class="field-group">
            <label for="poll-question-input">Poll question</label>
            <input type="text" id="poll-question-input" maxlength="300" required placeholder="Ask your classmates a question..." />
          </div>
          <div class="field-group">
            <span class="field-label">Options</span>
            <div id="poll-option-inputs" class="poll-option-inputs"></div>
          </div>
          <div class="form-actions-row wrap-actions">
            <button type="button" class="btn btn-outline btn-small" id="add-poll-option-btn">+ Add option</button>
            <button type="submit" class="btn btn-primary" id="poll-create-submit-btn">Create Poll</button>
          </div>
          <p id="poll-create-message" class="form-status" data-tone="neutral" hidden></p>
        </form>
      </div>

      <div class="polls-list-header">
        <h2 class="section-title">Live &amp; Recent Polls</h2>
        <span id="polls-count-label" class="muted-text"></span>
      </div>

      <div id="polls-list" class="polls-list full-width-list" aria-live="polite">
        <p class="panel-status" data-tone="neutral">Loading polls...</p>
      </div>

      <div id="poll-vote-prompt" class="poll-prompt" role="note">
        <span class="poll-prompt-icon">${icon("poll", 20)}</span>
        <p><strong>Vote now!</strong> Pick an option and see the results instantly.</p>
      </div>
    </section>`;

  initOptionInputs();
  document.getElementById("poll-create-form")?.addEventListener("submit", handleCreatePoll);
  document.getElementById("polls-refresh-btn")?.addEventListener("click", () => void fetchPolls(true));

  void fetchPolls(false);
}

function getOptionRowsContainer() {
  return document.getElementById("poll-option-inputs");
}

function updateOptionButtons() {
  const container = getOptionRowsContainer();
  const addBtn = document.getElementById("add-poll-option-btn");
  if (!container) return;
  const rows = [...container.querySelectorAll(".poll-option-input-row")];
  if (addBtn) addBtn.disabled = rows.length >= 4;
  rows.forEach((row, index) => {
    const input = row.querySelector("input");
    input.placeholder = `Option ${index + 1}`;
    const removeBtn = row.querySelector("[data-remove-option]");
    if (removeBtn) removeBtn.disabled = rows.length <= 2;
  });
}

function addOptionInputRow(initialValue = "") {
  const container = getOptionRowsContainer();
  if (!container || container.querySelectorAll(".poll-option-input-row").length >= 4) return;
  const row = document.createElement("div");
  row.className = "poll-option-input-row";
  row.innerHTML = `
    <input type="text" class="poll-option-input" maxlength="150" placeholder="Option" value="${escapeHtml(initialValue)}" required aria-label="Poll option" />
    <button type="button" class="btn btn-quiet btn-small remove-option-btn" data-remove-option aria-label="Remove option">Remove</button>`;
  row.querySelector("[data-remove-option]").addEventListener("click", () => {
    if (container.querySelectorAll(".poll-option-input-row").length <= 2) return;
    row.remove();
    updateOptionButtons();
  });
  container.append(row);
  updateOptionButtons();
}

function initOptionInputs() {
  const container = getOptionRowsContainer();
  if (!container) return;
  container.innerHTML = "";
  addOptionInputRow();
  addOptionInputRow();
  document.getElementById("add-poll-option-btn")?.addEventListener("click", () => {
    addOptionInputRow();
    container.lastElementChild?.querySelector("input")?.focus();
  });
}

async function handleCreatePoll(event) {
  event.preventDefault();
  const messageEl = document.getElementById("poll-create-message");
  const submitBtn = document.getElementById("poll-create-submit-btn");

  if (!isLoggedIn() || !getSession()) {
    window.dispatchEvent(new CustomEvent("northstar:open-login"));
    return;
  }

  const question = document.getElementById("poll-question-input")?.value.trim() || "";
  const inputs = [...(getOptionRowsContainer()?.querySelectorAll(".poll-option-input") || [])];
  const options = inputs.map((input) => input.value.trim()).filter(Boolean);

  if (!question) {
    setStatus(messageEl, "Please enter a poll question.", "neutral");
    return;
  }
  if (options.length < 2 || options.length > 4) {
    setStatus(messageEl, "A poll needs 2 to 4 non-empty options.", "neutral");
    return;
  }

  const rollNo = getRollNumber();
  submitBtn.disabled = true;
  setStatus(messageEl, "Creating poll...", "neutral");

  try {
    const client = getClient();
    const { data: poll, error: pollError } = await client
      .from("polls")
      .insert({ question, created_by: String(rollNo) })
      .select("poll_id")
      .single();

    if (pollError || !poll) throw pollError || new Error("Poll could not be created.");

    const { error: optionsError } = await client
      .from("poll_options")
      .insert(options.map((text) => ({ poll_id: poll.poll_id, option_text: text, vote_count: 0 })));

    if (optionsError) {
      await client.from("polls").delete().eq("poll_id", poll.poll_id);
      throw optionsError;
    }

    const form = document.getElementById("poll-create-form");
    const questionInput = document.getElementById("poll-question-input");
    if (questionInput) questionInput.value = "";
    void form;
    initOptionInputs();
    setStatus(messageEl, "Poll created.", "success");
    showToast("Poll created.", "success");
    await fetchPolls(false);
  } catch (error) {
    setStatus(messageEl, error?.message || "Unable to create poll right now.", "error");
  } finally {
    submitBtn.disabled = false;
  }
}

async function fetchPolls(showLoading) {
  const listEl = document.getElementById("polls-list");
  const refreshBtn = document.getElementById("polls-refresh-btn");
  if (refreshBtn) refreshBtn.disabled = true;
  if ((showLoading || !loadedOnce) && listEl) {
    listEl.innerHTML = `<p class="panel-status" data-tone="neutral">Loading polls...</p>`;
  }

  try {
    const { data: pollsData, error: pollsError } = await baseClient
      .from("polls")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (pollsError) throw pollsError;
    polls = pollsData || [];
    pollOptions = [];
    userVotes = [];

    if (polls.length) {
      const pollIds = polls.map((poll) => poll.poll_id);
      const { data: optionsData, error: optionsError } = await baseClient
        .from("poll_options")
        .select("*")
        .in("poll_id", pollIds);
      if (optionsError) throw optionsError;
      pollOptions = optionsData || [];

      const rollNo = getRollNumber();
      if (isLoggedIn() && rollNo && rollNo !== "-") {
        const { data: votesData } = await baseClient
          .from("poll_votes")
          .select("poll_id, option_id")
          .eq("roll_number", String(rollNo))
          .in("poll_id", pollIds);
        userVotes = votesData || [];
      }
    }

    loadedOnce = true;
  } catch (error) {
    console.error("Unable to load polls:", error);
    if (!loadedOnce && listEl) {
      listEl.innerHTML = `<p class="panel-status" data-tone="error">Polls could not be loaded. Tap Refresh to try again.</p>`;
    }
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }

  renderPollsList();
}

function renderPollsList() {
  const listEl = document.getElementById("polls-list");
  const countLabel = document.getElementById("polls-count-label");
  const globalPrompt = document.getElementById("poll-vote-prompt");
  if (!listEl) return;

  if (countLabel) {
    countLabel.textContent = loadedOnce ? `${polls.length} ${polls.length === 1 ? "poll" : "polls"}` : "";
  }

  if (!polls.length) {
    listEl.innerHTML = `<div class="empty-card full-width-card"><p>No polls have been created yet. Start the conversation above!</p></div>`;
    if (globalPrompt) globalPrompt.hidden = true;
    return;
  }

  // Hide the page-level "Vote now!" prompt once the student has voted on at least one poll.
  if (globalPrompt) {
    globalPrompt.hidden = userVotes.length > 0 || !isLoggedIn();
  }

  const loggedIn = isLoggedIn();

  listEl.innerHTML = polls
    .map((poll) => {
      const options = getOptionsForPoll(poll.poll_id);
      const userVote = getUserVoteForPoll(poll.poll_id);
      const totalVotes = options.reduce((sum, option) => sum + Number(option.vote_count || 0), 0);
      const pollId = String(poll.poll_id);

      const rowsHtml = options
        .map((option, index) => {
          const votes = Number(option.vote_count || 0);
          const percentage = totalVotes ? Math.round((votes / totalVotes) * 100) : 0;
          const isChosen = Boolean(userVote && String(userVote.option_id) === String(option.id));

          if (userVote) {
            // Already voted: radio remains visible and checked for the user's choice; no Vote button or prompt.
            return `<label class="poll-option-card is-voted-option${isChosen ? " is-selected" : ""}">
              <span class="poll-option-line">
                <input type="radio" class="poll-radio" name="poll-choice-${escapeHtml(pollId)}" value="${escapeHtml(option.id)}" ${isChosen ? "checked" : ""} disabled aria-label="${escapeHtml(option.option_text)}" />
                <span class="poll-option-name">${escapeHtml(option.option_text || option.text || `Option ${index + 1}`)}</span>
                ${isChosen ? `<span class="your-vote-chip">Your vote</span>` : ""}
                <span class="poll-option-percent">${percentage}%</span>
              </span>
              <span class="poll-bar-track"><span class="poll-bar-fill poll-bar-color-${index % 4}" style="width: ${percentage}%"></span></span>
            </label>`;
          }

          return `<label class="poll-option-card">
            <span class="poll-option-line">
              <input type="radio" class="poll-radio" name="poll-choice-${escapeHtml(pollId)}" value="${escapeHtml(option.id)}" ${loggedIn ? "" : "disabled"} aria-label="${escapeHtml(option.option_text)}" />
              <span class="poll-option-name">${escapeHtml(option.option_text || option.text || `Option ${index + 1}`)}</span>
            </span>
          </label>`;
        })
        .join("");

      return `<article class="poll-card" data-poll-id="${escapeHtml(pollId)}">
        <div class="poll-card-top">
          <h3 class="poll-question-title">${escapeHtml(poll.question || "Poll")}</h3>
          <span class="live-badge"><i aria-hidden="true"></i>Live</span>
        </div>
        <div class="poll-card-meta">
          <span>${totalVotes} ${totalVotes === 1 ? "vote" : "votes"}</span>
          <span>${escapeHtml(formatRelativeTime(poll.created_at))}</span>
        </div>
        ${userVote
          ? `<div class="poll-options-grid is-results">${rowsHtml}</div>`
          : `<form class="poll-vote-form" data-vote-poll="${escapeHtml(pollId)}">
              <fieldset class="poll-options-grid">${rowsHtml}</fieldset>
              <div class="poll-vote-footer">
                <span class="poll-inline-prompt">Vote now</span>
                <button type="submit" class="btn btn-primary" ${loggedIn ? "" : "disabled"}>Submit Vote</button>
              </div>
              ${!loggedIn ? `<p class="poll-login-hint">Sign in with your roll number to cast a vote.</p>` : ""}
            </form>`}
      </article>`;
    })
    .join("");

  listEl.querySelectorAll(".poll-vote-form").forEach((form) => {
    const inputs = [...form.querySelectorAll('input[type="radio"]')];
    const syncSelectedClasses = () => {
      inputs.forEach((input) => {
        const label = input.closest(".poll-option-card");
        label?.classList.toggle("is-selected", input.checked);
      });
    };
    inputs.forEach((input) => input.addEventListener("change", syncSelectedClasses));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleVoteSubmit(form);
    });
  });
}

async function handleVoteSubmit(form) {
  if (!isLoggedIn() || !getSession()) {
    window.dispatchEvent(new CustomEvent("northstar:open-login"));
    return;
  }
  const pollId = form.dataset.votePoll;
  const poll = polls.find((item) => String(item.poll_id) === String(pollId));
  const selectedInput = form.querySelector('input[type="radio"]:checked');
  if (!poll || !selectedInput) {
    showToast("Choose an option before voting.", "info");
    return;
  }

  const optionId = Number(selectedInput.value);
  if (!Number.isFinite(optionId)) {
    showToast("That poll option is invalid.", "error");
    return;
  }

  const session = getSession();
  const rollNo = getRollNumber();
  if (!rollNo || rollNo === "-") {
    showToast("Sign in with your Roll Number to vote.", "info");
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Voting...";
  }

  const client = getClient();
  const { error: voteError } = await insertWithOptionalCoinColumns(
    client,
    "poll_votes",
    buildPollVoteInsert({ session, pollId: poll.poll_id, optionId }),
    "poll_id, option_id"
  );

  if (voteError) {
    const duplicate = voteError.code === "23505";
    showToast(duplicate ? "You have already voted in this poll." : voteError.message || "Unable to record your vote.", duplicate ? "info" : "error");
    if (duplicate) {
      userVotes.push({ poll_id: poll.poll_id, option_id: optionId });
      renderPollsList();
      await fetchPolls(false);
      return;
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit Vote";
    }
    return;
  }

  userVotes.push({ poll_id: poll.poll_id, option_id: optionId });

  // Increment the option's vote_count (matching the table's counter column behavior).
  try {
    const { data: currentOption } = await client
      .from("poll_options")
      .select("vote_count")
      .eq("id", optionId)
      .maybeSingle();
    const nextCount = Number(currentOption?.vote_count || 0) + 1;
    await client.from("poll_options").update({ vote_count: nextCount }).eq("id", optionId);
  } catch (counterError) {
    console.warn("Poll vote count update failed:", counterError);
  }

  trackFocusActivity("vote");
  renderPollsList(); // Immediately hides "Vote now" prompt and shows results + checked radio.

  if (isStudent()) {
    void awardCoins(client, "poll_vote", poll.poll_id, { onRefresh: refreshWallet }).then((reward) => {
      if (reward.awarded) showToast(`+${reward.amount || 3} coins for voting!`, "success");
    });
  }

  await fetchPolls(false);
}
