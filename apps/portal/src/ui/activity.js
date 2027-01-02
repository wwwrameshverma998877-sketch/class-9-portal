import { STORAGE_KEYS } from "../lib/constants.js";
import { getStudentIdentity } from "./session.js";

function readMap() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.notesViewed);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map) {
  try {
    localStorage.setItem(STORAGE_KEYS.notesViewed, JSON.stringify(map));
  } catch {
    // Ignore storage failures.
  }
}

export function recordNoteViewed(note) {
  const identity = getStudentIdentity();
  if (!identity || !note?.id) return;
  const map = readMap();
  const list = Array.isArray(map[identity.studentId]) ? map[identity.studentId] : [];
  const filtered = list.filter((entry) => String(entry.id) !== String(note.id));
  map[identity.studentId] = [
    {
      id: note.id,
      title: String(note.title || "Untitled note"),
      subject: String(note.subject || ""),
      viewedAt: new Date().toISOString()
    },
    ...filtered
  ].slice(0, 100);
  writeMap(map);
}

export function getViewedNotes() {
  const identity = getStudentIdentity();
  if (!identity) return [];
  const list = readMap()[identity.studentId];
  return Array.isArray(list) ? list : [];
}
