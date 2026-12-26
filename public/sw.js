// A small helper for the home screen app: the shell (page, styles, scripts, fonts, logo) opens without a network.
// Data is never kept here. Every request for invoices goes to the server, and fails honestly when offline.
const SHELL = "belegvia-shell-v7";
const FILES = ["/", "/app.css", "/app.js", "/more.js", "/workbench.js", "/i18n.js", "/lang-en.js", "/brand/logo.svg", "/brand/mark.svg", "/brand/mark-on-dark.svg", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()).catch(() => undefined));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== SHELL).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  const shell = FILES.includes(url.pathname) || url.pathname.startsWith("/fonts/") || url.pathname.startsWith("/brand/");
  if (!shell) return;
  // Fresh from the network when there is one, from the shelf when there is none.
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(SHELL).then((cache) => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request).then((hit) => hit || Response.error())));
});
