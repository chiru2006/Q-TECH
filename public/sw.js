// Q-Tech offline cache. Only registered in the production build (npm run app).
// Pages: network first, cached copy when offline. Built files (hashed names): cache first.
const CACHE = "qtech-v2";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Copy the response BEFORE handing it to the page (a body can only be read once).
const put = (req, res) => {
  if (res && (res.ok || res.type === "opaque")) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const fonts = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  if (url.origin !== self.location.origin && !fonts) return;

  // Other pages on the same site (e.g. /demo-documents/) are not the app: never store them as the app page.
  if (url.pathname.includes("/demo-documents/")) return;
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((r) => put("./index.html", r)).catch(() => caches.match("./index.html")));
    return;
  }
  if (url.pathname.includes("/assets/") || fonts) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => put(req, r))));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((r) => put(req, r)).catch(() => hit);
      return hit || net;
    }),
  );
});
