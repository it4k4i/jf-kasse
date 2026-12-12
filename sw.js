// Offline-Cache: Netz zuerst, bei fehlendem Internet aus dem Cache.
// __BUILD__ wird beim Deploy durch die Commit-ID ersetzt.
// __SCOPE__ = "main" oder Name der Branch-Vorschau. Alle Versionen teilen sich
// denselben Browser-Cache-Speicher, daher räumt jede nur ihre eigenen Caches auf.
const SCOPE = "jfw-kasse-__SCOPE__-";
const CACHE = SCOPE + "__BUILD__";
// Die gebaute Seite ist EINE Datei – dadurch immer ein zusammenpassender Stand.
const ASSETS = ["./", "./index.html", "./icon.svg", "./manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith(SCOPE) && k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // Branch-Vorschauen unter ./preview/ gehören nicht zu dieser Version
  if (url.href.startsWith(self.registration.scope + "preview/")) return;
  event.respondWith(
    fetch(req, { cache: "no-cache" }) // immer beim Server nachfragen, nie veralteter HTTP-Cache
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
