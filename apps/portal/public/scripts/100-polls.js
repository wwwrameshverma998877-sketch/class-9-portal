function addPollOptionInput(value = "") {
  const optionsContainer = document.getElementById("poll-option-inputs");
  if (optionsContainer.children.length >= 4) return;

  const row = document.createElement("div");
  const input = document.createElement("input");
  const removeButton = document.createElement("button");
  row.className = "poll-option-row";
  input.type = "text";
  input.name = "pollOption";
  input.className = "poll-option-input";
  input.placeholder = `Option ${optionsContainer.children.length + 1}`;
  input.value = value;
  input.required = true;
  removeButton.type = "button";
  removeButton.className = "button button-outline remove-poll-option";
  removeButton.textContent = "Remove";
  removeButton.addEventListener("click", () => {
    if (optionsContainer.children.length <= 2) return;
    row.remove();
    updatePollOptionControls();
  });
  row.append(input, removeButton);
  optionsContainer.append(row);
  updatePollOptionControls();
}

function updatePollOptionControls() {
  const optionsContainer = document.getElementById("poll-option-inputs");
  const addButton = document.getElementById("add-poll-option");
  const optionRows = [...optionsContainer.querySelectorAll(".poll-option-row")];
  addButton.disabled = optionRows.length >= 4;
  optionRows.forEach((row) => {
    row.querySelector(".remove-poll-option").disabled = optionRows.length <= 2;
  });
}

function initializePollCreator() {
  const optionsContainer = document.getElementById("poll-option-inputs");
  if (!optionsContainer || optionsContainer.children.length) return;
  addPollOptionInput();
  addPollOptionInput();
  document.getElementById("add-poll-option").addEventListener("click", () => addPollOptionInput());

  document.getElementById("poll-create-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isLoggedIn || !activeSession) {
      window.alert("Please login to create a poll.");
      return;
    }

    const form = event.currentTarget;
    const submitButton = form.querySelector("button[type='submit']");
    if (submitButton.disabled) return;
    const question = document.getElementById("poll-question-input").value.trim();
    const options = [...optionsContainer.querySelectorAll(".poll-option-input")]
      .map((input) => input.value.trim())
      .filter(Boolean);
    if (options.length < 2 || options.length > 4) {
      showMessage(document.getElementById("poll-create-message"), "A poll needs 2 to 4 options.", true);
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Creating…";
    try {
      const creatorRollNumber = String(activeSession?.roll_number || activeSession?.rollNo || "anonymous").trim();
      if (!creatorRollNumber || creatorRollNumber === "" || creatorRollNumber === "anonymous") {
        window.alert("Session expired. Please log in again.");
        return;
      }

      const pollPayload = {
        question,
        created_by: String(creatorRollNumber)
      };

      const { data: poll, error: pollError } = await supabaseClient
        .from("polls")
        .insert(pollPayload)
        .select("poll_id")
        .single();
      if (pollError) {
        console.error("Poll insert error payload:", pollError);
        throw pollError;
      }

      const { error: optionsError } = await supabaseClient
        .from("poll_options")
        .insert(options.map((optionText) => ({ poll_id: poll.poll_id, option_text: optionText, vote_count: 0 })));
      if (optionsError) {
        console.error("Poll option insert error payload:", optionsError);
        await supabaseClient.from("polls").delete().eq("poll_id", poll.poll_id);
        throw optionsError;
      }

      form.reset();
      optionsContainer.replaceChildren();
      addPollOptionInput();
      addPollOptionInput();
      showMessage(document.getElementById("poll-create-message"), "Poll created.");
      await fetchPolls();
    } catch (error) {
      console.error("Unable to create poll.", error);
      showMessage(document.getElementById("poll-create-message"), error.message || "Unable to create poll.", true);
    } finally {
      updateUIState(isLoggedIn);
      submitButton.disabled = !isLoggedIn;
      submitButton.textContent = "Create Poll";
    }
  });
}

function renderPollCard(poll, options, userVote) {
  const card = document.createElement("article");
  const heading = document.createElement("div");
  const question = document.createElement("h4");
  const liveBadge = document.createElement("span");
  card.className = "poll-card";
  card.dataset.pollId = String(poll.poll_id);
  heading.className = "poll-card-heading";
  liveBadge.className = "poll-live-badge";
  liveBadge.innerHTML = '<i aria-hidden="true"></i><span>Live</span>';
  question.textContent = poll.question || poll.question_text || "Poll";
  heading.append(question, liveBadge);
  card.append(heading);

  if (userVote) {
    card.append(createPollResults(options, userVote), createPollCardFooter(options));
    return card;
  }

  const optionsForm = document.createElement("form");
  const choices = document.createElement("div");
  const voteButton = document.createElement("button");
  optionsForm.className = "poll-vote-form";
  choices.className = "poll-vote-options";
  options.forEach((option, index) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const optionText = document.createElement("span");
    label.className = "poll-vote-option";
    input.type = "radio";
    input.name = `poll-choice-${poll.poll_id}`;
    input.value = String(option.id ?? "");
    input.required = true;
    input.disabled = !isLoggedIn;
    optionText.textContent = option.option_text || option.text || `Option ${index + 1}`;
    label.append(input, optionText);
    choices.append(label);
  });
  voteButton.className = "button button-primary";
  voteButton.type = "submit";
  voteButton.textContent = "Vote";
  voteButton.disabled = !isLoggedIn;
  voteButton.title = isLoggedIn ? "Submit your vote" : "Log in to vote";
  optionsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const selected = choices.querySelector("input:checked");
    if (selected) void voteInPoll(poll, selected.value, voteButton);
  });
  optionsForm.append(choices, voteButton);
  card.append(optionsForm, createPollCardFooter(options));
  return card;
}

function createPollCardFooter(options) {
  const footer = document.createElement("div");
  const totalGroup = document.createElement("span");
  const icon = document.createElement("span");
  const count = document.createElement("span");
  const liveUpdate = document.createElement("span");

  footer.className = "poll-card-footer";
  totalGroup.className = "poll-total-votes";
  totalGroup.setAttribute("aria-label", "Total poll votes");
  icon.className = "poll-total-votes-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = '<svg viewBox="0 0 20 20" fill="none"><path d="M7.2 9a2.35 2.35 0 1 0 0-4.7 2.35 2.35 0 0 0 0 4.7ZM13.4 8.3a1.9 1.9 0 1 0 0-3.8M2.8 15.6c.4-2.3 2-3.5 4.4-3.5s4 1.2 4.4 3.5M12 12.4c2.6-.4 4.3.8 4.8 3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  count.className = "poll-total-votes-count";
  liveUpdate.className = "poll-live-update";
  liveUpdate.innerHTML = '<i aria-hidden="true"></i><span>Updates in real-time</span>';
  totalGroup.append(icon, count);
  footer.append(totalGroup, liveUpdate);
  updatePollCardFooter(footer, options);
  return footer;
}

function updatePollCardFooter(footer, options) {
  const totalVotes = options.reduce((total, option) => total + Number(option.vote_count || 0), 0);
  const count = footer.querySelector(".poll-total-votes-count");
  if (count) count.textContent = `${totalVotes} ${totalVotes === 1 ? "vote" : "votes"}`;
  const totalGroup = footer.querySelector(".poll-total-votes");
  if (totalGroup) totalGroup.setAttribute("aria-label", `Total poll votes: ${totalVotes}`);
}

function createPollResults(options, userVote) {
  const results = document.createElement("div");
  results.className = "poll-results";
  const totalVotes = options.reduce((total, option) => total + Number(option.vote_count || 0), 0);
  options.forEach((option, index) => {
    const row = document.createElement("div");
    const metadata = document.createElement("div");
    const label = document.createElement("strong");
    const count = document.createElement("span");
    const track = document.createElement("div");
    const fill = document.createElement("div");
    const votes = Number(option.vote_count || 0);
    const percentage = totalVotes ? Math.round((votes / totalVotes) * 100) : 0;
    row.className = `poll-result-row poll-result-color-${index % 4}${String(userVote.option_id) === String(option.id) ? " is-voted" : ""}`;
    row.dataset.optionId = String(option.id);
    metadata.className = "poll-result-meta";
    label.textContent = option.option_text || option.text || "Option";
    count.className = "poll-result-count";
    count.textContent = `${percentage}%`;
    count.setAttribute("aria-label", `${percentage}%, ${votes} ${votes === 1 ? "vote" : "votes"}`);
    track.className = "poll-result-track";
    fill.className = "poll-result-fill";
    fill.style.width = "0%";
    requestAnimationFrame(() => { fill.style.width = `${percentage}%`; });
    track.append(fill);
    metadata.append(label, count);
    row.append(metadata, track);
    results.append(row);
  });
  return results;
}

function updatePollCardResults(card, options, userVote) {
  let results = card.querySelector(".poll-results");
  if (!results) {
    card.querySelector(".poll-vote-form")?.remove();
    results = createPollResults(options, userVote);
    const footer = card.querySelector(".poll-card-footer");
    if (footer) card.insertBefore(results, footer);
    else card.append(results);
    updatePollCardFooter(card, options);
    return;
  }

  const totalVotes = options.reduce((total, option) => total + Number(option.vote_count || 0), 0);
  options.forEach((option, index) => {
    const row = [...results.querySelectorAll(".poll-result-row")]
      .find((resultRow) => resultRow.dataset.optionId === String(option.id));
    if (!row) {
      results.replaceWith(createPollResults(options, userVote));
      updatePollCardFooter(card, options);
      return;
    }

    const votes = Number(option.vote_count || 0);
    const percentage = totalVotes ? Math.round((votes / totalVotes) * 100) : 0;
    const count = row.querySelector(".poll-result-count");
    const fill = row.querySelector(".poll-result-fill");
    if (count) {
      count.textContent = `${percentage}%`;
      count.setAttribute("aria-label", `${percentage}%, ${votes} ${votes === 1 ? "vote" : "votes"}`);
    }
    if (fill) fill.style.width = `${percentage}%`;
    row.classList.remove("poll-result-color-0", "poll-result-color-1", "poll-result-color-2", "poll-result-color-3");
    row.classList.add(`poll-result-color-${index % 4}`);
    row.classList.toggle("is-voted", String(userVote.option_id) === String(option.id));
  });
  updatePollCardFooter(card, options);
}

async function fetchPolls({ updateResultsOnly = false, pollId = null } = {}) {
  const pollList = document.getElementById("polls-list");
  const { data: polls, error: pollsError } = await supabaseClient
    .from("polls")
    .select("*")
    .order("created_at", { ascending: false });
  if (pollsError) {
    console.error("Unable to fetch polls.", pollsError);
    showMessage(document.getElementById("poll-create-message"), "Unable to load polls.", true);
    return;
  }
  observeNewPolls(polls || []);
  if (!polls.length) {
    if (!updateResultsOnly) pollList.replaceChildren();
    return;
  }

  const pollIds = polls.map((poll) => poll.poll_id);
  const { data: options, error: optionsError } = await supabaseClient
    .from("poll_options")
    .select("*")
    .in("poll_id", pollIds);
  if (optionsError) {
    console.error("Unable to fetch poll options.", optionsError);
    return;
  }

  let votes = [];
  const rollNo = activeSession?.rollNo;
  if (isLoggedIn && rollNo && rollNo !== "-") {
    const { data: userVotes, error: votesError } = await supabaseClient
      .from("poll_votes")
      .select("poll_id, option_id")
      .eq("roll_number", String(rollNo))
      .in("poll_id", pollIds);
    if (votesError) console.error("Unable to fetch poll votes.", votesError);
    else votes = userVotes || [];
  }

  const pollPrompt = document.querySelector(".poll-prompt");
  if (pollPrompt) pollPrompt.hidden = votes.length > 0;

  if (updateResultsOnly) {
    polls.forEach((poll) => {
      if (pollId !== null && String(poll.poll_id) !== String(pollId)) return;
      const card = [...pollList.querySelectorAll(".poll-card")]
        .find((pollCard) => pollCard.dataset.pollId === String(poll.poll_id));
      const userVote = votes.find((vote) => String(vote.poll_id) === String(poll.poll_id));
      if (!card || !userVote) return;
      const pollOptions = options.filter((option) => String(option.poll_id) === String(poll.poll_id));
      updatePollCardResults(card, pollOptions, userVote);
    });
    return;
  }

  pollList.replaceChildren(...polls.map((poll) => renderPollCard(
    poll,
    options.filter((option) => String(option.poll_id) === String(poll.poll_id)),
    votes.find((vote) => String(vote.poll_id) === String(poll.poll_id))
  )));
}

async function voteInPoll(poll, optionId, voteButton) {
  const rollNo = activeSession?.roll_number || activeSession?.rollNo;
  if (!isLoggedIn || !rollNo || rollNo === "-" || !optionId || String(optionId) === "undefined") {
    window.alert("Please log in with your Roll Number to vote.");
    return;
  }
  voteButton.disabled = true;
  let voteRecorded = false;
  try {
    const sanitizedOptionId = Number(optionId);
    if (!Number.isFinite(sanitizedOptionId)) {
      throw new Error("Poll option ID is invalid.");
    }

    const { error: voteError } = await supabaseClient
      .from("poll_votes")
      .insert({
        poll_id: poll.poll_id,
        roll_number: String(rollNo),
        option_id: sanitizedOptionId,
        coin_owner_division: String(activeSession.division || "").trim()
      });
    if (voteError) throw voteError;
    voteRecorded = true;
    recordProfilePollVote(poll);
    const studentId = getCoinStudentId();
    if (studentId) {
      void awardCoins(studentId, "poll_vote", poll.poll_id).catch(handleCoinAwardError);
    }

    const { data: option, error: optionError } = await supabaseClient
      .from("poll_options")
      .select("vote_count")
      .eq("id", sanitizedOptionId)
      .single();
    if (optionError) throw optionError;

    const { error: updateError } = await supabaseClient
      .from("poll_options")
      .update({ vote_count: Number(option.vote_count || 0) + 1 })
      .eq("id", sanitizedOptionId);
    if (updateError) throw updateError;
    await fetchPolls({ updateResultsOnly: true, pollId: poll.poll_id });
  } catch (error) {
    console.error("Unable to submit poll vote.", error);
    window.alert(error.message || "Unable to submit your vote.");
    if (voteRecorded) await fetchPolls({ updateResultsOnly: true, pollId: poll.poll_id });
    else voteButton.disabled = false;
  }
}

