import { MAX_PDF_SIZE, SUBJECTS } from "../lib/constants.js";
import { baseClient } from "../lib/supabase.js";
import { awardCoins } from "../lib/coins.js";
import { escapeHtml, icon, setStatus, formatDate, showToast, confirmDialog } from "../ui/dom.js";
import {
  getClient,
  getRollNumber,
  getSession,
  isAdmin,
  isLoggedIn,
  isStudent,
  trackFocusActivity
} from "../ui/session.js";
import { recordNoteViewed } from "../ui/activity.js";
import { refreshWallet } from "../ui/wallet.js";

let notes = [];
let activeSubject = "All";
let searchTerm = "";
let uploadFormOpen = false;
let loadedOnce = false;

export function getNoteViewerUrl(fileUrl) {
  return `https://docs.google.com/viewer?url=${encodeURIComponent(String(fileUrl || ""))}&embedded=true`;
}

export function extractNoteStoragePath(fileUrl) {
  const match = String(fileUrl || "").match(/\/storage\/v1\/object\/(?:public|sign)\/notes-bucket\/([^?]+)/i);
  return match ? decodeURIComponent(match[1]) : "";
}

function getFilteredNotes() {
  const query = searchTerm.trim().toLowerCase();
  return notes.filter((note) => {
    if (activeSubject !== "All" && String(note.subject || "Other") !== activeSubject) return false;
    if (!query) return true;
    return (
      String(note.title || "").toLowerCase().includes(query)
      || String(note.subject || "").toLowerCase().includes(query)
      || String(note.uploaded_by || "").toLowerCase().includes(query)
    );
  });
}

export function renderNotesView(container) {
  const admin = isAdmin();
  const loggedIn = isLoggedIn();

  container.innerHTML = `
    <section class="page-section full-width-page notes-page" aria-labelledby="notes-page-title">
      <div class="page-header-row">
        <div>
          <span class="page-eyebrow">Class Library</span>
          <h1 id="notes-page-title" class="page-title">Study Notes</h1>
          <p class="page-desc">Lesson notes and PDFs shared by your teachers and classmates across every Class 9 subject.</p>
        </div>
        <div class="page-header-actions">
          <button type="button" class="btn btn-outline btn-small" id="notes-refresh-btn">${icon("refresh", 16)}<span>Refresh</span></button>
        </div>
      </div>

      <div class="upload-note-card">
        <button type="button" class="ask-card-toggle" id="note-upload-toggle" aria-expanded="${String(uploadFormOpen)}" aria-controls="note-upload-panel">
          <span class="ask-card-toggle-left">${icon("notes", 22)}<span>Upload Notes</span></span>
          <span class="ask-toggle-hint">${uploadFormOpen ? "Hide form" : loggedIn ? "PDF up to 10 MB" : "Sign in to upload"}</span>
        </button>
        <form id="note-upload-form" class="stack-form ask-form-body" ${uploadFormOpen ? "" : "hidden"}>
          <div class="form-grid-2">
            <div class="field-group">
              <label for="note-title-input">Note title</label>
              <input type="text" id="note-title-input" maxlength="180" required placeholder="e.g. Lesson 9 - उजाड उघडे माळरानही" />
            </div>
            <div class="field-group">
              <label for="note-subject-input">Subject</label>
              <select id="note-subject-input" required>
                <option value="">Choose a subject</option>
                ${SUBJECTS.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("")}
              </select>
            </div>
            <div class="field-group form-span-2">
              <label for="note-file-input">PDF file (maximum 10 MB)</label>
              <input type="file" id="note-file-input" accept="application/pdf,.pdf" required class="file-input" />
            </div>
          </div>
          <p id="note-upload-message" class="form-status" data-tone="neutral" hidden></p>
          <div class="form-actions-row">
            <button type="submit" class="btn btn-primary" id="note-upload-submit-btn">${icon("arrowRight", 17)}<span>Upload Note</span></button>
          </div>
        </form>
      </div>

      <div class="feed-toolbar">
        <div class="search-field">
          <span class="search-icon" aria-hidden="true">${icon("search", 19)}</span>
          <input type="search" id="note-search" class="search-input" placeholder="Search notes by title, subject, or uploader..." value="${escapeHtml(searchTerm)}" aria-label="Search notes" />
        </div>
        <div class="feed-toolbar-secondary">
          <button type="button" class="btn btn-quiet btn-small" id="reset-note-filters">Reset filters</button>
        </div>
      </div>

      <div id="note-subject-pills" class="filter-pills" role="group" aria-label="Filter notes by subject"></div>

      <div class="notes-count-row">
        <p id="notes-status" class="panel-status" data-tone="neutral">Loading notes...</p>
        <span id="notes-count-label" class="muted-text"></span>
      </div>

      <div id="notes-grid" class="notes-grid full-width-list" aria-live="polite"></div>
    </section>`;

  document.getElementById("note-upload-toggle")?.addEventListener("click", () => {
    if (!isLoggedIn()) {
      window.dispatchEvent(new CustomEvent("northstar:open-login"));
      return;
    }
    uploadFormOpen = !uploadFormOpen;
    const toggle = document.getElementById("note-upload-toggle");
    const form = document.getElementById("note-upload-form");
    toggle?.setAttribute("aria-expanded", String(uploadFormOpen));
    if (toggle) toggle.querySelector(".ask-toggle-hint").textContent = uploadFormOpen ? "Hide form" : "PDF up to 10 MB";
    if (form) form.hidden = !uploadFormOpen;
  });

  document.getElementById("note-upload-form")?.addEventListener("submit", handleNoteUpload);

  document.getElementById("note-search")?.addEventListener("input", (event) => {
    searchTerm = event.target.value || "";
    renderNotesList();
  });

  document.getElementById("note-subject-pills")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-note-subject]");
    if (!pill) return;
    activeSubject = pill.dataset.noteSubject || "All";
    renderNotesList();
  });

  document.getElementById("reset-note-filters")?.addEventListener("click", () => {
    activeSubject = "All";
    searchTerm = "";
    const input = document.getElementById("note-search");
    if (input) input.value = "";
    renderNotesList();
  });

  document.getElementById("notes-refresh-btn")?.addEventListener("click", () => void fetchNotes(true));

  document.getElementById("notes-grid")?.addEventListener("click", (event) => {
    const deleteBtn = event.target.closest("[data-delete-note]");
    if (deleteBtn) {
      event.preventDefault();
      const note = notes.find((item) => String(item.id) === String(deleteBtn.dataset.deleteNote));
      if (note) void handleDeleteNote(note, deleteBtn);
      return;
    }
    const openLink = event.target.closest("[data-open-note]");
    if (openLink) {
      const note = notes.find((item) => String(item.id) === String(openLink.dataset.openNote));
      if (note) handleNoteOpened(note);
    }
  });

  renderNotesList();
  void fetchNotes(false);
}

function handleNoteOpened(note) {
  recordNoteViewed(note);
  if (isStudent()) {
    trackFocusActivity("note");
    void awardCoins(getClient(), "note_open", String(note.id), { onRefresh: refreshWallet }).then((reward) => {
      if (reward.awarded) {
        showToast(`+${reward.amount || 2} coins for opening a study note!`, "success");
      }
    });
  }
}

async function fetchNotes(showLoading) {
  const statusEl = document.getElementById("notes-status");
  const refreshBtn = document.getElementById("notes-refresh-btn");
  if (refreshBtn) refreshBtn.disabled = true;
  if ((showLoading || !loadedOnce) && statusEl) {
    statusEl.hidden = false;
    statusEl.textContent = "Loading notes...";
    statusEl.dataset.tone = "neutral";
  }

  try {
    const { data, error } = await baseClient
      .from("notes")
      .select("id, title, file_url, uploaded_by, role, roll_number, subject, created_at")
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) throw error;
    notes = data || [];
    loadedOnce = true;
    if (statusEl) {
      statusEl.textContent = "";
      statusEl.hidden = true; // Hide "Loading notes..." once the query completes.
    }
  } catch (error) {
    console.error("Unable to load notes:", error);
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.dataset.tone = "error";
      statusEl.textContent = loadedOnce
        ? "Couldn't refresh notes. Showing the previously loaded notes."
        : "Notes could not be loaded right now. Please tap Refresh to try again.";
    }
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }

  renderNotesList();
}

function renderNotesList() {
  const pillsEl = document.getElementById("note-subject-pills");
  const gridEl = document.getElementById("notes-grid");
  const countLabel = document.getElementById("notes-count-label");
  if (!pillsEl || !gridEl) return;

  const present = new Set(notes.map((note) => String(note.subject || "Other").trim() || "Other"));
  const subjects = [
    "All",
    ...SUBJECTS.filter((s) => present.has(s)),
    ...[...present].filter((s) => !SUBJECTS.includes(s)).sort()
  ];

  pillsEl.innerHTML = subjects
    .map((subject) => {
      const active = subject === activeSubject;
      return `<button type="button" class="pill${active ? " is-active" : ""}" data-note-subject="${escapeHtml(subject)}" aria-pressed="${active}">${escapeHtml(subject)}</button>`;
    })
    .join("");

  const filtered = getFilteredNotes();
  if (countLabel) {
    countLabel.textContent = loadedOnce ? `${filtered.length} of ${notes.length} notes` : "";
  }

  if (!loadedOnce && !notes.length) {
    gridEl.innerHTML = `<div class="empty-card full-width-card"><p>Loading notes...</p></div>`;
    return;
  }

  if (!filtered.length) {
    gridEl.innerHTML = `<div class="empty-card full-width-card"><p>${notes.length ? "No notes match your search or subject filter." : "No study notes have been uploaded yet."}</p></div>`;
    return;
  }

  const admin = isAdmin();

  gridEl.innerHTML = filtered
    .map((note) => {
      const fileUrl = String(note.file_url || "").trim();
      const viewerUrl = getNoteViewerUrl(fileUrl);
      const roleLabel = String(note.role || "").toLowerCase() === "admin" ? "Teacher / Admin" : "Student";
      return `<article class="note-card">
        <div class="note-card-top">
          <span class="subject-badge">${escapeHtml(note.subject || "Other")}</span>
          <span class="note-date">${escapeHtml(formatDate(note.created_at))}</span>
        </div>
        <h3 class="note-title">${escapeHtml(note.title || "Untitled note")}</h3>
        <p class="note-meta">Shared by ${escapeHtml(note.uploaded_by || "Class 9")} · ${escapeHtml(roleLabel)}</p>
        <div class="note-card-actions">
          ${fileUrl
            ? `<a class="btn btn-primary note-open-btn" href="${escapeHtml(viewerUrl)}" target="_blank" rel="noopener" data-open-note="${escapeHtml(note.id)}">${icon("notes", 17)}<span>Open Note</span></a>
               <a class="btn btn-quiet btn-small note-direct-link" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener" data-open-note="${escapeHtml(note.id)}" aria-label="Open PDF directly in new tab">PDF ↗</a>`
            : `<span class="muted-text">File unavailable</span>`}
          ${admin
            ? `<button type="button" class="btn btn-danger-outline btn-small note-delete-btn" data-delete-note="${escapeHtml(note.id)}" aria-label="Delete ${escapeHtml(note.title || "note")}">Delete</button>`
            : ""}
        </div>
      </article>`;
    })
    .join("");
}

async function handleNoteUpload(event) {
  event.preventDefault();
  const messageEl = document.getElementById("note-upload-message");
  const submitBtn = document.getElementById("note-upload-submit-btn");

  if (!isLoggedIn() || !getSession()) {
    window.dispatchEvent(new CustomEvent("northstar:open-login"));
    return;
  }

  const title = document.getElementById("note-title-input")?.value.trim() || "";
  const subject = document.getElementById("note-subject-input")?.value || "";
  const fileInput = document.getElementById("note-file-input");
  const file = fileInput?.files?.[0] || null;

  if (!title || !subject || !file) {
    setStatus(messageEl, "Please enter a title, choose a subject, and select a PDF file.", "neutral");
    return;
  }

  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) {
    setStatus(messageEl, "Only PDF files can be uploaded as notes.", "error");
    return;
  }
  if (file.size > MAX_PDF_SIZE) {
    setStatus(messageEl, "This PDF is larger than 10 MB. Please upload a smaller file.", "error");
    return;
  }

  const session = getSession();
  const rollNo = String(getRollNumber());
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const storagePath = `${rollNo}/${Date.now()}-${safeName}`;

  submitBtn.disabled = true;
  setStatus(messageEl, "Uploading PDF to storage...", "neutral");

  try {
    const client = getClient();
    const { error: uploadError } = await client.storage
      .from("notes-bucket")
      .upload(storagePath, file, { contentType: "application/pdf", upsert: false });

    if (uploadError) throw uploadError;

    const { data: urlData } = client.storage.from("notes-bucket").getPublicUrl(storagePath);
    const fileUrl = urlData?.publicUrl || "";
    if (!fileUrl) throw new Error("Could not generate a link for the uploaded PDF.");

    setStatus(messageEl, "Saving note details...", "neutral");
    const { error: insertError } = await client.from("notes").insert({
      title,
      file_url: fileUrl,
      uploaded_by: session.name,
      role: session.role,
      roll_number: String(rollNo),
      subject
    });

    if (insertError) {
      await client.storage.from("notes-bucket").remove([storagePath]).catch(() => {});
      throw insertError;
    }

    setStatus(messageEl, "Note uploaded successfully.", "success");
    showToast("Note uploaded.", "success");
    document.getElementById("note-title-input").value = "";
    if (fileInput) fileInput.value = "";
    uploadFormOpen = false;
    const formEl = document.getElementById("note-upload-form");
    const toggleEl = document.getElementById("note-upload-toggle");
    if (formEl) formEl.hidden = true;
    if (toggleEl) {
      toggleEl.setAttribute("aria-expanded", "false");
      toggleEl.querySelector(".ask-toggle-hint").textContent = "PDF up to 10 MB";
    }
    await fetchNotes(false);
  } catch (error) {
    setStatus(messageEl, error?.message || "Could not upload the note. Please try again.", "error");
  } finally {
    submitBtn.disabled = false;
  }
}

async function handleDeleteNote(note, buttonEl) {
  if (!isAdmin()) return;
  const confirmed = await confirmDialog({
    title: "Delete this note?",
    message: `"${note.title || "Untitled note"}" and its PDF file will be permanently removed for everyone.`,
    confirmLabel: "Delete note",
    tone: "danger"
  });
  if (!confirmed) return;

  const statusEl = document.getElementById("notes-status");
  buttonEl.disabled = true;

  try {
    const client = getClient();
    const storagePath = extractNoteStoragePath(note.file_url);
    if (storagePath) {
      const { error: storageError } = await client.storage.from("notes-bucket").remove([storagePath]);
      if (storageError) console.warn("Note storage cleanup warning:", storageError);
    }

    const { error: deleteError } = await client.from("notes").delete().eq("id", note.id);
    if (deleteError) throw deleteError;

    notes = notes.filter((item) => String(item.id) !== String(note.id));
    setStatus(statusEl, "Note deleted.", "success");
    window.setTimeout(() => {
      if (statusEl && statusEl.textContent === "Note deleted.") {
        statusEl.hidden = true;
        statusEl.textContent = "";
      }
    }, 3500);
    showToast("Note deleted.", "success");
    renderNotesList();
  } catch (error) {
    showToast(error?.message || "This note could not be deleted.", "error");
    buttonEl.disabled = false;
  }
}
