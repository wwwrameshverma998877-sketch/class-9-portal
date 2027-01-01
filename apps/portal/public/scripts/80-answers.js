function renderAnswerCard(answer) {
  const card = document.createElement("article");
  const metadata = document.createElement("div");
  const avatar = document.createElement("div");
  const author = document.createElement("strong");
  const roleBadge = document.createElement("span");
  const time = document.createElement("time");
  const text = document.createElement("p");
  const controls = document.createElement("div");

  card.className = "answer-card";
  if (answer.is_verified) card.classList.add("is-verified");
  metadata.className = "answer-card-meta";
  avatar.className = "answer-avatar";
  avatar.textContent = (answer.answered_by || "S").trim().charAt(0).toUpperCase();
  author.textContent = answer.answered_by || "Student";
  roleBadge.className = "note-role-badge";
  roleBadge.textContent = answer.author_role === "admin" ? "Admin" : "Student";
  time.textContent = formatTimestamp(answer.created_at);
  text.textContent = answer.answer_text || "";
  metadata.append(avatar, author, roleBadge);
  if (answer.is_verified) {
    const verifiedHeading = document.createElement("div");
    const verifiedBadge = document.createElement("span");
    verifiedHeading.className = "answer-verified-heading";
    verifiedHeading.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 1.5 17 4v5c0 4.2-2.8 7.4-7 9.5C5.8 16.4 3 13.2 3 9V4l7-2.5Z" fill="currentColor"/><path d="m6.8 9.8 2.1 2.1 4.5-4.7" stroke="#09251c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    verifiedBadge.className = "answer-verified-badge";
    verifiedBadge.textContent = "Admin Verified";
    verifiedHeading.appendChild(verifiedBadge);
    card.appendChild(verifiedHeading);
  }
  metadata.append(time);
  card.append(metadata, text);

  if (isAdmin && activeSession?.role?.toLowerCase() === "admin") {
    controls.className = "answer-admin-controls";
    const verifyButton = document.createElement("button");
    verifyButton.className = "answer-verify-button";
    verifyButton.type = "button";
    verifyButton.textContent = answer.is_verified ? "Unverify" : "Verify / Pin Answer";
    verifyButton.setAttribute("aria-pressed", String(Boolean(answer.is_verified)));
    verifyButton.addEventListener("click", async () => {
      verifyButton.disabled = true;
      try {
        await setAnswerVerified(answer.id, !answer.is_verified);
        await fetchAnswersForQuestion(answer.doubt_id);
      } catch (error) {
        console.error("Unable to update answer verification.", error);
        window.alert(error.message || "Unable to update answer verification.");
        verifyButton.disabled = false;
      }
    });
    controls.appendChild(verifyButton);
    card.appendChild(controls);
  }
  return card;
}

async function setAnswerVerified(answerId, isVerified) {
  if (!isAdmin || activeSession?.role?.toLowerCase() !== "admin" || !activeSession) {
    throw new Error("Only an administrator can verify or unverify replies.");
  }
  const { data: updated, error } = await supabaseClient.rpc("set_answer_verified", {
    p_division: activeSession.division,
    p_roll_number: String(activeSession.rollNo || activeSession.roll_number),
    p_access_code: String(activeSession.accessCode || activeSession.access_code),
    p_answer_id: String(answerId),
    p_is_verified: isVerified
  });
  if (error) throw error;
  if (!updated) throw new Error("The reply could not be found.");
}

async function fetchAnswersForQuestion(questionId) {
  const answersContainers = [...document.querySelectorAll(".answers-list")]
    .filter((container) => container.dataset.questionId === String(questionId));
  if (!answersContainers.length) return;

  const { data: answers, error } = await supabaseClient
    .from("answers")
    .select("*")
    .eq("doubt_id", questionId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Unable to load answers for question.", error);
    answersContainers.forEach((container) => {
      container.replaceChildren();
      const errorMessage = document.createElement("p");
      errorMessage.className = "answers-empty";
      errorMessage.textContent = "Replies could not be loaded. Please try again.";
      container.appendChild(errorMessage);
      const card = container.closest(".question-card");
      if (card) card.dataset.replyCount = "error";
    });
    applyQuestionFilters();
    return;
  }

  answers.sort((left, right) => {
    const verificationOrder = Number(Boolean(right.is_verified)) - Number(Boolean(left.is_verified));
    if (verificationOrder) return verificationOrder;
    return new Date(left.created_at).getTime() - new Date(right.created_at).getTime();
  });

  answersContainers.forEach((container) => {
    if (answers.length) {
      container.replaceChildren(...answers.map(renderAnswerCard));
    } else {
      const emptyState = document.createElement("p");
      emptyState.className = "answers-empty";
      emptyState.textContent = "No replies yet. You can add the first one below.";
      container.replaceChildren(emptyState);
    }
    const answerCount = container.closest(".question-card")?.querySelector(".answer-count");
    const questionCard = container.closest(".question-card");
    if (questionCard) {
      questionCard.dataset.replyCount = String(answers.length);
    }
    if (answerCount) {
      answerCount.textContent = answers.length
        ? `💬 ${answers.length}`
        : "💬 0";
    }
  });
  applyQuestionFilters();
}

async function postReply(questionId, replyInput, replyButton) {
  const answerText = replyInput?.value.trim();
  if (!answerText || !activeSession || !isLoggedIn) return;

  if (replyButton) replyButton.disabled = true;
  const { data: insertedAnswer, error } = await supabaseClient
    .from("answers")
    .insert({
      doubt_id: questionId,
      answer_text: answerText,
      answered_by: activeSession.name,
      author_role: isAdmin ? "admin" : "student",
      coin_owner_division: String(activeSession.division || "").trim(),
      coin_owner_roll_number: String(activeSession.roll_number || activeSession.rollNo || "").trim()
    })
    .select("id")
    .single();

  if (error) {
    console.error("Unable to post reply.", error);
    window.alert(error.message || "Unable to post reply.");
  } else {
    replyInput.value = "";
    const studentId = getCoinStudentId();
    if (studentId && insertedAnswer?.id) {
      void awardCoins(studentId, "answer", insertedAnswer.id).catch(handleCoinAwardError);
    }
    await fetchAnswersForQuestion(questionId);
  }
  if (replyButton) replyButton.disabled = false;
}

function renderReplySection(body, question) {
  const questionId = question.id;
  if (questionId === undefined || questionId === null) return;
  const threadHeader = document.createElement("div");
  const backButton = document.createElement("button");
  const threadTitle = document.createElement("strong");
  const answersList = document.createElement("div");
  const repliesHeading = document.createElement("h4");
  const replyForm = document.createElement("form");
  const replyInput = document.createElement("input");
  const replyButton = document.createElement("button");
  threadHeader.className = "question-thread-header";
  backButton.className = "question-thread-back";
  backButton.type = "button";
  backButton.textContent = "< Back";
  threadTitle.textContent = "Doubt Thread";
  threadHeader.append(backButton, threadTitle);
  backButton.addEventListener("click", () => {
    const summary = body.closest(".question-card")?.querySelector(".question-summary");
    if (!summary) return;
    toggleQuestionThread(summary);
    summary.focus();
  });
  answersList.className = "answers-list";
  answersList.dataset.questionId = String(questionId);
  answersList.setAttribute("aria-live", "polite");
  repliesHeading.className = "replies-heading";
  repliesHeading.textContent = "Replies";
  const loadingMessage = document.createElement("p");
  loadingMessage.className = "answers-empty";
  loadingMessage.textContent = "Loading replies…";
  answersList.appendChild(loadingMessage);
  replyForm.className = "reply-form";
  replyInput.type = "text";
  replyInput.className = "reply-input";
  replyInput.placeholder = isLoggedIn ? "Write a reply..." : "Login to reply...";
  replyInput.required = true;
  replyInput.disabled = !isLoggedIn;
  replyButton.className = "reply-button reply-submit button button-outline";
  replyButton.type = "submit";
  replyButton.textContent = "➤";
  replyButton.setAttribute("aria-label", isLoggedIn ? "Send reply" : "Login to reply");
  replyButton.disabled = !isLoggedIn;
  replyButton.title = isLoggedIn ? "Post a reply" : "Log in to participate.";

  replyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!isLoggedIn) {
      window.alert("Please log in to participate.");
      return;
    }
    void postReply(questionId, replyInput, replyButton);
  });

  replyForm.append(replyInput, replyButton);
  body.append(threadHeader, repliesHeading, answersList, replyForm);
}

