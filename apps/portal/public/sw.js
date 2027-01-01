const CACHE_NAME = "northstar-static-v22";
const APP_SHELL = [
  "/",
  "/index.html",
  "/privacy.html",
  "/terms.html",
  "/assets/portal.css",
  "/assets/portal.js",
  "/manifest.json",
  "/assets/icon.png",
  "/scripts/00-state.js",
  "/scripts/10-dashboard.js",
  "/scripts/20-profile.js",
  "/scripts/30-notifications.js",
  "/scripts/40-session.js",
  "/scripts/50-notices.js",
  "/scripts/51-notice-sync.js",
  "/scripts/55-coins.js",
  "/scripts/56-vault.js",
  "/scripts/60-quizzes.js",
  "/scripts/70-accounts.js",
  "/scripts/80-answers.js",
  "/scripts/90-notes.js",
  "/scripts/100-polls.js",
  "/scripts/110-questions.js",
  "/scripts/120-navigation.js",
  "/scripts/130-forms.js",
  "/scripts/140-bootstrap.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith("northstar-static-") && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;
      return fetch(request).then((response) => {
        if (response.ok) {
          const responseCopy = response.clone();
          event.waitUntil(
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseCopy))
          );
        }
        return response;
      });
    })
  );
});
