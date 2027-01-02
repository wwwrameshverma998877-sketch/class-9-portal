function openLoginModal() {
  loginModal.hidden = false;
  document.getElementById("roll-no").focus();
}

document.getElementById("open-login-button").addEventListener("click", (event) => {
  event.preventDefault();
  openLoginModal();
});
document.getElementById("welcome-login-button").addEventListener("click", openLoginModal);

const passwordToggleButton = document.getElementById("toggle-password-visibility");
const passwordInput = document.getElementById("access-code");
if (passwordToggleButton && passwordInput) {
  passwordToggleButton.addEventListener("click", () => {
    const isHidden = passwordInput.type === "password";
    passwordInput.type = isHidden ? "text" : "password";
    passwordToggleButton.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
    passwordToggleButton.setAttribute("aria-pressed", String(isHidden));
    passwordToggleButton.innerHTML = isHidden ? '<span aria-hidden="true">🙈</span>' : '<span aria-hidden="true">👁</span>';
  });
}

const dashboardTabs = document.querySelectorAll(".dashboard-tab");
const dashboardPanels = document.querySelectorAll(".dashboard-panel");
const profileView = document.getElementById("profile-view");
const routeByPath = new Map([
  ["/", "home"],
  ["/notes", "notes"],
  ["/qa", "doubts"],
  ["/polls", "polls"],
  ["/quizzes", "quizzes"],
  ["/vault", "vault"],
  ["/profile", "profile"],
  ["/admin", "admin"],
  ["/owner", "owner"]
]);
const pathByPanel = new Map([
  ["home", "/"],
  ["notes", "/notes"],
  ["doubts", "/qa"],
  ["polls", "/polls"],
  ["quizzes", "/quizzes"],
  ["vault", "/vault"]
]);

function refreshDashboardPanel(panel) {
  if (!activeSession) return;
  if (panel === "home") {
    void loadPortalNotice(false);
    void fetchQuestions();
  } else if (panel === "notes") {
    void fetchNotes();
  } else if (panel === "doubts") {
    void fetchQuestions();
  } else if (panel === "polls") {
    void fetchPolls();
  } else if (panel === "quizzes") {
    void fetchQuizzes();
  } else if (panel === "vault") {
    void fetchVaultItems();
  }
}

function renderCurrentRoute({ refresh = true, scroll = true, replaceInvalid = true } = {}) {
  let path = window.location.pathname.replace(/\/+$/, "") || "/";
  let route = routeByPath.get(path);
  if (!route) {
    path = "/";
    route = "home";
    if (replaceInvalid) window.history.replaceState(null, "", path);
  }

  if ((route === "admin" || route === "owner") && (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin")) {
    path = "/";
    route = "home";
    window.history.replaceState(null, "", path);
  }

  const panel = routeByPath.get(path);
  const activePanel = route === "owner" ? "admin" : panel;
  const appRoute = route === "owner" ? "admin" : route;
  appView.dataset.route = appRoute;
  appView.classList.toggle("route-profile", route === "profile");
  appView.classList.toggle("route-admin", route === "admin" || route === "owner");
  if (profileView) profileView.classList.toggle("is-active", route === "profile");

  dashboardTabs.forEach((tab) => {
    const isActive = tab.dataset.panel === activePanel;
    tab.classList.toggle("is-active", isActive);
    tab.classList.toggle("active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
    if (isActive && pathByPanel.has(activePanel)) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  });
  dashboardPanels.forEach((item) => {
    item.classList.toggle("is-active", item.dataset.panel === activePanel);
  });
  if (adminPanel) adminPanel.hidden = !isAdmin || (route !== "admin" && route !== "owner");

  if (refresh && activeSession && pathByPanel.has(activePanel)) refreshDashboardPanel(activePanel);
  if (scroll) window.scrollTo({ top: 0, behavior: "auto" });
}

function navigateToPath(path, { replace = false, refresh = true } = {}) {
  const normalizedPath = routeByPath.has(path) ? path : "/";
  const isProtectedRoute = normalizedPath === "/admin" || normalizedPath === "/owner";
  if (isProtectedRoute && (!isAdmin || String(activeSession?.role || "").toLowerCase() !== "admin")) {
    window.history.replaceState(null, "", "/");
    renderCurrentRoute({ refresh, scroll: true });
    return;
  }

  if (window.location.pathname !== normalizedPath) {
    if (replace) window.history.replaceState(null, "", normalizedPath);
    else window.history.pushState(null, "", normalizedPath);
  }
  renderCurrentRoute({ refresh, scroll: true });
}

dashboardTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const targetPath = pathByPanel.get(tab.dataset.panel) || tab.dataset.routePath;
    if (targetPath) navigateToPath(targetPath);
  });
});

document.querySelectorAll('a[href="#profile-view"], a[href="#top"]').forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    navigateToPath(link.getAttribute("href") === "#profile-view" ? "/profile" : "/");
  });
});

if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
window.addEventListener("popstate", () => renderCurrentRoute());

document.querySelectorAll(".admin-segment-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    if (tab.hash === "#admin-notices-content") void loadPortalNotice(true);
  });
});

document.getElementById("quiz-refresh").addEventListener("click", () => {
  void fetchQuizzes();
});

document.getElementById("quiz-subject-filters").addEventListener("click", (event) => {
  const filter = event.target.closest("[data-quiz-subject]");
  if (!filter) return;
  activeQuizSubject = filter.dataset.quizSubject || "All";
  renderQuizFeed();
});

document.getElementById("quiz-list").addEventListener("click", (event) => {
  const startButton = event.target.closest("[data-quiz-id]");
  if (startButton) startQuiz(startButton.dataset.quizId);
});

document.getElementById("quiz-exit").addEventListener("click", returnToQuizFeed);
document.getElementById("quiz-next").addEventListener("click", () => {
  if (!activeQuiz) return;
  if (activeQuizQuestionIndex === activeQuiz.questions.length - 1) {
    showQuizResults();
    return;
  }
  activeQuizQuestionIndex += 1;
  renderQuizQuestion();
});
document.getElementById("quiz-retake").addEventListener("click", () => {
  if (!activeQuiz) return;
  activeQuizQuestionIndex = 0;
  activeQuizSelections = new Array(activeQuiz.questions.length).fill(null);
  document.getElementById("quiz-results-view").hidden = true;
  document.getElementById("quiz-player-view").hidden = false;
  renderQuizQuestion();
});
document.getElementById("quiz-back-to-feed").addEventListener("click", returnToQuizFeed);

document.querySelectorAll("[data-open-panel]").forEach((button) => {
  button.addEventListener("click", () => {
    const targetPath = pathByPanel.get(button.dataset.openPanel);
    if (targetPath) navigateToPath(targetPath);
  });
});

document.querySelectorAll(".accordion-toggle").forEach((toggleButton) => {
  toggleButton.addEventListener("click", () => {
    const isExpanded = toggleButton.getAttribute("aria-expanded") === "true";
    const targetForm = toggleButton.nextElementSibling;

    if (!targetForm) return;

    const willExpand = !isExpanded;
    toggleButton.setAttribute("aria-expanded", String(willExpand));
    toggleButton.querySelector(".accordion-plus").textContent = willExpand ? "−" : "+";
    targetForm.classList.toggle("is-collapsed", !willExpand);
  });
});
document.getElementById("close-login").addEventListener("click", () => {
  loginModal.hidden = true;
});

document.getElementById("change-name-button").addEventListener("click", () => {
  if (!activeSession) return;
  document.getElementById("profile-name-input").value = activeSession.name || "";
  changeNameModal.hidden = false;
});

document.getElementById("close-name-modal").addEventListener("click", () => {
  changeNameModal.hidden = true;
});

changeNameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeSession) return;
  const input = document.getElementById("profile-name-input");
  const message = document.getElementById("change-name-message");
  const customName = input.value.trim();
  if (!customName) return;

  const submitButton = changeNameForm.querySelector("button[type='submit']");
  submitButton.disabled = true;
  try {
    if (await isStudentNameTaken(customName, activeSession.rollNo, activeSession.division)) {
      window.alert("This name is already in use. Please choose a different display name.");
      showMessage(message, "Choose a different display name.", true);
      return;
    }

    const { error } = await supabaseClient
      .from("Credentials")
      .update({ student_name: customName })
      .eq("division", activeSession.division)
      .eq("roll_number", activeSession.rollNo);
    if (error) throw error;

    activeSession.name = titleCaseName(customName);
    persistSession(activeSession);
    changeNameForm.reset();
    renderUser(activeSession);
    changeNameModal.hidden = true;
  } catch (error) {
    console.error("Unable to update display name.", error);
    showMessage(message, error.message || "Unable to update display name.", true);
  } finally {
    submitButton.disabled = false;
  }
});

const logoutButton = document.getElementById("logout-button");
const floatingLogoutButton = document.getElementById("floating-logout-button");

