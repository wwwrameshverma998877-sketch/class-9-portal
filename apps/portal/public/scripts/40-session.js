function getDeviceToken(preferredToken = "") {
  let token = localStorage.getItem("classPortal.deviceToken") || preferredToken;
  if (!token) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    token = `token_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }
  localStorage.setItem("classPortal.deviceToken", token);
  return token;
}

function getOrCreateDeviceId() {
  let deviceId = localStorage.getItem("northstar_device_id");
  if (!deviceId) {
    deviceId = "device_" + Math.random().toString(36).substring(2, 15) + "_" + Date.now();
    localStorage.setItem("northstar_device_id", deviceId);
  }
  return deviceId;
}

function persistSession(session) {
  if (!session) return;
  const deviceId = getOrCreateDeviceId();
  const deviceToken = getDeviceToken(session.deviceToken || session.device_token);
  const appSession = {
    name: session.name || "",
    role: session.role || "student",
    division: session.division || "",
    rollNo: session.rollNo || session.roll_number || "",
    roll_number: session.roll_number || session.rollNo || "",
    accessCode: session.accessCode || session.access_code || "",
    access_code: session.access_code || session.accessCode || "",
    deviceId,
    deviceToken,
    device_token: deviceToken
  };

  try {
    localStorage.setItem("northstar_session", JSON.stringify({
      roll_number: appSession.roll_number,
      access_code: appSession.access_code,
      name: appSession.name,
      role: appSession.role,
      division: appSession.division,
      device_token: deviceToken,
      device_id: deviceId,
      deviceId
    }));
    localStorage.setItem("northstar_auth_token", "true");
    if (appSession.roll_number) {
      localStorage.setItem("northstar_user_roll", String(appSession.roll_number));
    }
    if (appSession.division) {
      localStorage.setItem("northstar_user_division", appSession.division);
    }
  } catch (error) {
    console.error("Unable to persist Northstar session.", error);
  }

  try {
    localStorage.setItem("classPortal.activeSession", JSON.stringify(appSession));
  } catch (error) {
    console.error("Unable to persist legacy portal session.", error);
  }
}

function clearPersistedSession() {
  let cleared = true;
  for (const key of [
    "northstar_session",
    "northstar_auth_token",
    "northstar_user_roll",
    "northstar_user_division",
    "classPortal.activeSession"
  ]) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.error(`Unable to clear saved portal session key "${key}".`, error);
      cleared = false;
    }
  }
  return cleared;
}

function normalizeStoredSession(rawSession) {
  if (!rawSession) return null;
  const normalized = {
    name: rawSession.name || rawSession.student_name || "",
    role: rawSession.role || "student",
    division: rawSession.division || "",
    rollNo: rawSession.rollNo || rawSession.roll_number || "",
    roll_number: rawSession.roll_number || rawSession.rollNo || "",
    accessCode: rawSession.accessCode || rawSession.access_code || "",
    access_code: rawSession.access_code || rawSession.accessCode || "",
    deviceId: rawSession.deviceId || rawSession.device_id || "",
    deviceToken: rawSession.deviceToken || rawSession.device_token || localStorage.getItem("classPortal.deviceToken") || ""
  };
  return normalized.rollNo || normalized.roll_number ? normalized : null;
}

async function showApp(session) {
  activeSession = session;
  initializeNotificationState(session);
  persistSession(session);
  isAdmin = session.role?.toLowerCase() === "admin";
  renderUser(session);
  void refreshProfileData(session);
  trackStudentActivity("login");
  renderFocusScore();
  welcomePage.hidden = true;
  loginModal.hidden = true;
  appView.hidden = false;
  updateUIState(true);
  void refreshCoinWallet().catch(() => {
    showCoinToast("Coin balance could not be loaded. Please try again.", true);
  });
  await syncPendingPortalNotices();
  await loadPortalNotice(isAdmin);
  if (portalNoticeRefreshTimer) clearInterval(portalNoticeRefreshTimer);
  portalNoticeRefreshTimer = setInterval(() => {
    void loadPortalNotice(false);
  }, 60000);
  await Promise.all([renderCodes(), fetchQuestions(), fetchNotes(), fetchPolls(), fetchQuizzes()]);
  showNotificationPermissionPrompt(session);
  renderCurrentRoute({ refresh: false, scroll: false });
}

