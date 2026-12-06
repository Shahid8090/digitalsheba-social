#!/usr/bin/env node
/* DigitalSheba — chat-filter probe (v6.6).
 * Boots the real app in jsdom with a stubbed Supabase client: me has two
 * conversations — Ayesha (1 unread incoming message, newest) and Babu
 * (read, older). Checks the Chats page renders both rows on the "All" tab,
 * only Ayesha (with badge) on the "Unread" tab, back to both on "All",
 * clicking a row opens the chat window, and with everything read the
 * "Unread" tab shows the "No unread chats" empty state.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node convfilter-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: "2026-11-01T00:00:00.000Z" };
const PEER_A = { id: "aaaaaaaa-1111-2222-3333-444444444444", name: "Ayesha Khatun", username: "ayesha", avatar_url: null, verified: false, show_active: true, created_at: "2026-11-02T00:00:00.000Z" };
const PEER_B = { id: "bbbbbbbb-1111-2222-3333-444444444444", name: "Babu Mia", username: "babu", avatar_url: null, verified: false, show_active: true, created_at: "2026-11-03T00:00:00.000Z" };

function mkMsgs(allRead) {
  return [
    { id: "m1", sender_id: PEER_A.id, receiver_id: FAKE_USER.id, content: "MSG-AYESHA",
      image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null,
      is_read: !!allRead, created_at: "2026-12-05T10:00:00.000Z" },
    { id: "m2", sender_id: FAKE_USER.id, receiver_id: PEER_B.id, content: "MSG-BABU",
      image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null,
      is_read: true, created_at: "2026-12-04T10:00:00.000Z" },
  ];
}
let MSGS = mkMsgs(false);

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._inCol = null; this._inVals = null; this._or = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v, "eq"]); return this; }
  neq(c, v) { this._filters.push([c, v, "neq"]); return this; }
  in(c, vals) { this._inCol = c; this._inVals = vals; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or(s) { this._or = s; return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  _apply(rows) {
    let out = rows.slice();
    if (this._inVals) out = out.filter((r) => this._inVals.indexOf(r[this._inCol]) !== -1);
    this._filters.forEach(([c, v, op]) => {
      out = out.filter((r) => (op === "eq" ? r[c] === v : r[c] !== v));
    });
    return out;
  }
  then(res) {
    if (this._op === "insert") { res({ data: [this._row], error: null, count: 1 }); return undefined; }
    if (this._op === "update" || this._op === "delete") { res({ data: [], error: null, count: 0 }); return undefined; }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else data = null;
    } else if (this.table === "profiles") {
      data = this._apply([{ ...PEER_A }, { ...PEER_B }]);
    } else if (this.table === "messages") {
      data = this._apply(MSGS.map((m) => ({ ...m })));
    }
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

function bootDom(allRead) {
  MSGS = mkMsgs(allRead);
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
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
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
  window.eval(configSrc);
  window.eval(appSrc);
  return window;
}

function convNames(window) {
  return [...window.document.querySelectorAll("#convList .conv-row .conv-name")].map((n) => n.textContent.trim());
}
function convRows(window) {
  return [...window.document.querySelectorAll("#convList .conv-row")];
}

async function openMessages(window) {
  const doc = window.document;
  doc.querySelector('[data-nav="messages"]').click();
  await new Promise((r) => setTimeout(r, 800));
}

async function main() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };

  // ---- boot 1: one unread conversation ----
  let window = bootDom(false);
  let doc = window.document;
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await openMessages(window);
  check("messages page open", !doc.getElementById("page-messages").classList.contains("hidden"));
  check("conv tabs present", !!doc.getElementById("convTabs"));
  check("All tab active by default",
    doc.querySelector('#convTabs [data-ctab="all"]').classList.contains("active") &&
    !doc.querySelector('#convTabs [data-ctab="unread"]').classList.contains("active"));
  check("All tab: 2 conversations", convRows(window).length === 2, "got " + convRows(window).length);
  check("All tab order: Ayesha, Babu (newest first)", JSON.stringify(convNames(window)) === JSON.stringify(["Ayesha Khatun", "Babu Mia"]),
    JSON.stringify(convNames(window)));
  check("Ayesha row has unread badge", !!convRows(window)[0].querySelector(".conv-badge"));
  check("Babu row has no badge", !convRows(window)[1].querySelector(".conv-badge"));

  // ---- switch to Unread ----
  doc.querySelector('#convTabs [data-ctab="unread"]').click();
  await sleep(300);
  check("Unread tab active after click",
    doc.querySelector('#convTabs [data-ctab="unread"]').classList.contains("active") &&
    !doc.querySelector('#convTabs [data-ctab="all"]').classList.contains("active"));
  check("Unread tab: 1 conversation", convRows(window).length === 1, "got " + convRows(window).length);
  check("Unread tab shows Ayesha only", JSON.stringify(convNames(window)) === JSON.stringify(["Ayesha Khatun"]),
    JSON.stringify(convNames(window)));
  check("Unread row keeps badge", !!convRows(window)[0].querySelector(".conv-badge"));
  check("empty state hidden while rows shown", doc.getElementById("convEmpty").classList.contains("hidden"));

  // ---- switch back to All ----
  doc.querySelector('#convTabs [data-ctab="all"]').click();
  await sleep(300);
  check("back to All: 2 conversations", convRows(window).length === 2);

  // ---- clicking a row opens the chat ----
  convRows(window)[0].click();
  await sleep(800);
  check("chat window opens on row click", !doc.getElementById("chatWindowCol").classList.contains("hidden"));
  check("chat peer is Ayesha", doc.getElementById("chatPeerName").textContent.indexOf("Ayesha") !== -1,
    doc.getElementById("chatPeerName").textContent);
  window.close();

  // ---- boot 2: everything read ----
  window = bootDom(true);
  doc = window.document;
  await sleep(1500);
  await openMessages(window);
  check("boot2 All tab: 2 conversations", convRows(window).length === 2, "got " + convRows(window).length);
  check("boot2 no badges when all read", !doc.querySelector("#convList .conv-badge"));
  doc.querySelector('#convTabs [data-ctab="unread"]').click();
  await sleep(300);
  check("boot2 Unread tab: 0 conversations", convRows(window).length === 0);
  check("boot2 empty state shown", !doc.getElementById("convEmpty").classList.contains("hidden"));
  check("boot2 empty heading is 'No unread chats'",
    (doc.querySelector("#convEmpty h3") || {}).textContent === "No unread chats",
    (doc.querySelector("#convEmpty h3") || {}).textContent);
  window.close();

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
