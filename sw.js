/* Café POS service worker.
   Keeps the app itself on the tablet so it opens with no internet:
   the page, its scripts, icons, fonts and the libraries it loads from the CDN.
   The app's data (sales, expenses, shifts) is handled by offline.js, not here:
   database calls always go straight to the network.
   When online, the page and scripts are always fetched fresh, so new versions show up right away. */
const SHELL = "cafe-pos-shell-v2";
const RUNTIME = "cafe-pos-runtime-v1";
const FILES = ["./", "offline.js", "drawn-icons.js", "stock-count.js", "shopping-list.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"];
const CDN = ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2", "https://cdn.jsdelivr.net/npm/chart.js@4"];
const CDN_HOSTS = /^(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
const NET_WAIT = 6000;   // on a very slow line, use the saved copy after 6 seconds

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.allSettled(FILES.map(f => c.add(new Request(f, {cache: "reload"}))));
    const r = await caches.open(RUNTIME);
    await Promise.allSettled(CDN.map(u => r.add(new Request(u, {mode: "cors"}))));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== RUNTIME).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function timed(p, ms){ return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("slow")), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); }); }

/* newest copy from the network, saved for later; the saved copy when offline or very slow */
async function networkFirst(req, key){
  const c = await caches.open(SHELL);
  const net = fetch(req).then(res => { if (res && res.ok) c.put(key, res.clone()); return res; });
  try { return await timed(net, NET_WAIT); }
  catch (_) {
    const hit = await c.match(key, {ignoreSearch: true});
    if (hit) return hit;
    return net;   // nothing saved yet: keep waiting for the network
  }
}
/* libraries and fonts from the CDN: saved copy first, refreshed in the background */
async function cacheFirst(req){
  const c = await caches.open(RUNTIME);
  const hit = await c.match(req);
  const net = fetch(req).then(res => { if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()); return res; }).catch(() => null);
  if (hit) return hit;
  const res = await net;
  return res || Response.error();
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === "navigate") {
      const isApp = /\/(index\.html)?$/.test(url.pathname) && url.pathname.split("/").length <= 2;
      e.respondWith(networkFirst(req, isApp ? new Request("./") : new Request(url.origin + url.pathname)));
      return;
    }
    if (/\.(js|png|ico|webmanifest|json|svg|css|woff2?)$/.test(url.pathname)) e.respondWith(networkFirst(req, new Request(url.origin + url.pathname)));
    return;
  }
  if (CDN_HOSTS.test(url.hostname)) e.respondWith(cacheFirst(req));
  // the database (supabase.co) and everything else: straight to the network
});
