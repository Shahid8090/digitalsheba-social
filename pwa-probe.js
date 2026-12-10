#!/usr/bin/env node
/* DigitalSheba — PWA functional probe (v7.4).
 * 1) Static checks: manifest.json valid + required fields/icons, PNG icon
 *    dimensions, sw.js never touches Supabase/cross-origin, index.html links
 *    manifest + apple-touch-icon, ?v=<current> refs, app.js registers the worker and
 *    wires the install prompt.
 * 2) jsdom boot: service-worker registration, beforeinstallprompt capture,
 *    install banner + Settings button flow (accept -> Installed, dismiss ->
 *    remembered), standalone mode -> Installed state, no-prompt -> honest hint.
 * 3) vm test of sw.js: install caches the shell; fetch passes Supabase and
 *    cross-origin straight through; shell assets come from cache; offline
 *    navigation falls back to cached "/".
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node pwa-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, "manifest.json"), "utf8"));

const errors = [];
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};

function pngSize(file) {
  const b = fs.readFileSync(path.join(DIR, file));
  if (b.slice(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// ---------- 1. static checks ----------
check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
check("manifest link in <head>", html.indexOf('rel="manifest" href="manifest.json"') !== -1);
check("apple-touch-icon link in <head>", html.indexOf('rel="apple-touch-icon" href="apple-touch-icon.png"') !== -1);
check("apple-mobile-web-app-capable meta present", html.indexOf("apple-mobile-web-app-capable") !== -1);
const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
check("styles.css?v=" + VM + " referenced", !!VM);
check("app.js?v=" + VM + " referenced", html.indexOf("app.js?v=" + VM) !== -1);
check("no stale ?v=" + (VM - 1) + " refs", html.indexOf("?v=" + (VM - 1)) === -1);
check("manifest name is DigitalSheba", manifest.name === "DigitalSheba");
check("manifest short_name is DigitalSheba", manifest.short_name === "DigitalSheba");
check("manifest display is standalone", manifest.display === "standalone");
check("manifest start_url is /", manifest.start_url === "/");
check("manifest scope is /", manifest.scope === "/");
check("manifest theme_color is #0e7c66", manifest.theme_color === "#0e7c66");
const bySizePurpose = {};
for (const ic of manifest.icons || []) bySizePurpose[ic.sizes + "/" + ic.purpose] = ic;
check("manifest has 192 any icon", !!bySizePurpose["192x192/any"]);
check("manifest has 512 any icon", !!bySizePurpose["512x512/any"]);
check("manifest has 192 maskable icon", !!bySizePurpose["192x192/maskable"]);
check("manifest has 512 maskable icon", !!bySizePurpose["512x512/maskable"]);
for (const ic of manifest.icons || []) {
  const sz = pngSize(ic.src);
  const want = parseInt(ic.sizes, 10);
  check("icon " + ic.src + " is a " + want + "x" + want + " PNG", !!sz && sz.w === want && sz.h === want, sz ? sz.w + "x" + sz.h : "not a PNG");
}
const ati = pngSize("apple-touch-icon.png");
check("apple-touch-icon.png is 180x180", !!ati && ati.w === 180 && ati.h === 180, ati ? ati.w + "x" + ati.h : "missing");
check("sw.js has a supabase hostname guard (defense in depth)", swSrc.indexOf('url.hostname.indexOf("supabase")') !== -1);
check("sw.js skips cross-origin requests", swSrc.indexOf("url.origin !== self.location.origin") !== -1);
check("sw.js only handles GET", swSrc.indexOf('req.method !== "GET"') !== -1);
check("sw.js calls skipWaiting", swSrc.indexOf("skipWaiting") !== -1);
check("sw.js cache version is v" + VM, swSrc.indexOf('"v' + VM + '"') !== -1);
check("sw.js shell caches styles.css?v=" + VM, swSrc.indexOf("styles.css?v=" + VM) !== -1);
check("sw.js shell caches app.js?v=" + VM, swSrc.indexOf("app.js?v=" + VM) !== -1);
check("app.js registers sw.js", appSrc.indexOf('register("sw.js")') !== -1);
check("app.js listens for beforeinstallprompt", appSrc.indexOf("beforeinstallprompt") !== -1);
check("app.js listens for appinstalled", appSrc.indexOf("appinstalled") !== -1);
check("app.js wires installAppBtn", appSrc.indexOf('installAppBtn') !== -1);
check("app.js wires installBannerBtn", appSrc.indexOf('installBannerBtn') !== -1);
check("install banner CSS exists", css.indexOf(".install-banner {") !== -1);
check("install banner close CSS exists", css.indexOf(".install-banner-close {") !== -1);

// ---------- 2. jsdom boot harness (same stubbed-Supabase pattern as darkmode-probe) ----------
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };

class Query {
  constructor(table) { this.table = table; this._single = false; }
  select() { return this; }
  eq() { return this; } neq() { return this; } in() { return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert() { return this; } update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function channelStub() {
  const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; }, unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
  return ch;
}
const stubClient = {
  auth: {
    getSession: async () => ({ data: { session: { user: FAKE_USER, access_token: "fake" } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { user: FAKE_USER, session: { user: FAKE_USER } }, error: null }),
    signUp: async () => ({ data: { user: FAKE_USER }, error: null }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async () => ({ data: { user: FAKE_USER }, error: null }),
    getUser: async () => ({ data: { user: FAKE_USER }, error: null }),
  },
  from: (table) => new Query(table),
  rpc: async () => ({ data: null, error: null }),
  channel: () => channelStub(),
  removeChannel: () => {},
  storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
  functions: { invoke: async () => ({ data: null, error: null }) },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(opts) {
  opts = opts || {};
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => stubClient };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = (q) => ({
    matches: (q.indexOf("display-mode: standalone") !== -1 && !!opts.standalone) ||
      (q.indexOf("prefers-color-scheme: dark") !== -1 && !!opts.osDark),
    media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  });
  window.scrollTo = () => {};
  window.scrollBy = () => {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function () {};
  window.HTMLMediaElement.prototype.load = function () {};
  window.URL.createObjectURL = () => "blob:fake";
  window.URL.revokeObjectURL = () => {};
  window.navigator.clipboard = { writeText: async () => {}, readText: async () => "" };
  window.navigator.share = async () => {};
  window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({}, { get: (t, k) => (k === "canvas" ? this : (...a) => ({})), set: () => true });
  };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  // service-worker stub: record registrations
  const swCalls = [];
  const swStub = {
    register: (url) => { swCalls.push(url); return Promise.resolve({ scope: "http://localhost/" }); },
    ready: Promise.resolve({}),
  };
  try { Object.defineProperty(window.navigator, "serviceWorker", { value: swStub, configurable: true }); }
  catch (e) { window.navigator.serviceWorker = swStub; }

  if (opts.dismissed) window.localStorage.setItem("ds_install_dismissed", "1");
  window.eval(configSrc);
  window.eval(appSrc);
  window.dispatchEvent(new window.Event("load"));
  await sleep(1500);
  return { window, swCalls };
}

function installState(win) {
  const d = win.document;
  return {
    btnHidden: d.getElementById("installAppBtn").classList.contains("hidden"),
    stateText: d.getElementById("installAppState").textContent,
    bannerHidden: d.getElementById("installBanner").classList.contains("hidden"),
  };
}

function fakePrompt(win, outcome) {
  const ev = new win.Event("beforeinstallprompt");
  let prompted = false;
  let prevented = false;
  ev.preventDefault = function () { prevented = true; };
  ev.prompt = function () { prompted = true; return Promise.resolve(); };
  ev.userChoice = Promise.resolve({ outcome });
  ev._wasPrompted = () => prompted;
  ev._wasPrevented = () => prevented;
  return ev;
}

async function main() {
  // ---------- boot A: no prompt, not installed -> honest hint, no banner ----------
  const a = await boot({});
  const docA = a.window.document;
  check("boot A: appView visible", !docA.getElementById("appView").classList.contains("hidden"));
  check("boot A: SW register called with sw.js", a.swCalls.indexOf("sw.js") !== -1, JSON.stringify(a.swCalls));
  const stA = installState(a.window);
  check("boot A: install button hidden without a prompt", stA.btnHidden === true);
  check("boot A: state shows browser-menu hint", stA.stateText.indexOf("browser menu") !== -1, stA.stateText);
  check("boot A: banner hidden without a prompt", stA.bannerHidden === true);
  a.window.close();

  // ---------- boot B: prompt available -> banner + button; accept -> Installed ----------
  const b = await boot({});
  const docB = b.window.document;
  const evB = fakePrompt(b.window, "accepted");
  b.window.dispatchEvent(evB);
  await sleep(200);
  const stB1 = installState(b.window);
  check("boot B: prompt captured (preventDefault)", evB._wasPrevented() === true);
  check("boot B: install button shown after prompt", stB1.btnHidden === false);
  check("boot B: banner shown after prompt", stB1.bannerHidden === false);
  check("boot B: state shows quick-access text", stB1.stateText.indexOf("home screen") !== -1, stB1.stateText);
  docB.getElementById("installBannerBtn").click();
  await sleep(300);
  check("boot B: native prompt() was called", evB._wasPrompted() === true);
  b.window.dispatchEvent(new b.window.Event("appinstalled"));
  await sleep(200);
  const stB2 = installState(b.window);
  check("boot B: after appinstalled, button hidden", stB2.btnHidden === true);
  check("boot B: after appinstalled, state is Installed", stB2.stateText === "Installed", stB2.stateText);
  check("boot B: after appinstalled, banner hidden", stB2.bannerHidden === true);
  check("boot B: toast shown on install", docB.getElementById("toastWrap").children.length > 0);
  b.window.close();

  // ---------- boot C: dismiss banner -> remembered, button stays ----------
  const c = await boot({});
  c.window.dispatchEvent(fakePrompt(c.window, "dismissed"));
  await sleep(200);
  c.window.document.getElementById("installBannerClose").click();
  await sleep(100);
  check("boot C: dismiss hides banner", installState(c.window).bannerHidden === true);
  check("boot C: dismiss remembered in localStorage", c.window.localStorage.getItem("ds_install_dismissed") === "1");
  check("boot C: dismiss keeps Settings button", installState(c.window).btnHidden === false);
  c.window.close();
  const c2 = await boot({ dismissed: true });
  c2.window.dispatchEvent(fakePrompt(c2.window, "accepted"));
  await sleep(200);
  check("boot C2: dismissed banner stays hidden on next visit", installState(c2.window).bannerHidden === true);
  check("boot C2: button still offered after dismiss", installState(c2.window).btnHidden === false);
  c2.window.close();

  // ---------- boot D: already installed (standalone) ----------
  const d = await boot({ standalone: true });
  const stD = installState(d.window);
  check("boot D: standalone -> button hidden", stD.btnHidden === true);
  check("boot D: standalone -> state is Installed", stD.stateText === "Installed", stD.stateText);
  check("boot D: standalone -> banner hidden", stD.bannerHidden === true);
  d.window.close();

  // ---------- 3. service worker vm test ----------
  const handlers = {};
  const store = new Map();
  const sandbox = {
    console,
    URL,
    Promise,
    self: {
      location: { origin: "http://localhost" },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); },
    },
    caches: {
      open: async () => ({
        addAll: async (list) => { for (const u of list) store.set(u, { url: u, body: "cached:" + u }); },
        match: async (req) => {
          const u = typeof req === "string" ? req : req.url;
          for (const key of store.keys()) if (u === key || u.endsWith("/" + key) || (key === "/" && (u === "http://localhost/" || u.endsWith("/")))) return store.get(key);
          return undefined;
        },
      }),
      keys: async () => ["digitalsheba-shell-v" + VM, "digitalsheba-shell-old"],
      delete: async (k) => { sandbox._deleted = sandbox._deleted || []; sandbox._deleted.push(k); return true; },
      match: async (req) => {
        const u = typeof req === "string" ? req : req.url;
        for (const key of store.keys()) if (u === key || u.endsWith("/" + key) || (key === "/" && u === "http://localhost/")) return store.get(key);
        return undefined;
      },
    },
    fetch: async (req) => { throw new Error("offline"); },
  };
  sandbox.self.registration = {};
  vm.createContext(sandbox);
  vm.runInContext(swSrc, sandbox);
  check("sw: install + activate handlers registered", !!handlers.install && !!handlers.activate && !!handlers.fetch);

  let waited = null;
  await handlers.install[0]({ waitUntil: (p) => { waited = p; } });
  await waited;
  check("sw: install cached the shell (10 entries)", store.size === 10, "size=" + store.size);
  check("sw: shell includes styles.css?v=" + VM, store.has("styles.css?v=" + VM));
  check("sw: shell includes app.js?v=" + VM, store.has("app.js?v=" + VM));

  waited = null;
  await handlers.activate[0]({ waitUntil: (p) => { waited = p; } });
  await waited;
  check("sw: activate deleted the old cache, kept current", (sandbox._deleted || []).indexOf("digitalsheba-shell-old") !== -1 && (sandbox._deleted || []).indexOf("digitalsheba-shell-v" + VM) === -1, JSON.stringify(sandbox._deleted));

  async function runFetch(req) {
    let respPromise = null;
    const ev = { request: req, respondWith: (p) => { respPromise = p; } };
    handlers.fetch[0](ev);
    if (!respPromise) return { responded: false };
    return { responded: true, res: await respPromise };
  }
  const sb = await runFetch({ method: "GET", mode: "no-cors", url: "https://zpgpcyksjqkrgfxhotpw.supabase.co/rest/v1/posts" });
  check("sw: Supabase request is NOT intercepted", sb.responded === false);
  const xo = await runFetch({ method: "GET", mode: "no-cors", url: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2" });
  check("sw: cross-origin CDN request is NOT intercepted", xo.responded === false);
  const post = await runFetch({ method: "POST", mode: "same-origin", url: "http://localhost/api/x" });
  check("sw: POST request is NOT intercepted", post.responded === false);
  const shell = await runFetch({ method: "GET", mode: "same-origin", url: "http://localhost/styles.css?v=" + VM });
  check("sw: shell asset served from cache", shell.responded === true && shell.res && shell.res.body === "cached:styles.css?v=" + VM, shell.res && shell.res.body);
  const nav = await runFetch({ method: "GET", mode: "navigate", url: "http://localhost/" });
  check("sw: offline navigation falls back to cached /", nav.responded === true && nav.res && nav.res.body === "cached:/", nav.res && nav.res.body);
  const other = await runFetch({ method: "GET", mode: "same-origin", url: "http://localhost/og-image.png" });
  check("sw: other same-origin asset passes through", other.responded === false);

  console.log("--- unique errors (" + errors.length + ") ---");
  const seen = new Set();
  for (const e of errors) {
    const key = String(e).split("\n")[0].slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(" * " + key);
  }
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
