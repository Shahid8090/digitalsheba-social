/* ShebaKaj service worker v5
   - App shells: main (index.html) and standalone admin (admin.html) are separate;
     navigate is network-first with the matching shell as offline fallback.
   - Static: cache-first (versioned shell cache, old shells purged)
   - AI model (IMG.LY ISNet fp16/quint8 + onnx wasm from staticimgly.com):
     CACHE-FIRST in a PERMANENT versioned cache — downloaded once, never again.
     Activate NEVER deletes the model/lib caches, so site updates don't re-download ~95MB.
   - CDN libs (jsdelivr: pdf-lib, jszip, jsbarcode, tesseract, supabase-js, imgly module;
     tessdata language files): cache-first in permanent lib cache.
   - Supabase API / Google AI API: never cached. */
const SHELL_CACHE = 'shebakaj-shell-v8';
const MODEL_CACHE = 'shebakaj-model-imgly1.7.0-v1';
const LIB_CACHE = 'shebakaj-libs-v2';
const KEEP = [SHELL_CACHE, MODEL_CACHE, LIB_CACHE];
const SHELL = ['./', './index.html', './admin.html', './print.html', './manifest.json', './icon-192.png', './icon-512.png'];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
  'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(SHELL).catch(() => {});
    /* precache CDN libs once; a failure must not block install */
    const libs = await caches.open(LIB_CACHE);
    await Promise.allSettled(LIBS.map(async u => {
      if (await libs.match(u)) return;
      const res = await fetch(u);
      if (res.ok) await libs.put(u, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    /* purge ONLY old shell caches — model + lib caches are permanent */
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreSearch: false });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    /* store a clone; large model chunks are kept for good */
    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* AI model + wasm chunks: cache-first forever (the ~95MB one-time download) */
  if (url.hostname === 'staticimgly.com') {
    e.respondWith(cacheFirst(req, MODEL_CACHE));
    return;
  }
  /* CDN libraries + OCR language data: cache-first forever */
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'tessdata.projectnaptha.com') {
    e.respondWith(cacheFirst(req, LIB_CACHE));
    return;
  }
  /* never cache API / auth / AI calls */
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('googleapis.com')) return;

  if (req.mode === 'navigate') {
    /* standalone admin shell: /admin and /admin.html fall back to cached
       admin.html (never index); everything else falls back to index.html */
    const isAdmin = /(^|\/)admin(\.html)?\/?$/.test(url.pathname);
    const isPrint = /(^|\/)print(\.html)?\/?$/.test(url.pathname);
    const isMain = url.pathname === '/' || url.pathname.endsWith('/index.html');
    const shellKey = isAdmin ? './admin.html' : isPrint ? './print.html' : './index.html';
    e.respondWith(fetch(req).then(res => {
      if ((isAdmin || isPrint || isMain) && res.ok) {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then(c => c.put(shellKey, copy));
      }
      return res;
    }).catch(() => caches.match(shellKey, { cacheName: SHELL_CACHE })));
    return;
  }
  if (url.origin === location.origin) {
    e.respondWith(cacheFirst(req, SHELL_CACHE));
  }
});

/* page can ask: is the model already downloaded? */
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'MODEL_CACHE_STATUS') return;
  e.waitUntil((async () => {
    const cache = await caches.open(MODEL_CACHE);
    const keys = await cache.keys();
    const reply = { type: 'MODEL_CACHE_STATUS', files: keys.length };
    if (e.ports && e.ports[0]) e.ports[0].postMessage(reply);
  })());
});
