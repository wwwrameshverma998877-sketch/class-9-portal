async function resolveUploaderName(note) {
  const directName = note.uploaded_by || note.uploader_name || note.student_name || note.author_name || "";
  if (directName) return directName;

  const rollNumber = note.roll_number || note.rollNo;
  if (!rollNumber || String(rollNumber).trim() === "" || String(rollNumber).toLowerCase() === "admin") return "Portal member";

  const { data, error } = await supabaseClient
    .from("Credentials")
    .select("student_name")
    .eq("roll_number", rollNumber)
    .maybeSingle();

  if (error) {
    console.error("Unable to resolve note uploader name.", error);
    return "Portal member";
  }

  return data?.student_name || "Portal member";
}

function canDeleteNote() {
  return Boolean(
    isLoggedIn
    && isAdmin
    && String(activeSession?.role || "").toLowerCase() === "admin"
  );
}

function createAdminNotesClient() {
  if (!canDeleteNote()) return null;
  const division = String(activeSession.division || "").trim();
  const rollNumber = String(activeSession.roll_number || activeSession.rollNo || "").trim();
  const deviceToken = String(activeSession.deviceToken || activeSession.device_token || "").trim();
  if (!division || !rollNumber || !deviceToken) return null;

  return supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    },
    global: {
      headers: {
        "x-northstar-division": division,
        "x-northstar-roll-number": rollNumber,
        "x-northstar-device-token": deviceToken
      }
    }
  });
}

function renderNoteCard(note) {
  const card = document.createElement("article");
  const icon = document.createElement("span");
  const content = document.createElement("div");
  const title = document.createElement("h4");
  const metadata = document.createElement("div");
  const uploader = document.createElement("span");
  const roleBadge = document.createElement("span");
  const actions = document.createElement("div");
  const link = document.createElement("a");
  const deleteButton = document.createElement("button");

  card.className = "note-card";
  icon.className = "note-card-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M6 3.75h8l4.25 4.3v12.2H6a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M14 4v4.5h4.5M8 12h8M8 15.5h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  content.className = "note-card-content";
  title.textContent = note.title || "Untitled note";
  metadata.className = "note-card-meta";
  const uploaderName = note.uploaded_by || note.uploader_name || note.student_name || note.author_name || note.roll_number || "Portal member";
  uploader.textContent = `Uploaded by: ${uploaderName}`;
  roleBadge.className = "note-role-badge";
  const isAdminUploader = String(note.role || "student").toLowerCase() === "admin";
  roleBadge.textContent = isAdminUploader ? "Admin" : "Student";
  if (isAdminUploader) roleBadge.classList.add("note-admin-badge");
  metadata.append(uploader, roleBadge);
  if (note.subject) {
    const subjectBadge = document.createElement("span");
    subjectBadge.className = "note-role-badge note-subject-badge";
    subjectBadge.textContent = note.subject;
    metadata.append(subjectBadge);
  }
  actions.className = "note-card-actions";
  link.className = "note-card-link";
  link.dataset.noteId = String(note.id ?? note.note_id ?? "");
  link.dataset.noteTitle = String(note.title || "Untitled note");
  link.href = `https://docs.google.com/viewer?url=${encodeURIComponent(note.file_url)}&embedded=true`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "View PDF";
  const linkArrow = document.createElement("span");
  linkArrow.setAttribute("aria-hidden", "true");
  linkArrow.textContent = " \u2192";
  link.appendChild(linkArrow);
  deleteButton.className = "button button-outline delete-note-button";
  deleteButton.type = "button";
  deleteButton.setAttribute("aria-label", "Delete note");
  const deleteIcon = document.createElement("span");
  deleteIcon.className = "delete-note-icon";
  deleteIcon.setAttribute("aria-hidden", "true");
  deleteIcon.innerHTML = '<svg viewBox="0 0 20 20" fill="none"><path d="M3.5 5.5h13M8 5.5V3.7h4v1.8m-6.5 0 .8 10.8h7.4l.8-10.8M8.2 8.3v5.3m3.6-5.3v5.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const deleteLabel = document.createElement("span");
  deleteLabel.textContent = "Delete";
  deleteButton.append(deleteIcon, deleteLabel);
  const canDelete = canDeleteNote();
  if (canDelete) {
    deleteButton.title = "Delete this note";
    deleteButton.addEventListener("click", () => void deleteNote(note, card));
  }
  content.append(title, metadata);
  actions.append(link);
  if (canDelete) actions.append(deleteButton);
  card.append(icon, content, actions);
  return card;
}

function getNotesStoragePath(fileUrl) {
  try {
    const pathname = new URL(fileUrl).pathname;
    const match = pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/notes-bucket\/(.+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch (error) {
    return null;
  }
}

async function deleteNote(note, card) {
  const adminNotesClient = createAdminNotesClient();
  if (!adminNotesClient) {
    window.alert("Only an administrator can delete notes.");
    return;
  }
  if (!window.confirm("Are you sure you want to delete this note?")) return;

  const deleteButton = card.querySelector(".delete-note-button");
  deleteButton.disabled = true;
  try {
    const storagePath = getNotesStoragePath(note.file_url);
    if (storagePath) {
      const { error: storageError } = await supabaseClient.storage
        .from("notes-bucket")
        .remove([storagePath]);
      if (storageError) throw storageError;
    }

    const { error: databaseError } = await adminNotesClient
      .from("notes")
      .delete()
      .eq("id", note.id);
    if (databaseError) throw databaseError;

    card.remove();
    updateNotesCount();
  } catch (error) {
    console.error("Unable to delete note.", error);
    window.alert(error.message || "Unable to delete note.");
    deleteButton.disabled = false;
  }
}

async function fetchNotes() {
  const notesContainer = document.getElementById("notes-list-container");
  if (!notesContainer) return;

  const { data: notes, error } = await supabaseClient
    .from("notes")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    notesContainer.replaceChildren();
    showMessage(document.getElementById("upload-message"), "Unable to load notes.", true);
    return;
  }

  const enrichedNotes = await Promise.all(notes.map(async (note) => {
    const resolvedName = await resolveUploaderName(note);
    return { ...note, uploaded_by: note.uploaded_by || resolvedName };
  }));

  allNotes = enrichedNotes;
  renderNotes();
}

