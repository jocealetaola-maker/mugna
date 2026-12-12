/* Café POS service worker.
   Only the app's own page and icons are kept for when the internet drops.
   Money data (sales, expenses, balances) comes from the database and is never stored here,
   so the app can't show old numbers. The page itself is always fetched fresh when online. */
const SHELL = "cafe-pos-shell-v1";
const FILES = ["./", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // database, CDN, uploads: straight to the network
  if (req.mode === "navigate") {
    // newest page first; the saved copy only when offline
    e.respondWith(fetch(req).then(res => {
      if (res.ok && url.pathname.replace(/\/index\.html$/, "/").endsWith("/")) { const copy = res.clone(); caches.open(SHELL).then(c => c.put("./", copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match("./"))));
    return;
  }
  if (/\/icons\/|manifest\.webmanifest$/.test(url.pathname)) e.respondWith(caches.match(req).then(r => r || fetch(req)));
});
