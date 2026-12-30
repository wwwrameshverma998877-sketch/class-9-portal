async function persistPortalNotice({ noticeId = null, isActive, noticeText = null, targetAt = null }) {
  if (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin" || !activeSession) {
    throw new Error("Only an administrator can manage portal notices.");
  }

  const mutation = { noticeId, isActive, noticeText, targetAt };
  const applyLocally = () => {
    const cached = readPortalNoticeCache().filter((notice) => notice.notice_id !== noticeId);
    if (isActive && noticeText) {
      cached.push({
        notice_id: noticeId || `local-${Date.now()}`,
        notice_text: noticeText,
        target_at: targetAt,
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
    }
    writePortalNoticeCache(cached);
    renderPortalNotices(cached);
    if (isAdmin) renderAdminPortalNoticeList(cached);
  };

  if (navigator.onLine === false) {
    queuePortalNoticeMutation(mutation);
    applyLocally();
    return { pendingSync: true };
  }

  try {
    const { error } = await supabaseClient.rpc("set_portal_notice", {
      p_division: activeSession.division,
      p_roll_number: String(activeSession.rollNo || activeSession.roll_number),
      p_access_code: String(activeSession.accessCode || activeSession.access_code),
      p_notice_text: noticeText,
      p_target_at: targetAt,
      p_is_active: isActive,
      p_notice_id: noticeId
    });
    if (error) throw error;
  } catch (error) {
    if (!isPortalNoticeNetworkError(error)) throw error;
    queuePortalNoticeMutation(mutation);
    applyLocally();
    return { pendingSync: true };
  }

  clearPendingPortalNotice(noticeId);
  await loadPortalNotice(isAdmin);
  return { pendingSync: false };
}

async function syncPendingPortalNotices() {
  if (navigator.onLine === false || !isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin" || !activeSession) return false;
  const pending = readPendingPortalNotices();
  if (!pending.length) return false;
  let synchronizedAny = false;
  for (const mutation of pending) {
    try {
      const { error } = await supabaseClient.rpc("set_portal_notice", {
        p_division: activeSession.division,
        p_roll_number: String(activeSession.rollNo || activeSession.roll_number),
        p_access_code: String(activeSession.accessCode || activeSession.access_code),
        p_notice_text: mutation.noticeText,
        p_target_at: mutation.targetAt,
        p_is_active: mutation.isActive,
        p_notice_id: mutation.noticeId
      });
      if (error) throw error;
      clearPendingPortalNotice(mutation.noticeId);
      synchronizedAny = true;
    } catch (error) {
      if (!isPortalNoticeNetworkError(error)) {
        console.error("Unable to synchronize the pending portal notice.", error);
        return synchronizedAny;
      }
      console.warn("The pending portal notice remains queued until the connection is restored.", error);
      return synchronizedAny;
    }
  }
  return synchronizedAny;
}

function initializePortalNoticeSync() {
  window.addEventListener("online", async () => {
    if (!activeSession || !isAdmin) return;
    const synchronized = await syncPendingPortalNotices();
    await loadPortalNotice(synchronized);
  });
  setInterval(updatePortalNoticeCountdowns, 30000);
}
