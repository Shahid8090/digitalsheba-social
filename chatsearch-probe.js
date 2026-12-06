#!/usr/bin/env node
/* DigitalSheba — chat search (search in conversation) functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client that returns
 * four fake messages with distinct content, then drives the chat search UI
 * end-to-end: open bar, filter by text (case-insensitive), result count,
 * no-results empty state, clear, close, and reset on chat switch.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node chatsearch-probe.js [dir]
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
const FAKE_PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const now = Date.now();
const FAKE_MESSAGES = [
  { id: "aaaaaaaa-1111-2222-3333-444444444444", sender_id: FAKE_PEER.id, receiver_id: FAKE_USER.id, content: "Hello, how are you?", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: new Date(now - 240000).toISOString() },
  { id: "bbbbbbbb-1111-2222-3333-444444444444", sender_id: FAKE_USER.id, receiver_id: FAKE_PEER.id, content: "Let us meet tomorrow at the market", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: new Date(now - 180000).toISOString() },
  { id: "cccccccc-1111-2222-3333-444444444444", sender_id: FAKE_PEER.id, receiver_id: FAKE_USER.id, content: "I bought fresh mangoes today", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: new Date(now - 120000).toISOString() },
  { id: "dddddddd-1111-2222-3333-444444444444", sender_id: FAKE_USER.id, receiver_id: FAKE_PEER.id, content: "Great, see you at five", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: new Date(now - 60000).toISOString() },
];
const insertedRows = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; }
  select() { return this; }
  eq() { return this; } neq() { return this; } in() { return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { insertedRows.push({ table: this.table, row }); return this; }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
    else if (this.table === "messages") data = FAKE_MESSAGES.map((m) => ({ ...m }));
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

async function main() {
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

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = window.document;
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };
  const visibleRows = () => [...doc.querySelectorAll("#chatMessages .msg-row")].filter((r) => !r.classList.contains("hidden"));
  const visibleTexts = () => visibleRows().map((r) => (r.querySelector(".msg-bubble") || {}).textContent || "");
  const setSearch = async (q) => {
    const inp = doc.getElementById("chatSearchInput");
    inp.value = q;
    inp.dispatchEvent(new window.Event("input", { bubbles: true }));
    await sleep(150);
  };

  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // open Messages, open the fake conversation
  window.location.hash = "#messages";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(500);
  const convRow = doc.querySelector(".conv-row");
  check("conversation row renders", !!convRow);
  if (convRow) convRow.click();
  await sleep(600);
  check("chat renders 4 message rows", doc.querySelectorAll("#chatMessages .msg-row").length === 4,
    "got " + doc.querySelectorAll("#chatMessages .msg-row").length);

  // search UI present, bar hidden at first
  check("chat search button exists", !!doc.getElementById("chatSearchBtn"));
  check("search bar hidden initially", doc.getElementById("chatSearchBar").classList.contains("hidden"));
  check("search input placeholder i18n", doc.getElementById("chatSearchInput").placeholder === "Search in conversation…",
    doc.getElementById("chatSearchInput").placeholder);

  // open the search bar
  doc.getElementById("chatSearchBtn").click();
  await sleep(150);
  check("search bar opens on button click", !doc.getElementById("chatSearchBar").classList.contains("hidden"));
  check("count hidden with empty query", doc.getElementById("chatSearchCount").classList.contains("hidden"));

  // filter: one match, case-insensitive
  await setSearch("mango");
  check("search 'mango': 1 visible row", visibleRows().length === 1, "got " + visibleRows().length);
  check("search 'mango': right row shown", visibleTexts()[0].indexOf("mangoes") !== -1, visibleTexts()[0]);
  check("count shows '1 result'", doc.getElementById("chatSearchCount").textContent === "1 result",
    doc.getElementById("chatSearchCount").textContent);
  await setSearch("MANGO");
  check("search 'MANGO' (case-insensitive): 1 visible row", visibleRows().length === 1);
  await setSearch("tomorrow");
  check("search 'tomorrow': 1 visible row", visibleRows().length === 1);
  check("search 'tomorrow': right row shown", visibleTexts()[0].indexOf("market") !== -1, visibleTexts()[0]);

  // "you" appears in 2 messages (m1 "how are you", m4 "see you")
  await setSearch("you");
  check("search 'you': 2 visible rows", visibleRows().length === 2, "got " + visibleRows().length);
  check("count shows '2 results'", doc.getElementById("chatSearchCount").textContent === "2 results",
    doc.getElementById("chatSearchCount").textContent);

  // menu words must NOT match (bubble-only matching): no bubble contains "reply"
  await setSearch("reply");
  check("search 'reply' (menu word): 0 visible rows", visibleRows().length === 0, "got " + visibleRows().length);
  check("no-results empty state shows", !!doc.getElementById("chatSearchEmpty"));
  check("no-results text names the query",
    (doc.getElementById("chatSearchEmpty") || {}).textContent === "No messages match \"reply\"",
    (doc.getElementById("chatSearchEmpty") || {}).textContent);

  // clear the query: everything back
  await setSearch("");
  check("clear query: all 4 rows visible", visibleRows().length === 4, "got " + visibleRows().length);
  check("count hidden after clear", doc.getElementById("chatSearchCount").classList.contains("hidden"));
  check("no-results empty state gone", !doc.getElementById("chatSearchEmpty"));

  // close button hides the bar and clears the filter
  await setSearch("mango");
  check("re-search 'mango': 1 visible row", visibleRows().length === 1);
  doc.getElementById("chatSearchClose").click();
  await sleep(150);
  check("close button hides the bar", doc.getElementById("chatSearchBar").classList.contains("hidden"));
  check("close button restores all rows", visibleRows().length === 4, "got " + visibleRows().length);

  // search again, then leave and re-enter the chat: filter must reset
  doc.getElementById("chatSearchBtn").click();
  await sleep(150);
  await setSearch("mango");
  check("search again 'mango': 1 visible row", visibleRows().length === 1);
  doc.getElementById("chatBackBtn").click();
  await sleep(300);
  const convRow2 = doc.querySelector(".conv-row");
  check("back to chat list", !!convRow2);
  if (convRow2) convRow2.click();
  await sleep(600);
  check("reopen chat: search bar hidden", doc.getElementById("chatSearchBar").classList.contains("hidden"));
  check("reopen chat: all 4 rows visible", visibleRows().length === 4, "got " + visibleRows().length);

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
