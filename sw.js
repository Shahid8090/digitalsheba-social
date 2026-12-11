/* DigitalSheba service worker — v8.1 Push notifications.
 * Caches the app shell ONLY (same-origin static files). It NEVER touches
 * Supabase or any other cross-origin request: those pass straight through
 * to the network, so live data, auth and uploads are never served stale.
 * - Navigation requests: network-first, fall back to cached "/" offline.
 * - Listed shell assets: cache-first, fall back to network.
 * - Everything else: untouched (no respondWith).
 * - Push (v8.1): the 'send-push' Edge Function sends a Web Push message
 *   whenever a notification row is created; the 'push' handler below shows
 *   it, and 'notificationclick' opens/focuses the app at the payload URL.
 * Bump CACHE_VERSION together with the ?v= cache-buster in index.html.
 */
var CACHE_VERSION = "v146";
var CACHE_NAME = "digitalsheba-shell-" + CACHE_VERSION;
var SHELL = [
  "/",
  "index.html",
  "styles.css?v=146",
  "app.js?v=146",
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

// ---------------- Push notifications (v8.1) ----------------
// Payload from the send-push Edge Function:
//   { title, body, url, tag, icon } — url is "/#post/<id>" or "/#notifications".
self.addEventListener("push", function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  var title = data.title || "DigitalSheba";
  // B9: শুধু same-origin পথ — বাইরের URL-এ কখনো নয়
  var url = "/#notifications";
  try {
    var u = new URL(data.url || "/#notifications", self.location.origin);
    if (u.origin === self.location.origin) url = u.pathname + u.search + u.hash;
  } catch (e) { /* default থাকে */ }
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: data.icon || "icon-192.png",
      badge: "icon-192.png",
      tag: data.tag || "ds-push",
      renotify: true,
      data: { url: url },
    })
  );
});

// Tapping the notification focuses the open app tab (and navigates it to the
// payload URL) or opens a fresh tab; the notification itself is dismissed.
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var url = "/#notifications";
  try {
    var u2 = new URL((event.notification.data && event.notification.data.url) || "/#notifications", self.location.origin);
    if (u2.origin === self.location.origin) url = u2.pathname + u2.search + u2.hash;
  } catch (e) { /* default থাকে */ }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if ("focus" in list[i]) {
          if (list[i].navigate) { try { list[i].navigate(url); } catch (e) { /* older client */ } }
          return list[i].focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })
  );
});

// B9: ব্রাউজার subscription ঘোরালে (rotate) নতুন করে subscribe করি —
// নইলে push নীরবে বন্ধ হয়ে যেত। DB সারি পরের "Turn on"-এ হালনাগাদ হয়।
self.addEventListener("pushsubscriptionchange", function (event) {
  var key = event.oldSubscription && event.oldSubscription.options
    ? event.oldSubscription.options.applicationServerKey : null;
  if (!key) return;
  event.waitUntil(
    self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .catch(function () { return undefined; })
  );
});
