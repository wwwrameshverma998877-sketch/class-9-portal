async function initApp() {
  if (initPromise) return initPromise;
  initPromise = initializeApp();
  return initPromise;
}

async function initializeApp() {
  const savedSession = readPersistedSession();
  if (!savedSession) {
    showWelcomePage();
    return;
  }

  const deviceToken = getDeviceToken(savedSession.deviceToken);
  savedSession.deviceToken = deviceToken;
  savedSession.device_token = deviceToken;
  if (navigator.onLine === false) {
    await showApp(savedSession);
  } else {
    try {
      const restoredSession = await login(
        String(savedSession.rollNo),
        savedSession.division,
        savedSession.accessCode,
        deviceToken
      );
      if (!restoredSession) {
        clearPersistedSession();
        showWelcomePage();
        openLoginModal();
        showMessage(loginMessage, "This saved session is no longer valid. Please sign in again.", true);
        return;
      }
      if (restoredSession.limitReached) {
        showWelcomePage();
        openLoginModal();
        showMessage(loginMessage, "This account is active on 2 devices. The saved session was kept; log out on one device before trying again.", true);
        return;
      }
      await showApp(restoredSession);
    } catch (error) {
      console.error("Unable to validate the saved session; restoring the saved portal view.", error);
      await showApp(savedSession);
    }
  }

  updateNotesCount();

  const notesList = document.getElementById("notes-list-container");
  if (notesList && !notesListObserver) {
    notesListObserver = new MutationObserver(updateNotesCount);
    notesListObserver.observe(notesList, { childList: true });
  }
}

initializePollCreator();

function bootstrapPortal() {
  void loadWeeklyFocusTarget();
  initializePortalNoticeSync();
  initializeNotificationCenter();
  initializeNotificationPermissionPrompt();
  initializeProfileSettings();
  initializeProfileNoteTracking();
  void initApp();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrapPortal, { once: true });
} else {
  bootstrapPortal();
}
