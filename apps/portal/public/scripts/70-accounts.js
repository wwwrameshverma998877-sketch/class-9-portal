function readPersistedSession() {
  for (const key of ["northstar_session", "classPortal.activeSession"]) {
    const savedSession = localStorage.getItem(key);
    if (!savedSession) continue;
    try {
      const session = normalizeStoredSession(JSON.parse(savedSession));
      if (session?.rollNo && session.division && session.accessCode) return session;
    } catch (error) {
      console.error(`Unable to parse saved session from ${key}.`, error);
    }
  }
  return null;
}

async function login(rollNo, division, accessCode, deviceToken = getDeviceToken()) {
  const normalizedCode = String(accessCode || "").trim().toUpperCase();
  const myToken = getDeviceToken(deviceToken);
  const { data: claim, error } = await supabaseClient.rpc("claim_credentials_session", {
    p_division: division,
    p_roll_number: String(rollNo),
    p_access_code: normalizedCode,
    p_device_token: myToken
  });
  if (error) throw error;
  if (claim?.status === "not_found") return null;
  if (claim?.status === "limit_reached") return { limitReached: true };
  if (claim?.status !== "claimed") throw new Error("Unable to claim this device session.");

  return {
    name: titleCaseName(claim.name?.trim() || `Student ${claim.roll_number || rollNo}`),
    role: claim.role || "student",
    division: claim.division,
    rollNo: claim.roll_number || rollNo || "-",
    accessCode: claim.access_code,
    deviceToken: myToken,
    device_token: myToken
  };
}

async function isStudentNameTaken(customName, currentRollNo, currentDivision) {
  const { data: matches, error } = await supabaseClient
    .from("Credentials")
    .select("roll_number, division")
    .ilike("student_name", customName)
    .limit(20);
  if (error) throw error;
  return matches.some((record) =>
    String(record.roll_number) !== String(currentRollNo) ||
    String(record.division || "") !== String(currentDivision || "")
  );
}

async function renderCodes() {
  const codeList = document.getElementById("code-list");
  const { data: codes, error } = await supabaseClient
    .from("Credentials")
    .select("access_code, role")
    .order("created_at", { ascending: false });

  if (error) {
    codeList.replaceChildren();
    showMessage(document.getElementById("code-count"), "Unable to load codes", true);
    return;
  }

  codeList.replaceChildren();
  codes.forEach((codeRecord) => {
    const item = document.createElement("li");
    const codeElement = document.createElement("code");
    const status = document.createElement("span");
    codeElement.textContent = codeRecord.access_code;
    status.textContent = codeRecord.role === "admin" ? "Admin" : "Active now";
    item.append(codeElement, status);
    codeList.append(item);
  });
  const codeCount = document.getElementById("code-count");
  if (codeCount) codeCount.textContent = `${codes.length} active`;
}

