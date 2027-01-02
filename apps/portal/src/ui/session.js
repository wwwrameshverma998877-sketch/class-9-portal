import { STORAGE_KEYS } from "../lib/constants.js";
import { baseClient, createSessionClient } from "../lib/supabase.js";
import { calculateActivityFocusScore } from "../lib/focus.js";

let currentSession = null;
const listeners = new Set();

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

export function getDeviceToken() {
  let token = readStorage(STORAGE_KEYS.deviceToken);
  if (!token) {
    const bytes = new Uint8Array(32);
    if (globalThis.crypto?.getRandomValues) {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    token = `token_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    writeStorage(STORAGE_KEYS.deviceToken, token);
  }
  return token;
}

export function normalizeSession(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rollNumber = String(raw.roll_number ?? raw.rollNo ?? "").trim();
  const division = String(raw.division || "").trim();
  const accessCode = String(raw.access_code ?? raw.accessCode ?? "").trim().toUpperCase();
  const deviceToken = String(raw.device_token ?? raw.deviceToken ?? getDeviceToken()).trim();
  if (!rollNumber || !division || !accessCode || !deviceToken) return null;

  return {
    name: String(raw.name || raw.student_name || `Student ${rollNumber}`).trim(),
    role: String(raw.role || "student").trim(),
    division,
    roll_number: rollNumber,
    rollNo: rollNumber,
    access_code: accessCode,
    accessCode,
    device_token: deviceToken,
    deviceToken
  };
}

export function getSession() {
  return currentSession;
}

export function isLoggedIn() {
  return Boolean(currentSession);
}

export function isAdmin() {
  return String(currentSession?.role || "").trim().toLowerCase() === "admin";
}

export function isStudent() {
  return String(currentSession?.role || "").trim().toLowerCase() === "student";
}

export function getRollNumber(session = currentSession) {
  return String(session?.roll_number || session?.rollNo || "").trim();
}

export function getClient() {
  return currentSession ? createSessionClient(currentSession) : baseClient;
}

export function getStudentIdentity() {
  if (!currentSession) return null;
  const division = String(currentSession.division || "").trim();
  const rollNumber = getRollNumber();
  if (!division || !rollNumber || rollNumber === "-") return null;
  return {
    division,
    rollNumber,
    studentId: `${division}:${rollNumber}`
  };
}

export function onSessionChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitSessionChange() {
  for (const listener of listeners) {
    try {
      listener(currentSession);
    } catch (error) {
      console.error("Session listener failed:", error);
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("northstar:session-changed", { detail: { session: currentSession } }));
  }
}

function persistSession(session) {
  writeStorage(STORAGE_KEYS.session, JSON.stringify(session));
  writeStorage(STORAGE_KEYS.legacySession, JSON.stringify(session));
}

export function clearPersistedSession() {
  removeStorage(STORAGE_KEYS.session);
  removeStorage(STORAGE_KEYS.legacySession);
}

function readPersistedSession() {
  for (const key of [STORAGE_KEYS.session, STORAGE_KEYS.legacySession]) {
    const raw = readStorage(key);
    if (!raw) continue;
    try {
      const session = normalizeSession(JSON.parse(raw));
      if (session) return session;
    } catch {
      // Try the next storage key.
    }
  }
  return null;
}

export async function loginWithCredentials({ division, rollNo, accessCode }) {
  const cleanDivision = String(division || "").trim();
  const cleanRoll = String(rollNo || "").trim();
  const cleanCode = String(accessCode || "").trim().toUpperCase();
  if (!cleanDivision || !cleanRoll || !cleanCode) {
    return { ok: false, message: "Please select your division and enter your roll number and access code." };
  }

  const deviceToken = getDeviceToken();
  const { data: claim, error } = await baseClient.rpc("claim_credentials_session", {
    p_division: cleanDivision,
    p_roll_number: cleanRoll,
    p_access_code: cleanCode,
    p_device_token: deviceToken
  });

  if (error) {
    return { ok: false, message: error.message || "Sign-in is unavailable right now. Please try again." };
  }

  const status = claim?.status;
  if (status === "not_found") {
    return { ok: false, message: "We couldn't find a matching account. Check your division, roll number, and access code." };
  }
  if (status === "limit_reached") {
    return {
      ok: false,
      message: "This account is already active on two devices. Sign out on another device and try again."
    };
  }
  if (status !== "claimed") {
    return { ok: false, message: "Incorrect access code. Please check your code and try again." };
  }

  const session = normalizeSession({
    name: claim.name || claim.student_name || `Student ${cleanRoll}`,
    role: claim.role || "student",
    division: claim.division || cleanDivision,
    roll_number: claim.roll_number || cleanRoll,
    access_code: claim.access_code || cleanCode,
    device_token: deviceToken
  });

  if (!session) {
    return { ok: false, message: "The server returned an incomplete session. Please try again." };
  }

  currentSession = session;
  persistSession(session);
  trackFocusActivity("login");
  emitSessionChange();
  return { ok: true, session };
}

export async function logoutSession() {
  const session = currentSession;
  currentSession = null;
  clearPersistedSession();

  if (session) {
    try {
      await baseClient.rpc("release_credentials_session", {
        p_division: session.division,
        p_roll_number: String(session.roll_number),
        p_access_code: session.access_code,
        p_device_token: session.device_token
      });
    } catch (error) {
      console.warn("Session release request failed:", error);
    }
  }

  emitSessionChange();
}

export function restoreSession() {
  const saved = readPersistedSession();
  if (!saved) return null;
  currentSession = saved;
  emitSessionChange();

  // Re-verify the device session token in the background without blocking the UI.
  const token = getDeviceToken();
  if (saved.device_token === token) {
    baseClient
      .rpc("claim_credentials_session", {
        p_division: saved.division,
        p_roll_number: String(saved.roll_number),
        p_access_code: saved.access_code,
        p_device_token: token
      })
      .then(({ data, error }) => {
        if (error || !data || currentSession?.roll_number !== saved.roll_number) return;
        if (data.status === "not_found" || data.status === "invalid") {
          currentSession = null;
          clearPersistedSession();
          emitSessionChange();
        }
      })
      .catch(() => {});
  }

  return currentSession;
}

const FOCUS_TYPES = new Set(["login", "note", "question", "answer", "vote"]);

function readFocusMap() {
  try {
    const raw = readStorage(STORAGE_KEYS.focusActivity);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function focusKey() {
  const identity = getStudentIdentity();
  return identity ? identity.studentId : "";
}

export function trackFocusActivity(type) {
  const key = focusKey();
  if (!key || !FOCUS_TYPES.has(type)) return;
  const map = readFocusMap();
  const today = new Date().toISOString().slice(0, 10);
  const entry = map[key] || {
    dailyLogins: 0,
    notes: 0,
    questions: 0,
    answers: 0,
    votes: 0,
    lastLoginDate: ""
  };
  if (type === "login") {
    if (entry.lastLoginDate !== today) entry.dailyLogins = Number(entry.dailyLogins || 0) + 1;
    entry.lastLoginDate = today;
  } else if (type === "note") entry.notes = Number(entry.notes || 0) + 1;
  else if (type === "question") entry.questions = Number(entry.questions || 0) + 1;
  else if (type === "answer") entry.answers = Number(entry.answers || 0) + 1;
  else if (type === "vote") entry.votes = Number(entry.votes || 0) + 1;
  map[key] = entry;
  writeStorage(STORAGE_KEYS.focusActivity, JSON.stringify(map));
  window.dispatchEvent(new CustomEvent("northstar:focus-changed"));
}

export function getFocusActivity() {
  const key = focusKey();
  if (!key) return null;
  return readFocusMap()[key] || null;
}

export function getActivityFocusScore() {
  const activity = getFocusActivity();
  if (!activity) return null;
  return calculateActivityFocusScore(activity);
}
