// Northstar Portal Rebuild service worker.
// Same-origin static shell caching only: cross-origin requests (Supabase REST/Auth/Storage,
// Google Fonts, pdf.js CDN) are NEVER intercepted, fetched through the worker, or cached.

const CACHE_PREFIX = "northstar-portal-rebuild-";
const CACHE_NAME = `${CACHE_PREFIX}v3`; // bumped for polish/meta/asset pass
const APP_SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/assets/icon.png",
  "/favicon.svg",
  "/privacy.html",
  "/terms.html",
  "/404.html",
  "/sitemap.xml"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(APP_SHELL_URLS.map((url) => cache.add(url)));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheableResponse(response) {
  return Boolean(
    response
      && response.ok
      && response.type === "basic"
      && !response.headers.get("content-range")
  );
}

async function handleNavigationRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const networkResponse = await fetch(request);
    if (isCacheableResponse(networkResponse)) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cachedPage = await cache.match(request);
    if (cachedPage) return cachedPage;

    const url = new URL(request.url);
    if (!url.pathname.includes(".")) {
      const shell = (await cache.match("/index.html")) || (await cache.match("/"));
      if (shell) return shell;
    }

    return new Response("Offline - please reconnect to load Northstar.", {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
}

async function handleStaticRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then(async (response) => {
      if (isCacheableResponse(response)) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) return cached;
  const networkResponse = await networkPromise;
  return networkResponse || Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Never touch cross-origin traffic (Supabase, fonts, CDN scripts, etc.).
  if (url.origin !== self.location.origin) return;

  // Never serve the service worker script itself from cache.
  if (url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  const isStaticDestination = ["script", "style", "image", "font", "manifest"].includes(request.destination)
    || url.pathname.startsWith("/assets/");

  if (isStaticDestination) {
    event.respondWith(handleStaticRequest(request));
  }
});

