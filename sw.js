// Offline support for the app's own files: network first (so a new version shows up at once), the cached copy
// when offline. Project data is cached separately in IndexedDB (src/store.js); Google calls are never cached here.
const CACHE = "gpsw-app";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })   // asks the server each time: GitHub Pages lets a copy live 10 minutes
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r ?? caches.match("./index.html"))),
  );
});
