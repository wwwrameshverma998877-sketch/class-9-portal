async function performLogout() {
  const sessionToRelease = activeSession;
  if (sessionToRelease) await releaseActiveSession(sessionToRelease);
  if (sessionHeartbeat) clearInterval(sessionHeartbeat);
  if (portalNoticeRefreshTimer) clearInterval(portalNoticeRefreshTimer);
  sessionHeartbeat = null;
  portalNoticeRefreshTimer = null;
  activeSession = null;
  isAdmin = false;
  updateUIState(false);
  const sessionCleared = clearPersistedSession();
  loginForm.reset();
  showMessage(loginMessage, "");
  showWelcomePage();
  openLoginModal();
  if (!sessionCleared) {
    showMessage(loginMessage, "You are signed out, but saved sign-in data could not be fully cleared from this device.", true);
  }
}

if (logoutButton) {
  logoutButton.addEventListener("click", () => {
    void performLogout();
  });
}

if (floatingLogoutButton) {
  floatingLogoutButton.addEventListener("click", () => {
    void performLogout();
  });
}

document.getElementById("admin-code-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!isAdmin) {
    isAdmin = false;
    window.alert("Only Admin users can create access codes.");
    return;
  }
  const form = event.currentTarget;
  const generateButton = document.getElementById("generate-code");
  const formData = new FormData(form);
  const code = formData.get("code").trim().toUpperCase();
  const role = formData.get("role");
  const studentName = titleCaseName(formData.get("studentName"));
  const division = String(formData.get("division") || "").trim();
  const rollNo = formData.get("rollNo");
  generateButton.disabled = true;

  try {
    const { data: existingAccounts, error: lookupError } = await supabaseClient
      .from("Credentials")
      .select("roll_number")
      .eq("division", division)
      .eq("roll_number", rollNo)
      .limit(1);
    if (lookupError) throw lookupError;
    if (existingAccounts?.length) {
      showMessage(document.getElementById("admin-code-message"), "An account already exists for this division and roll number.", true);
      generateButton.disabled = false;
      return;
    }

    const { error: insertError } = await supabaseClient
      .from("Credentials")
      .insert({ access_code: code, role, student_name: studentName, division, roll_number: rollNo });

    if (insertError) throw insertError;

    form.reset();
    showMessage(document.getElementById("admin-code-message"), "Access code created.");
    await renderCodes();
    generateButton.textContent = "Created";
    setTimeout(() => {
      generateButton.textContent = "Create code";
      generateButton.disabled = false;
    }, 1400);
  } catch (error) {
    console.error("Unable to create account credentials.", error);
    const message = error.code === "23505"
      ? "An account already exists for this division and roll number."
      : error.message || "Unable to create code.";
    showMessage(document.getElementById("admin-code-message"), message, true);
    generateButton.disabled = false;
  }
});

document.getElementById("question-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!isLoggedIn || !activeSession) {
    window.alert("Please log in to participate.");
    return;
  }

  const normalizedRole = String(activeSession.role || "").toLowerCase();
  if (normalizedRole === "admin") {
    window.alert("Admin accounts cannot post student questions.");
    return;
  }

  const form = event.currentTarget;
  const submitButton = form.querySelector("button[type='submit']");
  const subject = document.getElementById("question-subject").value;
  const questionText = document.getElementById("question-text").value.trim();
  if (!subject || !questionText) {
    showMessage(document.getElementById("question-message"), "Please choose a subject and write your question.", true);
    return;
  }
  submitButton.disabled = true;

  const { data: insertedQuestion, error } = await supabaseClient
    .from("questions")
    .insert({
      author_name: activeSession.name,
      standard: getRollNo(activeSession),
      subject,
      question_text: questionText,
      coin_owner_division: String(activeSession.division || "").trim(),
      coin_owner_roll_number: String(activeSession.roll_number || activeSession.rollNo || "").trim()
    })
    .select("id")
    .single();

  if (error) {
    console.error("Unable to submit question.", error);
    showMessage(document.getElementById("question-message"), error.message || "Unable to submit question.", true);
  } else {
    trackStudentActivity("question");
    const studentId = getCoinStudentId();
    if (studentId && insertedQuestion?.id) {
      void awardCoins(studentId, "question", insertedQuestion.id).catch(handleCoinAwardError);
    }
    form.reset();
    showMessage(document.getElementById("question-message"), "Your question is now in the feed.");
    await fetchQuestions();
    const askDoubtToggle = document.getElementById("ask-doubt-toggle");
    if (askDoubtToggle?.getAttribute("aria-expanded") === "true") askDoubtToggle.click();
  }
  submitButton.disabled = false;
});

async function uploadPdfWithProgress(file, filePath) {
  if (noteUploadCancelRequested) {
    const canceledError = new Error("Upload canceled.");
    canceledError.name = "AbortError";
    throw canceledError;
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    activeNoteUploadXhr = xhr;
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    xhr.open("POST", `${SUPABASE_PROJECT_URL}/storage/v1/object/notes-bucket/${encodedPath}`);
    xhr.setRequestHeader("apikey", SUPABASE_ANON_KEY);
    xhr.setRequestHeader("Authorization", `Bearer ${SUPABASE_ANON_KEY}`);
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("x-upsert", "false");

    xhr.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round((event.loaded / event.total) * 100);
      document.getElementById("upload-progress").value = percent;
      document.getElementById("upload-progress-label").textContent = `${percent}%`;
    });

    xhr.onload = () => {
      activeNoteUploadXhr = null;
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = xhr.statusText || "Storage upload failed.";
      try {
        message = JSON.parse(xhr.responseText).message || message;
      } catch (error) {
        // Keep the HTTP status message when the response is not JSON.
      }
      reject(new Error(message));
    };
    xhr.onerror = () => {
      activeNoteUploadXhr = null;
      reject(new Error("Network error during PDF upload."));
    };
    xhr.onabort = () => {
      activeNoteUploadXhr = null;
      const error = new Error("Upload canceled.");
      error.name = "AbortError";
      reject(error);
    };
    xhr.send(file);
  });
}

document.getElementById("cancel-upload-button").addEventListener("click", () => {
  noteUploadCancelRequested = true;
  if (activeNoteUploadXhr) activeNoteUploadXhr.abort();
});

document.getElementById("note-file-input").addEventListener("change", (event) => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  if (file.type !== "application/pdf") {
    window.alert("Please select a PDF file only.");
    event.currentTarget.value = "";
    return;
  }
  if (file.size > MAX_PDF_SIZE) {
    window.alert("File size exceeds the 10 MB limit. Please upload a smaller PDF.");
    event.currentTarget.value = "";
  }
});

document.getElementById("upload-notes-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!isLoggedIn) {
    window.alert("Please log in to participate.");
    return;
  }

  const form = event.currentTarget;
  const uploadButton = form.querySelector("button[type='submit']");
  const title = document.getElementById("note-title-input").value.trim();
  const subject = document.getElementById("note-category-input").value;
  const file = document.getElementById("note-file-input").files[0];
  const uploaderRole = isAdmin ? "admin" : "student";
  const uploaderName = activeSession?.name || "Student";
  const uploaderId = activeSession?.rollNo || "student";

  if (!file || file.type !== "application/pdf") {
    window.alert("Please select a PDF file only.");
    return;
  }
  if (!subject) {
    window.alert("Choose a subject for this note.");
    document.getElementById("note-category-input").focus();
    return;
  }
  if (file.size > MAX_PDF_SIZE) {
    window.alert("File size exceeds the 10 MB limit. Please upload a smaller PDF.");
    document.getElementById("note-file-input").value = "";
    return;
  }

  uploadButton.disabled = true;
  showMessage(document.getElementById("upload-message"), "Uploading note...");
  const progressContainer = document.getElementById("upload-progress-container");
  const progress = document.getElementById("upload-progress");
  const progressLabel = document.getElementById("upload-progress-label");
  const cancelButton = document.getElementById("cancel-upload-button");
  progress.value = 0;
  progressLabel.textContent = "0%";
  progressContainer.hidden = false;
  cancelButton.hidden = false;
  noteUploadCancelRequested = false;
  try {
    const filePath = `${uploaderId || "student"}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
    try {
      await uploadPdfWithProgress(file, filePath);
      progressContainer.hidden = true;
      cancelButton.hidden = true;
    } catch (error) {
      if (error.name === "AbortError") {
        window.alert("Upload canceled.");
        return;
      }
      console.error("Storage Upload Error:", error);
      window.alert(`Storage Upload Error: ${error.message}`);
      return;
    }
    const { data: publicUrlData } = supabaseClient.storage.from("notes-bucket").getPublicUrl(filePath);
    const fileUrl = publicUrlData.publicUrl;

    let insertedNote = null;
    try {
      const notePayload = {
        title: String(title || "Untitled note").trim(),
        file_url: String(fileUrl || "").trim(),
        uploaded_by: String(activeSession?.name || activeSession?.roll_number || activeSession?.rollNo || "anonymous").trim(),
        role: String(activeSession?.role || uploaderRole || "student").trim() || "student",
        roll_number: String(activeSession?.roll_number || activeSession?.rollNo || uploaderId || "anonymous").trim(),
        subject: String(subject || "General").trim() || "General"
      };

      const hasRequiredNoteValues = notePayload.title && notePayload.file_url && notePayload.uploaded_by && notePayload.roll_number && notePayload.subject;
      if (!hasRequiredNoteValues) {
        throw new Error("Missing required note fields before insert: title, file_url, uploaded_by, roll_number, subject.");
      }

      const { data, error: insertError } = await supabaseClient
        .from("notes")
        .insert(notePayload)
        .select();
      if (insertError) {
        console.error("Note insert error payload:", insertError);
        window.alert(`Database Error: ${insertError.message}`);
        return;
      }
      insertedNote = data?.[0] || null;
    } catch (error) {
      console.error("Database Error:", error);
      window.alert(`Database Error: ${error.message}`);
      return;
    }

    if (insertedNote) {
      trackStudentActivity("note");
      const enrichedNote = {
        ...insertedNote,
        uploaded_by: uploaderName
      };
      allNotes = [enrichedNote, ...allNotes];
      renderNotes();
    }

    form.reset();
    document.getElementById("note-file-input").value = "";
    document.getElementById("note-category-input").value = "";
    document.getElementById("note-file-input").hidden = false;
    showMessage(document.getElementById("upload-message"), "Note uploaded successfully.");
    await fetchNotes();
  } catch (error) {
    console.error("Unable to upload note.", error);
    showMessage(document.getElementById("upload-message"), error.message || "Unable to upload note.", true);
  } finally {
    uploadButton.disabled = false;
    progress.value = 0;
    progressLabel.textContent = "0%";
    progressContainer.hidden = true;
    cancelButton.hidden = true;
    activeNoteUploadXhr = null;
    noteUploadCancelRequested = false;
  }
});

const noteFileInput = document.getElementById("note-file-input");

document.getElementById("portal-notice-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.getElementById("portal-notice-admin-message");
  const submitButton = document.getElementById("save-portal-notice");
  if (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin") {
    showMessage(message, "Only an administrator can manage portal notices.", true);
    return;
  }

  const noticeText = document.getElementById("portal-notice-input").value.trim();
  const dateValue = document.getElementById("portal-notice-date").value;
  const targetDate = dateValue ? new Date(dateValue) : null;
  if (!noticeText) {
    showMessage(message, "Enter notice text before publishing.", true);
    return;
  }
  if (targetDate && Number.isNaN(targetDate.getTime())) {
    showMessage(message, "Enter a valid target date and time.", true);
    return;
  }

  submitButton.disabled = true;
  try {
    const result = await persistPortalNotice({
      isActive: true,
      noticeText,
      targetAt: targetDate ? targetDate.toISOString() : null
    });
    form.reset();
    showMessage(message, result.pendingSync
      ? "Notice saved on this device. It will sync to everyone when you reconnect."
      : "Notice published.");
  } catch (error) {
    console.error("Unable to publish portal notice.", error);
    showMessage(message, error.message || "Unable to publish notice.", true);
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById("portal-notice-admin-list").addEventListener("click", async (event) => {
  const removeButton = event.target.closest("[data-notice-remove]");
  if (!removeButton) return;
  const message = document.getElementById("portal-notice-admin-message");
  if (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin") {
    showMessage(message, "Only an administrator can manage portal notices.", true);
    return;
  }
  if (!window.confirm("Delete this notice?")) return;

  removeButton.disabled = true;
  try {
    const result = await persistPortalNotice({ noticeId: removeButton.dataset.noticeRemove || null, isActive: false });
    showMessage(message, result.pendingSync
      ? "Notice deleted on this device. The change will sync when you reconnect."
      : "Notice deleted.");
  } catch (error) {
    console.error("Unable to remove portal notice.", error);
    showMessage(message, error.message || "Unable to remove notice.", true);
  } finally {
    removeButton.disabled = false;
  }
});

document.getElementById("clear-portal-notice").addEventListener("click", async (event) => {
  const clearButton = event.currentTarget;
  const message = document.getElementById("portal-notice-admin-message");
  if (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin") {
    showMessage(message, "Only an administrator can manage portal notices.", true);
    return;
  }
  if (!window.confirm("Clear all active portal notices?")) return;

  clearButton.disabled = true;
  try {
    const activeNotices = getActivePortalNotices(readPortalNoticeCache());
    const pending = readPendingPortalNotices();
    const targets = new Set([
      ...activeNotices.map((notice) => notice.notice_id).filter(Boolean),
      ...pending.filter((item) => item.isActive).map((item) => item.noticeId).filter(Boolean)
    ]);
    let pendingSync = false;
    for (const noticeId of targets) {
      const result = await persistPortalNotice({ noticeId, isActive: false });
      pendingSync = pendingSync || result.pendingSync;
    }
    if (!targets.size) {
      writePortalNoticeCache([]);
      renderPortalNotices([]);
      renderAdminPortalNoticeList([]);
    }
    document.getElementById("portal-notice-form").reset();
    showMessage(message, pendingSync
      ? "Notices cleared on this device. The change will sync when you reconnect."
      : "Active notices cleared.");
  } catch (error) {
    console.error("Unable to clear portal notices.", error);
    showMessage(message, error.message || "Unable to clear notices.", true);
  } finally {
    clearButton.disabled = false;
  }
});

populateSubjectOptions();

document.getElementById("question-subject-filter").addEventListener("change", (event) => {
  activeSubject = event.target.value;
  document.querySelectorAll(".subject-filter-pill").forEach((pill) => {
    const isActive = pill.dataset.subjectFilter === activeSubject;
    pill.classList.toggle("is-active", isActive);
    pill.setAttribute("aria-pressed", String(isActive));
  });
  applyQuestionFilters();
});

document.getElementById("question-subject-pills").addEventListener("click", (event) => {
  const pill = event.target.closest("[data-subject-filter]");
  if (!pill) return;
  const subjectFilter = document.getElementById("question-subject-filter");
  subjectFilter.value = pill.dataset.subjectFilter;
  subjectFilter.dispatchEvent(new Event("change", { bubbles: true }));
});

document.getElementById("notes-search").addEventListener("input", (event) => {
  activeNotesSearch = event.target.value;
  renderNotes();
});

document.getElementById("notes-subject-filters").addEventListener("click", (event) => {
  const chip = event.target.closest("[data-notes-subject]");
  if (!chip) return;
  activeNotesSubject = chip.dataset.notesSubject || "All";
  renderNotes();
});

document.getElementById("reset-notes-filters").addEventListener("click", () => {
  activeNotesSearch = "";
  activeNotesSubject = "All";
  document.getElementById("notes-search").value = "";
  renderNotes();
});

document.getElementById("question-search").addEventListener("input", (event) => {
  searchTerm = event.target.value;
  applyQuestionFilters();
});

document.getElementById("unanswered-only-filter").addEventListener("change", (event) => {
  unansweredOnly = event.target.checked;
  applyQuestionFilters();
});

document.getElementById("reset-question-filters").addEventListener("click", () => {
  activeSubject = "All";
  searchTerm = "";
  unansweredOnly = false;
  document.getElementById("question-subject-filter").value = "All";
  document.getElementById("question-search").value = "";
  document.getElementById("unanswered-only-filter").checked = false;
  document.querySelectorAll(".subject-filter-pill").forEach((pill) => {
    const isActive = pill.dataset.subjectFilter === "All";
    pill.classList.toggle("is-active", isActive);
    pill.setAttribute("aria-pressed", String(isActive));
  });
  applyQuestionFilters();
});

