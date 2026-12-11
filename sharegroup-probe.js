#!/usr/bin/env node
/* DigitalSheba — Share post to group functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client, then drives
 * Share -> "Share to a group" end-to-end: picker opens, lists my groups
 * with member counts, search filters, Share inserts a posts row with
 * shared_post_id + group_id, toast offers "View group", which opens the
 * group page.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node sharegroup-probe.js [dir]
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
const FAKE_PEER2 = { id: "33333333-4444-5555-6666-777777777777", name: "Second Peer", username: "second_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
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
const FAKE_GROUPS = [
  { id: "g1111111-1111-2222-3333-444444444444", name: "Dhaka Foodies", description: "Food lovers of Dhaka", created_by: FAKE_USER.id, created_at: new Date(now - 86400000).toISOString() },
  { id: "g2222222-1111-2222-3333-444444444444", name: "Morning Walkers", description: "Early risers", created_by: FAKE_PEER.id, created_at: new Date(now - 43200000).toISOString() },
  { id: "g3333333-1111-2222-3333-444444444444", name: "Book Club", description: "Readers only", created_by: FAKE_PEER2.id, created_at: new Date(now - 10000000).toISOString() },
];
const FAKE_MEMBERSHIPS = [
  { group_id: FAKE_GROUPS[0].id, user_id: FAKE_USER.id, role: "admin", profiles: { ...FAKE_PROFILE } },
  { group_id: FAKE_GROUPS[0].id, user_id: FAKE_PEER.id, role: "member", profiles: { ...FAKE_PEER } },
  { group_id: FAKE_GROUPS[0].id, user_id: FAKE_PEER2.id, role: "member", profiles: { ...FAKE_PEER2 } },
  { group_id: FAKE_GROUPS[1].id, user_id: FAKE_USER.id, role: "member", profiles: { ...FAKE_PROFILE } },
  { group_id: FAKE_GROUPS[2].id, user_id: FAKE_PEER.id, role: "admin", profiles: { ...FAKE_PEER } },
];
const insertedPosts = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._eq = {}; this._in = null; this._neq = null; }
  select() { return this; }
  eq(col, val) { this._eq[col] = val; return this; }
  neq(col, val) { this._neq = { col, val }; return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    if (this.table === "posts") insertedPosts.push(row);
    return this;
  }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  _applyEq(rows) {
    let out = rows.slice();
    for (const col of Object.keys(this._eq)) out = out.filter((r) => r[col] === this._eq[col]);
    if (this._in) out = out.filter((r) => this._in.vals.indexOf(r[this._in.col]) !== -1);
    if (this._neq) out = out.filter((r) => r[this._neq.col] !== this._neq.val);
    return out;
  }
  then(res) {
    let data = [];
    if (this.table === "profiles") {
      data = this._single ? { ...FAKE_PROFILE } : [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
      if (!this._single) data = this._applyEq(data);
    } else if (this.table === "posts") {
      data = this._applyEq(FAKE_POSTS.map((p) => ({ ...p })));
    } else if (this.table === "groups") {
      data = this._applyEq(FAKE_GROUPS.map((g) => ({ ...g })));
      if (this._single) data = data[0] || null;
    } else if (this.table === "group_members") {
      data = this._applyEq(FAKE_MEMBERSHIPS.map((m) => ({ ...m })));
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
  const feedCards = () => [...doc.querySelectorAll("#feedList .post-card")];
  const goTo = async (hash) => {
    window.location.hash = hash;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(600);
  };

  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await goTo("#feed");
  check("feed renders 2 fake posts", feedCards().length === 2, "got " + feedCards().length);

  // open the share sheet from the first card
  const shareBtn = feedCards()[0].querySelector('[data-act-label="share"]');
  check("share button present", !!shareBtn);
  if (shareBtn) shareBtn.click();
  await sleep(250);
  check("share sheet opens", !doc.getElementById("shareSheetModal").classList.contains("hidden"));
  const groupOpt = doc.getElementById("shareGroupBtn");
  check("'Share to a group' option present", !!groupOpt && groupOpt.textContent.indexOf("Share to a group") !== -1);
  if (groupOpt) groupOpt.click();
  await sleep(500);
  check("share sheet closes", doc.getElementById("shareSheetModal").classList.contains("hidden"));
  check("share-group picker opens", !doc.getElementById("shareGroupModal").classList.contains("hidden"));

  // picker lists MY groups only (2 of 3 fake groups; Book Club excluded)
  const pickerRows = () => [...doc.querySelectorAll("#shareGroupList .person-row")];
  check("picker lists 2 groups", pickerRows().length === 2, "got " + pickerRows().length);
  check("picker lists Dhaka Foodies", pickerRows()[0] && pickerRows()[0].textContent.indexOf("Dhaka Foodies") !== -1);
  check("Foodies shows 3 members", pickerRows()[0] && pickerRows()[0].textContent.indexOf("3 members") !== -1, pickerRows()[0] ? pickerRows()[0].textContent : "no row");
  check("picker lists Morning Walkers", pickerRows()[1] && pickerRows()[1].textContent.indexOf("Morning Walkers") !== -1);
  check("Walkers shows 1 member", pickerRows()[1] && pickerRows()[1].textContent.indexOf("1 member") !== -1, pickerRows()[1] ? pickerRows()[1].textContent : "no row");
  check("Book Club NOT listed", !pickerRows().some((r) => r.textContent.indexOf("Book Club") !== -1));
  check("empty state hidden", doc.getElementById("shareGroupEmpty").classList.contains("hidden"));

  // search filters
  const search = doc.getElementById("shareGroupSearch");
  search.value = "walk";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("search 'walk' shows 1 row", pickerRows().length === 1, "got " + pickerRows().length);
  check("search 'walk' shows Morning Walkers", pickerRows()[0] && pickerRows()[0].textContent.indexOf("Morning Walkers") !== -1);
  search.value = "zzz";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("search 'zzz' shows 0 rows", pickerRows().length === 0, "got " + pickerRows().length);
  check("empty state shows on no match", !doc.getElementById("shareGroupEmpty").classList.contains("hidden"));
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("clearing search shows 2 rows again", pickerRows().length === 2, "got " + pickerRows().length);

  // share the post to Dhaka Foodies
  const shareToBtn = pickerRows()[0].querySelector(".person-actions button");
  check("Share button present", !!shareToBtn && shareToBtn.textContent.trim() === "Share");
  if (shareToBtn) shareToBtn.click();
  await sleep(500);
  check("one post insert recorded", insertedPosts.length === 1, "got " + insertedPosts.length);
  const ins = insertedPosts[0] || {};
  check("insert user is me", ins.user_id === FAKE_USER.id, "user=" + ins.user_id);
  check("insert shared_post_id is the original", FAKE_POSTS.some((p)=>p.id===ins.shared_post_id), "shared=" + ins.shared_post_id);
  check("insert group_id is Foodies", ins.group_id === FAKE_GROUPS[0].id, "group=" + ins.group_id);
  check("insert visibility public", ins.visibility === "public", "vis=" + ins.visibility);
  check("picker closes after share", doc.getElementById("shareGroupModal").classList.contains("hidden"));
  const toast = doc.querySelector("#toastWrap .toast");
  check("toast says Shared to Dhaka Foodies", !!toast && toast.textContent.indexOf("Shared to Dhaka Foodies") !== -1, toast ? toast.textContent : "no toast");
  const viewGroupBtn = doc.querySelector("#toastWrap .toast-action");
  check("toast offers View group", !!viewGroupBtn && viewGroupBtn.textContent === "View group");

  // View group from the toast opens the group page
  if (viewGroupBtn) viewGroupBtn.click();
  await sleep(800);
  check("group page visible", !doc.getElementById("page-group").classList.contains("hidden"));
  check("group name is Dhaka Foodies", (doc.getElementById("grpName") || {}).textContent === "Dhaka Foodies", (doc.getElementById("grpName") || {}).textContent);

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
