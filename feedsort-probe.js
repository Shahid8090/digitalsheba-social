#!/usr/bin/env node
/* DigitalSheba — feed-sort probe (v6.5).
 * Boots the real app in jsdom with a stubbed Supabase client: me has three
 * own posts — A (newest, 0 likes, 0 comments), C (middle, 5 likes),
 * B (oldest, 10 likes + 3 comments). Checks the feed renders Newest order
 * (A, C, B) by default, switches to Top order (B, C, A) on the "Top posts"
 * tab, switches back on "Newest", and persists the choice in localStorage
 * (ds_feed_sort) so a reload keeps Top order.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node feedsort-probe.js [dir]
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

function likes(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ user_id: "99999999-0000-0000-0000-0000000000" + String(i).padStart(2, "0"), type: "like" });
  return out;
}
function comments(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ id: "c" + i });
  return out;
}
function mkPost(tag, created, nLikes, nComments) {
  return {
    id: "post-" + tag, user_id: FAKE_USER.id, content: "POST-" + tag,
    image_url: null, video_url: null, created_at: created, visibility: "public",
    shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null,
    bg_color: null, is_poll: false, group_id: null,
    poll_options: [], poll_votes: [],
    profiles: { ...FAKE_PROFILE },
    likes: likes(nLikes), comments: comments(nComments),
  };
}
// DB order (created_at desc): A newest, C middle, B oldest.
const POSTS = [
  mkPost("A", "2026-12-05T10:00:00.000Z", 0, 0),
  mkPost("C", "2026-12-03T10:00:00.000Z", 5, 0),
  mkPost("B", "2026-12-01T10:00:00.000Z", 10, 3),
];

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
      data = this._apply([{ ...FAKE_PROFILE }]);
    } else if (this.table === "posts") {
      data = this._apply(POSTS.map((p) => ({ ...p })));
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

function bootDom(storedSort) {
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
  if (storedSort) window.localStorage.setItem("ds_feed_sort", storedSort);
  window.eval(configSrc);
  window.eval(appSrc);
  return window;
}

function feedOrder(window) {
  const cards = [...window.document.querySelectorAll("#feedList > *")];
  return cards.map((c) => {
    const m = c.textContent.match(/POST-[ABC]/);
    return m ? m[0] : "?";
  });
}

async function main() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };

  // ---- boot 1: default (Newest) ----
  let window = bootDom(null);
  let doc = window.document;
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  check("feed page open", !doc.getElementById("page-feed").classList.contains("hidden"));
  check("sort tabs present", !!doc.getElementById("feedSortTabs"));
  check("Newest tab active by default",
    doc.querySelector('#feedSortTabs [data-fsort="newest"]').classList.contains("active") &&
    !doc.querySelector('#feedSortTabs [data-fsort="top"]').classList.contains("active"));
  check("3 posts rendered", doc.querySelectorAll("#feedList > *").length === 3,
    "got " + doc.querySelectorAll("#feedList > *").length);
  check("default order is Newest: A, C, B", JSON.stringify(feedOrder(window)) === JSON.stringify(["POST-A", "POST-C", "POST-B"]),
    JSON.stringify(feedOrder(window)));

  // ---- switch to Top posts ----
  doc.querySelector('#feedSortTabs [data-fsort="top"]').click();
  await sleep(300);
  check("Top tab active after click",
    doc.querySelector('#feedSortTabs [data-fsort="top"]').classList.contains("active") &&
    !doc.querySelector('#feedSortTabs [data-fsort="newest"]').classList.contains("active"));
  check("Top order: B, C, A (engagement 16, 5, 0)", JSON.stringify(feedOrder(window)) === JSON.stringify(["POST-B", "POST-C", "POST-A"]),
    JSON.stringify(feedOrder(window)));
  check("choice persisted in localStorage", window.localStorage.getItem("ds_feed_sort") === "top");
  check("no extra fetch needed: still 3 posts", doc.querySelectorAll("#feedList > *").length === 3);

  // ---- switch back to Newest ----
  doc.querySelector('#feedSortTabs [data-fsort="newest"]').click();
  await sleep(300);
  check("back to Newest order: A, C, B", JSON.stringify(feedOrder(window)) === JSON.stringify(["POST-A", "POST-C", "POST-B"]),
    JSON.stringify(feedOrder(window)));
  check("choice persisted as newest", window.localStorage.getItem("ds_feed_sort") === "newest");
  window.close();

  // ---- boot 2: stored "top" restores Top order ----
  window = bootDom("top");
  doc = window.document;
  await sleep(1500);
  check("reload with stored top: Top tab active",
    doc.querySelector('#feedSortTabs [data-fsort="top"]').classList.contains("active"));
  check("reload with stored top: order B, C, A", JSON.stringify(feedOrder(window)) === JSON.stringify(["POST-B", "POST-C", "POST-A"]),
    JSON.stringify(feedOrder(window)));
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
