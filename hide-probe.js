#!/usr/bin/env node
/* DigitalSheba — Hide post functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client that returns
 * two fake peer posts, then drives Hide post end-to-end: menu -> Hide,
 * card disappears, localStorage persists, Undo restores, Hidden posts page
 * lists it, Unhide clears it, Settings count tracks it.
 * Usage: NODE_PATH=/tmp/smoke-node/node_modules node hide-probe.js [dir]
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
function fakePost(id, content, minsAgo) {
  return {
    id, user_id: FAKE_PEER.id, content, image_url: null, video_url: null,
    created_at: new Date(now - minsAgo * 60000).toISOString(),
    visibility: "public", shared_post_id: null, is_edited: false, tagged: [],
    location: null, feeling: null, bg_color: null, is_poll: false, group_id: null,
    profiles: { ...FAKE_PEER }, likes: [], comments: [], poll_options: [], poll_votes: [],
  };
}
const FAKE_POSTS = [
  fakePost("aaaaaaaa-1111-2222-3333-444444444444", "First fake post about the morning market", 60),
  fakePost("bbbbbbbb-1111-2222-3333-444444444444", "Second fake post about evening tea", 30),
];

class Query {
  constructor(table) { this.table = table; this._single = false; this._in = null; }
  select() { return this; }
  eq() { return this; } neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { return this; }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
    else if (this.table === "posts") {
      data = FAKE_POSTS.map((p) => ({ ...p }));
      if (this._in) data = data.filter((p) => this._in.vals.indexOf(p[this._in.col]) !== -1);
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
  const hiddenStored = () => {
    try { return JSON.parse(window.localStorage.getItem("ds_hidden_posts_" + FAKE_USER.id) || "[]"); } catch (e) { return null; }
  };
  const feedCards = () => [...doc.querySelectorAll("#feedList .post-card")];
  const goTo = async (hash) => {
    window.location.hash = hash;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(600);
  };
  const hideFirstCard = async () => {
    const card = feedCards()[0];
    if (!card) return null;
    const menuBtn = card.querySelector(".post-menu-btn");
    if (!menuBtn) return null;
    menuBtn.click();
    await sleep(250);
    const hideBtn = [...card.querySelectorAll(".post-menu-list button")]
      .find((b) => b.textContent.indexOf("Hide post") !== -1 && !b.closest(".post-menu-list").classList.contains("hidden"));
    if (!hideBtn) return null;
    hideBtn.click();
    await sleep(250);
    return card;
  };

  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await goTo("#feed");
  check("feed renders 2 fake posts", feedCards().length === 2, "got " + feedCards().length);
  check("hidden store starts empty", JSON.stringify(hiddenStored()) === "[]", JSON.stringify(hiddenStored()));

  // hide the first card
  const firstId = feedCards()[0] && feedCards()[0].getAttribute("data-post-id");
  const otherId = (FAKE_POSTS.find((p) => p.id !== firstId) || {}).id;
  const hiddenCard = await hideFirstCard();
  check("Hide post menu item works", !!hiddenCard);
  check("card removed from feed", feedCards().length === 1, "got " + feedCards().length);
  check("remaining card is the other post", feedCards()[0] && feedCards()[0].getAttribute("data-post-id") === otherId);
  check("hidden id persisted", Array.isArray(hiddenStored()) && hiddenStored().indexOf(firstId) !== -1, JSON.stringify(hiddenStored()));
  const undoBtn = doc.querySelector("#toastWrap .toast-action");
  check("toast shows Undo action", !!undoBtn && undoBtn.textContent === "Undo");

  // Undo restores the post
  if (undoBtn) undoBtn.click();
  await sleep(700);
  check("Undo restores 2 cards", feedCards().length === 2, "got " + feedCards().length);
  check("hidden store cleared after Undo", JSON.stringify(hiddenStored()) === "[]", JSON.stringify(hiddenStored()));

  // hide again, then check Settings count + Hidden page
  await hideFirstCard();
  check("hide again leaves 1 card", feedCards().length === 1, "got " + feedCards().length);
  await goTo("#settings");
  const count = (doc.getElementById("setHiddenCount") || {}).textContent;
  check("settings Hidden count is 1", count !== "0" && count !== "০", "count=" + count);
  const hiddenRow = doc.querySelector('#page-settings [data-nav="hidden"]');
  check("settings Hidden posts row exists", !!hiddenRow);
  if (hiddenRow) hiddenRow.click();
  await sleep(600);
  check("hidden page visible", !doc.getElementById("page-hidden").classList.contains("hidden"));
  const rows = [...doc.querySelectorAll("#hiddenList .person-row")];
  check("hidden page lists 1 row", rows.length === 1, "got " + rows.length);
  check("hidden row shows post snippet", rows[0] && rows[0].textContent.trim().length > 0);
  check("hidden empty state hidden", doc.getElementById("hiddenEmpty").classList.contains("hidden"));

  // Unhide from the Hidden page
  const unhideBtn = doc.querySelector("#hiddenList [data-unhide-post]");
  check("Unhide button present", !!unhideBtn);
  if (unhideBtn) unhideBtn.click();
  await sleep(600);
  check("hidden list empties after Unhide", doc.querySelectorAll("#hiddenList .person-row").length === 0);
  check("hidden empty state shows", !doc.getElementById("hiddenEmpty").classList.contains("hidden"));
  check("hidden store cleared after Unhide", JSON.stringify(hiddenStored()) === "[]", JSON.stringify(hiddenStored()));

  // feed shows the post again on revisit
  await goTo("#feed");
  check("feed shows 2 cards again", feedCards().length === 2, "got " + feedCards().length);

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
