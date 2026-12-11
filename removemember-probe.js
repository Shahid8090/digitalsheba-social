#!/usr/bin/env node
/* DigitalSheba — remove-member (group admin) functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client holding one fake
 * group (peer is creator/admin, I am admin, one friend is a plain member),
 * with STATEFUL memberships so Remove really changes state. Then: Remove
 * button shows only on the plain member's row (not on me, not on the
 * creator), clicking it deletes group_members with group+user filters and
 * updates the member list/count in place, and a non-admin sees no Remove
 * buttons at all. Row click still opens the member's profile.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node removemember-probe.js [dir]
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
const FAKE_FRIEND = { id: "33333333-4444-5555-6666-777777777777", name: "Test Friend", username: "test_friend", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const GROUP_ID = "ffffffff-0000-1111-2222-333333333333";
const now = Date.now();
// peer is the creator (and admin); I am an admin too; friend is a plain member
const FAKE_GROUP = { id: GROUP_ID, name: "Test Group", description: "A group for testing", created_by: FAKE_PEER.id, created_at: new Date(now - 86400000).toISOString() };
let memberships = [
  { id: "m1", group_id: GROUP_ID, user_id: FAKE_PEER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PEER } },
  { id: "m2", group_id: GROUP_ID, user_id: FAKE_USER.id, role: "admin", created_at: new Date(now - 80000000).toISOString(), profiles: { ...FAKE_PROFILE } },
  { id: "m3", group_id: GROUP_ID, user_id: FAKE_FRIEND.id, role: "member", created_at: new Date(now - 70000000).toISOString(), profiles: { ...FAKE_FRIEND } },
];
const FAKE_GROUP_POST = {
  id: "dddddddd-0000-1111-2222-333333333333", user_id: FAKE_PEER.id, content: "Welcome to the group!",
  image_url: null, video_url: null, created_at: new Date(now - 60000).toISOString(),
  visibility: "public", shared_post_id: null, is_edited: false,
  tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: GROUP_ID,
  poll_options: [], poll_votes: [],
  profiles: { id: FAKE_PEER.id, name: "Test Peer", username: "test_peer", avatar_url: null, verified: false },
  likes: [], comments: [],
};
const insertedRows = [];
const deletedRows = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; } in() { return this; }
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
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "group_members") {
        const rows = Array.isArray(this._row) ? this._row : [this._row];
        rows.forEach((r) => memberships.push({ id: "m" + Date.now() + Math.random(), group_id: r.group_id, user_id: r.user_id, role: r.role || "member", created_at: new Date().toISOString(), profiles: r.user_id === FAKE_USER.id ? { ...FAKE_PROFILE } : (r.user_id === FAKE_FRIEND.id ? { ...FAKE_FRIEND } : { ...FAKE_PEER }) }));
      }
    }
    let deletedData = null;
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "group_members") {
        const gid = (this._filters.find((f) => f[0] === "group_id") || [])[1];
        const uid = (this._filters.find((f) => f[0] === "user_id") || [])[1];
        // Real Supabase delete().select() returns the deleted rows (B8 row-check)
        deletedData = memberships.filter((m) => m.group_id === gid && m.user_id === uid).map((m) => ({ id: m.id }));
        memberships = memberships.filter((m) => !(m.group_id === gid && m.user_id === uid));
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else if (this.table === "groups") data = this._op === "insert" ? { id: "ffffffff-0000-1111-2222-444444444444" } : { ...FAKE_GROUP };
      else if (this.table === "posts") data = this._op === "insert" ? { id: "eeeeeeee-0000-1111-2222-333333333333" } : null;
      else data = null;
    }
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }, { ...FAKE_FRIEND }];
    else if (this.table === "friend_requests") data = [{ id: "fr1", sender_id: FAKE_USER.id, receiver_id: FAKE_FRIEND.id, status: "accepted", created_at: new Date(now - 86400000).toISOString() }];
    else if (this.table === "groups") data = [{ ...FAKE_GROUP }];
    else if (this.table === "group_members" && deletedData) data = deletedData;
    else if (this.table === "group_members") data = memberships
      .filter((m) => this._filters.every((f) => {
        if (f[0] === "user_id") return m.user_id === f[1];
        if (f[0] === "group_id") return m.group_id === f[1];
        return true;
      }))
      .map((m) => ({ ...m, profiles: { ...(m.profiles || {}) } }));
    else if (this.table === "posts") data = [{ ...JSON.parse(JSON.stringify(FAKE_GROUP_POST)) }];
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

  // ---- groups list, open the group ----
  window.location.hash = "#groups";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(600);
  const mineRows = [...doc.querySelectorAll("#myGroupsList .group-row")];
  check("my groups shows the group (I am admin member)", mineRows.length === 1, "got " + mineRows.length);
  if (mineRows[0]) mineRows[0].click();
  await sleep(700);
  check("group page opens", !doc.getElementById("page-group").classList.contains("hidden"));
  check("group name shown", doc.getElementById("grpName").textContent === "Test Group");
  check("member list shows 3 members", doc.querySelectorAll("#grpMemberList .member-row").length === 3, "got " + doc.querySelectorAll("#grpMemberList .member-row").length);
  check("meta shows 3 members", doc.getElementById("grpMeta").textContent.indexOf("3 members") !== -1, doc.getElementById("grpMeta").textContent);
  check("Add members button visible for admin", !doc.getElementById("grpAddBtn").classList.contains("hidden"));

  // ---- Remove button visibility rules ----
  const wraps = [...doc.querySelectorAll("#grpMemberList .member-row-wrap")];
  check("3 member-row wraps", wraps.length === 3, "got " + wraps.length);
  const wrapFor = (name) => wraps.find((w) => w.textContent.indexOf(name) !== -1);
  const friendWrap = wrapFor("Test Friend");
  const meWrap = wrapFor("Smoke Test");
  const peerWrap = wrapFor("Test Peer");
  check("friend wrap found", !!friendWrap);
  check("Remove button on friend row", friendWrap && [...friendWrap.querySelectorAll("button")].some((b) => b.textContent.trim() === "Remove"));
  check("no Remove on my own row", meWrap && ![...meWrap.querySelectorAll("button")].some((b) => b.textContent.trim() === "Remove"));
  check("no Remove on creator row", peerWrap && ![...peerWrap.querySelectorAll("button")].some((b) => b.textContent.trim() === "Remove"));
  check("exactly one Remove button in list", [...doc.querySelectorAll("#grpMemberList .member-row-wrap button")].filter((b)=>b.textContent.trim()==="Remove").length === 1);

  // ---- member row click still opens profile ----
  const peerRow = peerWrap && peerWrap.querySelector(".member-row");
  if (peerRow) peerRow.click();
  await sleep(500);
  check("row click opens member profile", window.location.hash.indexOf("#profile/") === 0, "hash=" + window.location.hash);
  // (stub's single-profile query always returns my own profile, so only
  // assert the profile page itself is shown, not whose name it paints)
  check("profile page is shown", !doc.getElementById("page-profile").classList.contains("hidden"));

  // ---- back to the group, remove the friend ----
  window.location.hash = "#group/" + GROUP_ID;
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(700);
  const friendWrap2 = [...doc.querySelectorAll("#grpMemberList .member-row-wrap")].find((w) => w.textContent.indexOf("Test Friend") !== -1);
  check("friend row present after re-open", !!friendWrap2);
  const rmBtn = friendWrap2 && [...friendWrap2.querySelectorAll("button")].find((b) => b.textContent.trim() === "Remove");
  check("Remove button found on friend row", !!rmBtn);
  if (rmBtn) rmBtn.click();
  await sleep(700);
  const del = deletedRows.find((r) => r.table === "group_members");
  check("delete sent", !!del, JSON.stringify(del && del.filters));
  if (del) {
    check("delete filters group_id", del.filters.some((f) => f[0] === "group_id" && f[1] === GROUP_ID), JSON.stringify(del.filters));
    check("delete filters friend user_id", del.filters.some((f) => f[0] === "user_id" && f[1] === FAKE_FRIEND.id), JSON.stringify(del.filters));
  }
  check("member list drops to 2", doc.querySelectorAll("#grpMemberList .member-row").length === 2, "got " + doc.querySelectorAll("#grpMemberList .member-row").length);
  check("friend row gone from list", ![...doc.querySelectorAll("#grpMemberList .member-row")].some((r) => r.textContent.indexOf("Test Friend") !== -1));
  check("meta shows 2 members", doc.getElementById("grpMeta").textContent.indexOf("2 members") !== -1, doc.getElementById("grpMeta").textContent);
  check("toast confirms removal", doc.getElementById("toastWrap").textContent.indexOf("Removed Test Friend") !== -1, doc.getElementById("toastWrap").textContent.slice(0, 120));

  // ---- non-admin view: no Remove buttons at all ----
  memberships = memberships.map((m) => (m.user_id === FAKE_USER.id ? { ...m, role: "member" } : m));
  window.location.hash = "#groups";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(600);
  const mineRows2 = [...doc.querySelectorAll("#myGroupsList .group-row")];
  if (mineRows2[0]) mineRows2[0].click();
  await sleep(700);
  check("group re-opens as plain member", !doc.getElementById("page-group").classList.contains("hidden"));
  check("Add members button hidden for non-admin", doc.getElementById("grpAddBtn").classList.contains("hidden"));
  check("no Remove buttons for non-admin", doc.querySelectorAll("#grpMemberList .member-row-wrap .btn").length === 0, "got " + doc.querySelectorAll("#grpMemberList .member-row-wrap .btn").length);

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
