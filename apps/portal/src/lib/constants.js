export const SUPABASE_REST_URL = "https://jscgedmfzdxpbtmokazf.supabase.co/rest/v1/";
export const SUPABASE_URL = SUPABASE_REST_URL;
export const SUPABASE_PROJECT_URL = "https://jscgedmfzdxpbtmokazf.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzY2dlZG1memR4cGJ0bW9rYXpmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkyMTYwNjAsImV4cCI6MjEwNDc5MjA2MH0.bGFzIlqtQYfByOC9dGNEihIhX-jfX72g7tZ8-wZeTeg";

export const APP_VERSION = "2.0-rebuild";
export const MAX_PDF_SIZE = 10 * 1024 * 1024;
export const DIVISIONS = ["Karma", "Shraddha"];
export const SUBJECTS = [
  "English",
  "Algebra",
  "Geometry",
  "Science I",
  "Science II",
  "Hindi",
  "Marathi",
  "History",
  "Political Science",
  "Geography",
  "Other"
];

export const STORAGE_KEYS = Object.freeze({
  session: "northstar_session",
  legacySession: "classPortal.activeSession",
  deviceToken: "classPortal.deviceToken",
  appearance: "northstar.appearance",
  focusActivity: "classPortal.studentFocusActivity",
  notesViewed: "northstar.profileNotesViewed.v2",
  pollVotes: "northstar.profilePollVotes.v1",
  notificationsEnabled: "northstar.profileNotificationsEnabled",
  notificationStatePrefix: "northstar.notificationCenter.rebuild.v1.",
  notificationPromptAnswered: "northstar.rebuild.notificationPromptAnswered",
  quizCache: "northstar.studentQuizzes.rebuild.v1"
});

export const ROUTES = Object.freeze([
  { path: "/", label: "Home", key: "home" },
  { path: "/quizzes", label: "Quizzes", key: "quizzes" },
  { path: "/qa", label: "Q&A", key: "qa" },
  { path: "/polls", label: "Polls", key: "polls" },
  { path: "/notes", label: "Notes", key: "notes" },
  { path: "/vault", label: "Vault", key: "vault" }
]);
