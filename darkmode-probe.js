#!/usr/bin/env node
/* DigitalSheba — Dark mode functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * theme end-to-end: light default, top-bar moon/sun toggle, Settings switch,
 * localStorage ds_theme persistence, theme-color meta sync, OS
 * prefers-color-scheme default (no saved choice), and saved choice beating
 * the OS preference. Also checks the dark palette + early-theme script exist
 * in the static files.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node darkmode-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");

const errors = [];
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
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};

// Boot the app with a chosen OS colour-scheme preference and optional saved theme.
async function boot(osDark, savedTheme) {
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
    matches: q.indexOf("prefers-color-scheme: dark") !== -1 ? osDark : false,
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

  if (savedTheme) window.localStorage.setItem("ds_theme", savedTheme);
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1500);
  return window;
}
function themeColor(win) {
  const m = win.document.getElementById("themeColorMeta");
  return m ? m.getAttribute("content") : null;
}
function isDark(win) { return win.document.documentElement.getAttribute("data-theme") === "dark"; }

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  check("theme-color meta has id themeColorMeta", html.indexOf('id="themeColorMeta"') !== -1);
  check("early-theme inline script in <head>", html.indexOf("ds_theme") !== -1 && html.indexOf("prefers-color-scheme: dark") !== -1);
  const darkBlock = (css.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\}/) || [])[1] || "";
  check("dark palette block exists in styles.css", darkBlock.length > 0);
  check("dark --bg is #18191a", darkBlock.indexOf("--bg: #18191a") !== -1, darkBlock.slice(0, 120));
  check("dark --card is #242526", darkBlock.indexOf("--card: #242526") !== -1);
  check("dark --text is #e4e6eb", darkBlock.indexOf("--text: #e4e6eb") !== -1);
  check("dark color-scheme declared", darkBlock.indexOf("color-scheme: dark") !== -1);
  check("setup-warn has a dark override", css.indexOf('[data-theme="dark"] .setup-warn') !== -1);

  // ---------- boot A: light OS, no saved choice -> light ----------
  const wA = await boot(false, null);
  const docA = wA.document;
  check("boot A: appView visible", !docA.getElementById("appView").classList.contains("hidden"));
  check("boot A: default is light (no data-theme)", !isDark(wA));
  check("boot A: theme-color is #ffffff", themeColor(wA) === "#ffffff", themeColor(wA));
  const dtA = docA.getElementById("darkToggle");
  check("boot A: Settings switch unchecked", dtA && dtA.checked === false);
  const moonHtml = docA.getElementById("themeBtn").innerHTML;

  // top-bar toggle -> dark
  docA.getElementById("themeBtn").click();
  await sleep(200);
  check("toggle: data-theme=dark after moon click", isDark(wA));
  check("toggle: ds_theme saved as dark", wA.localStorage.getItem("ds_theme") === "dark", wA.localStorage.getItem("ds_theme"));
  check("toggle: theme-color is #18191a", themeColor(wA) === "#18191a", themeColor(wA));
  check("toggle: Settings switch now checked", dtA.checked === true);
  check("toggle: top-bar icon switched to sun", docA.getElementById("themeBtn").innerHTML !== moonHtml);

  // Settings page reflects the dark state, and its switch turns it back off
  wA.location.hash = "#settings";
  wA.dispatchEvent(new wA.Event("hashchange"));
  await sleep(500);
  check("settings page: darkToggle still checked in dark mode", docA.getElementById("darkToggle").checked === true);
  const dt2 = docA.getElementById("darkToggle");
  dt2.checked = false;
  dt2.dispatchEvent(new wA.Event("change", { bubbles: true }));
  await sleep(200);
  check("settings switch off: back to light", !isDark(wA));
  check("settings switch off: ds_theme saved as light", wA.localStorage.getItem("ds_theme") === "light");
  check("settings switch off: theme-color back to #ffffff", themeColor(wA) === "#ffffff", themeColor(wA));
  check("settings switch off: top-bar icon back to moon", docA.getElementById("themeBtn").innerHTML === moonHtml);

  // Settings switch on again -> dark (round-trip through the switch)
  dt2.checked = true;
  dt2.dispatchEvent(new wA.Event("change", { bubbles: true }));
  await sleep(200);
  check("settings switch on: dark again", isDark(wA) && wA.localStorage.getItem("ds_theme") === "dark");
  wA.close();

  // ---------- boot B: dark OS, no saved choice -> dark by default ----------
  const wB = await boot(true, null);
  check("boot B: OS dark preference -> dark by default", isDark(wB));
  check("boot B: theme-color is #18191a", themeColor(wB) === "#18191a", themeColor(wB));
  check("boot B: Settings switch checked", wB.document.getElementById("darkToggle").checked === true);
  wB.close();

  // ---------- boot C: dark OS, saved light -> saved choice wins ----------
  const wC = await boot(true, "light");
  check("boot C: saved light beats dark OS preference", !isDark(wC));
  check("boot C: theme-color stays #ffffff", themeColor(wC) === "#ffffff", themeColor(wC));
  wC.close();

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
