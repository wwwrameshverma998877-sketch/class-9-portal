const SUPABASE_URL = "https://jscgedmfzdxpbtmokazf.supabase.co/rest/v1/";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzY2dlZG1memR4cGJ0bW9rYXpmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkyMTYwNjAsImV4cCI6MjEwNDc5MjA2MH0.bGFzIlqtQYfByOC9dGNEihIhX-jfX72g7tZ8-wZeTeg";
const SUPABASE_PROJECT_URL = SUPABASE_URL.replace(/\/rest\/v1\/?$/, "");
const supabaseClient = supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY);
const MAX_PDF_SIZE = 10 * 1024 * 1024;
const APP_VERSION = "2.0";
const SUBJECTS = ["English", "Algebra", "Geometry", "Science I", "Science II", "Hindi", "Marathi", "History", "Political Science", "Geography", "Other"];
const QUIZ_CACHE_KEY = "northstar.studentQuizzes.v1";
let activeSession = null;
let isLoggedIn = false;
let isAdmin = false;
let allQuestions = [];
let allNotes = [];
let activeSubject = "All";
let activeNotesSubject = "All";
let activeNotesSearch = "";
let searchTerm = "";
let unansweredOnly = false;
let initPromise = null;
let notesListObserver = null;
let activeNoteUploadXhr = null;
let noteUploadCancelRequested = false;
let sessionHeartbeat = null;
let portalNoticeRefreshTimer = null;
let studentQuizzes = [];
let activeQuizSubject = "All";
let activeQuiz = null;
let activeQuizQuestionIndex = 0;
let activeQuizSelections = [];
let quizFeedRequestPending = false;
let quizFeedStatusMessage = "";
let quizFeedStatusIsError = false;

const loginModal = document.getElementById("login-modal");
const welcomePage = document.getElementById("welcome-page");
const appView = document.getElementById("app-view");
const loginForm = document.getElementById("login-form");
const changeNameModal = document.getElementById("change-name-modal");
const changeNameForm = document.getElementById("change-name-form");
const loginMessage = document.getElementById("login-message");
const adminPanel = document.querySelector(".admin-panel");
const questionSection = document.querySelector(".ask-section");

function syncUploadSourceUI() {
  const fileInput = document.getElementById("note-file-input");
  if (!fileInput) return;
  fileInput.disabled = !isLoggedIn;
  fileInput.required = true;
}

const FOCUS_ACTIVITY_KEY = "classPortal.studentFocusActivity";
const PROFILE_NOTES_VIEWED_KEY = "northstar.profileNotesViewed.v2";
const PROFILE_POLL_VOTES_KEY = "northstar.profilePollVotes.v1";
const PROFILE_NOTIFICATIONS_KEY = "northstar.profileNotificationsEnabled";
const PROFILE_APPEARANCE_KEY = "northstar.appearance";
const NOTIFICATION_STATE_PREFIX = "northstar.notificationCenter.v1.";
const NOTIFICATION_PROMPT_ANSWERED_SUFFIX = ".permissionPromptAnswered";
const PORTAL_NOTICE_CACHE_KEY = "northstar.portalNoticeCache.v2";
const PORTAL_NOTICE_PENDING_KEY = "northstar.portalNoticePending.v2";
let profileDataRequestId = 0;
let profileActivityLoaded = false;
let profileActivityErrors = { questions: false, pollVotes: false };
let profileRecentQuestions = [];
let profileRecentNotes = [];
let profileRecentPollVotes = [];
let profilePollVoteIds = new Set();
let profileStats = { questions: 0, notesViewed: 0, pollVotes: 0 };
let notificationStateKey = "";
let notificationState = {
  lastCheckedAt: 0,
  items: [],
  knownPollIds: null,
  noticeFingerprints: []
};

