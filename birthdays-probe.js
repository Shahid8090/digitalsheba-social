#!/usr/bin/env node
/* DigitalSheba — birthdays functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client holding six fake
 * friends with different birthdays, then opens the Friends tab and checks the
 * "Birthdays" section: only friends with a birthday in the next 30 days show,
 * sorted nearest-first, with Today/Tomorrow/in-N-days labels and ages, and the
 * Wish button opens a chat with that friend.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node birthdays-probe.js [dir]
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
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };

function pad(n) { return String(n).padStart(2, "0"); }
function dobStr(offsetDays, ageYears) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return (d.getFullYear() - ageYears) + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
function mkPeer(n, name, username, dob) {
  return { id: "22222222-3333-4444-5555-66666666666" + n, name, username, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob, created_at: new Date().toISOString() };
}
const PEER_TODAY = mkPeer(1, "Today Friend", "today_friend", dobStr(0, 26));
const PEER_TOMORROW = mkPeer(2, "Tomorrow Friend", "tomorrow_friend", dobStr(1, 25));
const PEER_SOON = mkPeer(3, "Soon Friend", "soon_friend", dobStr(5, 27));
const PEER_FAR = mkPeer(4, "Far Friend", "far_friend", dobStr(45, 28));
const PEER_NODOB = mkPeer(5, "No Dob Friend", "nodob_friend", null);
const PEER_NOTFRIEND = mkPeer(6, "Stranger Friend", "stranger_friend", dobStr(0, 30));
const FRIENDS = [PEER_TODAY, PEER_TOMORROW, PEER_SOON, PEER_FAR, PEER_NODOB];
const ALL_PEERS = [...FRIENDS, PEER_NOTFRIEND];
const FRIEND_REQUESTS = FRIENDS.map((p, i) => ({
  id: "fr" + i, sender_id: p.id, receiver_id: FAKE_USER.id, status: "accepted",
  created_at: new Date(Date.now() - 86400000).toISOString(),
}));

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._inVals = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; }
  in(c, vals) { this._inVals = vals; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else data = null;
    } else if (this.table === "profiles") {
      if (this._inVals) data = ALL_PEERS.filter((p) => this._inVals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = [{ ...FAKE_PROFILE }, ...ALL_PEERS.map((p) => ({ ...p }))];
    } else if (this.table === "friend_requests") {
      data = FRIEND_REQUESTS.map((r) => ({ ...r }));
    } else if (this.table === "follows") {
      data = [];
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
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // ---- friends tab ----
  window.location.hash = "#people/friends";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(700);
  check("people page opens", !doc.getElementById("page-people").classList.contains("hidden"));
  const bRows = [...doc.querySelectorAll("#peopleList .birthday-row")];
  check("birthdays section shows 3 rows (today/tomorrow/+5d)", bRows.length === 3, "got " + bRows.length);
  const title = doc.querySelector("#peopleList .section-title");
  check("birthdays title present", !!title && title.textContent.indexOf("Birthdays") !== -1, title && title.textContent);
  if (bRows.length === 3) {
    check("row 1 is today, turns 26", bRows[0].textContent.indexOf("Today") !== -1 && bRows[0].textContent.indexOf("Turns 26") !== -1, bRows[0].textContent);
    check("row 2 is tomorrow, turns 25", bRows[1].textContent.indexOf("Tomorrow") !== -1 && bRows[1].textContent.indexOf("Turns 25") !== -1, bRows[1].textContent);
    check("row 3 is in 5 days, turns 27", bRows[2].textContent.indexOf("in 5 days") !== -1 && bRows[2].textContent.indexOf("Turns 27") !== -1, bRows[2].textContent);
    const bText = bRows.map((r) => r.textContent).join(" | ");
    check("far (45d), no-dob and non-friend excluded from birthday rows",
      bText.indexOf("Far Friend") === -1 &&
      bText.indexOf("No Dob Friend") === -1 &&
      bText.indexOf("Stranger Friend") === -1,
      "birthday rows: " + bText);
  }
  const friendRows = [...doc.querySelectorAll("#peopleList .person-row:not(.birthday-row)")];
  check("all 5 friends still listed below", friendRows.length === 5, "got " + friendRows.length);

  // ---- Wish button opens chat ----
  const wishBtn = bRows[0] && bRows[0].querySelector(".person-actions .btn");
  check("Wish button exists on birthday row", !!wishBtn && wishBtn.textContent.trim() === "Wish", wishBtn && wishBtn.textContent);
  if (wishBtn) wishBtn.click();
  await sleep(600);
  check("Wish opens chat with Today Friend",
    doc.getElementById("chatPeerName").textContent.indexOf("Today Friend") !== -1 &&
    !doc.getElementById("chatWindowCol").classList.contains("hidden"),
    doc.getElementById("chatPeerName").textContent);

  // ---- birthday row click opens profile ----
  window.location.hash = "#people/friends";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(700);
  const bRows2 = [...doc.querySelectorAll("#peopleList .birthday-row")];
  const infoBtn = bRows2[2] && bRows2[2].querySelector(".person-info");
  if (infoBtn) infoBtn.click();
  await sleep(600);
  check("birthday row click opens that profile",
    !doc.getElementById("page-profile").classList.contains("hidden") &&
    window.location.hash.indexOf(PEER_SOON.id) !== -1,
    window.location.hash);

  console.log("--- unique errors (" + errors.length + ") ---");
  const seen = new Set();
  for (const e of errors) {
    const key = String(e).split("\n")[0].slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(" * " + key);
  }
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
