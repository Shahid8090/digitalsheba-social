/* DigitalSheba service worker — v7.7 Message reactions + typing header.
 * Caches the app shell ONLY (same-origin static files). It NEVER touches
 * Supabase or any other cross-origin request: those pass straight through
 * to the network, so live data, auth and uploads are never served stale.
 * - Navigation requests: network-first, fall back to cached "/" offline.
 * - Listed shell assets: cache-first, fall back to network.
 * - Everything else: untouched (no respondWith).
 * Bump CACHE_VERSION together with the ?v= cache-buster in index.html.
 */
var CACHE_VERSION = "v78";
var CACHE_NAME = "digitalsheba-shell-" + CACHE_VERSION;
var SHELL = [
  "/",
  "index.html",
  "styles.css?v=78",
  "app.js?v=78",
  "config.js",
  "favicon.svg",
  "manifest.json",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE_NAME) return caches.delete(key);
        return undefined;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isShellAsset(url) {
  for (var i = 0; i < SHELL.length; i++) {
    if (url === SHELL[i] || url.slice(-SHELL[i].length - 1) === "/" + SHELL[i]) return true;
  }
  return false;
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  // Same-origin only. Supabase (supabase.co) and every other cross-origin
  // request is never intercepted — the app always talks to the API live.
  if (url.origin !== self.location.origin) return;
  if (url.hostname.indexOf("supabase") !== -1) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(function (res) { return res; }).catch(function () {
        return caches.match("/") || caches.match("index.html");
      })
    );
    return;
  }
  if (isShellAsset(req.url)) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req);
      })
    );
  }
  // Any other same-origin GET (og-image.png, robots.txt, ...) passes through.
});
