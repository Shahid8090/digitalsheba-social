#!/usr/bin/env node
/* DigitalSheba — add-members (group admin) functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client holding one fake
 * group (I am creator/admin) + one fake friend who is NOT a member, with
 * STATEFUL memberships so Add really changes state. Then: open group, Add
 * members button visible for admin, picker lists the friend only, search
 * filters, Add inserts group_members + updates the member list/count in
 * place, and the button hides after I leave the group.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node addmembers-probe.js [dir]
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
const NEW_GROUP_ID = "ffffffff-0000-1111-2222-444444444444";
const NEW_POST_ID = "eeeeeeee-0000-1111-2222-333333333333";
const now = Date.now();
const FAKE_GROUP = { id: GROUP_ID, name: "Test Group", description: "A group for testing", created_by: FAKE_USER.id, created_at: new Date(now - 86400000).toISOString() };
// stateful memberships: peer is admin; me joins/leaves during the probe
let memberships = [
  { id: "m1", group_id: GROUP_ID, user_id: FAKE_USER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PROFILE } },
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
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "group_members") {
        const gid = (this._filters.find((f) => f[0] === "group_id") || [])[1];
        const uid = (this._filters.find((f) => f[0] === "user_id") || [])[1];
        memberships = memberships.filter((m) => !(m.group_id === gid && m.user_id === uid));
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else if (this.table === "groups") data = this._op === "insert" ? { id: NEW_GROUP_ID } : { ...FAKE_GROUP };
      else if (this.table === "posts") data = this._op === "insert" ? { id: NEW_POST_ID } : null;
      else data = null;
    }
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }, { ...FAKE_FRIEND }];
    else if (this.table === "friend_requests") data = [{ id: "fr1", sender_id: FAKE_USER.id, receiver_id: FAKE_FRIEND.id, status: "accepted", created_at: new Date(now - 86400000).toISOString() }];
    else if (this.table === "groups") data = [{ ...FAKE_GROUP }];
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

  // ---- groups list ----
  window.location.hash = "#groups";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(600);
  check("groups page opens", !doc.getElementById("page-groups").classList.contains("hidden"));
  const mineRows = [...doc.querySelectorAll("#myGroupsList .group-row")];
  check("my groups shows the group (I am admin)", mineRows.length === 1, "got " + mineRows.length);

  // ---- open the group ----
  if (mineRows[0]) mineRows[0].click();
  await sleep(700);
  check("group page opens", !doc.getElementById("page-group").classList.contains("hidden"));
  check("group name shown", doc.getElementById("grpName").textContent === "Test Group");
  const addBtn = doc.getElementById("grpAddBtn");
  check("Add members button visible for admin", addBtn && !addBtn.classList.contains("hidden"), addBtn && ("hidden=" + addBtn.classList.contains("hidden")));
  check("Join button hidden for creator", doc.getElementById("grpJoinBtn").classList.contains("hidden"));
  check("member list shows only me (1)", doc.querySelectorAll("#grpMemberList .member-row").length === 1);
  check("meta shows 1 member", doc.getElementById("grpMeta").textContent.indexOf("1 member") !== -1, doc.getElementById("grpMeta").textContent);

  // ---- open the picker ----
  if (addBtn) addBtn.click();
  await sleep(600);
  check("picker modal opens", !doc.getElementById("addMembersModal").classList.contains("hidden"));
  const pickRows = [...doc.querySelectorAll("#addMembersList .person-row")];
  check("picker lists my friend only", pickRows.length === 1, "got " + pickRows.length);
  check("picker row shows friend name", pickRows[0] && pickRows[0].textContent.indexOf("Test Friend") !== -1, pickRows[0] && pickRows[0].textContent);
  check("picker row has Add button", pickRows[0] && pickRows[0].textContent.indexOf("Add") !== -1);

  // ---- search filters ----
  const search = doc.getElementById("addMembersSearch");
  search.value = "zzz-no-match";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(200);
  check("search with no match empties list", doc.querySelectorAll("#addMembersList .person-row").length === 0);
  check("empty state shows on no match", !doc.getElementById("addMembersEmpty").classList.contains("hidden"));
  search.value = "friend";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(200);
  check("search by name brings friend back", doc.querySelectorAll("#addMembersList .person-row").length === 1);

  // ---- add the friend ----
  const addRowBtn = doc.querySelector("#addMembersList .person-row .btn");
  check("Add button found in picker", !!addRowBtn);
  if (addRowBtn) addRowBtn.click();
  await sleep(700);
  const addIns = insertedRows.find((r) => r.table === "group_members" && r.row && r.row.user_id === FAKE_FRIEND.id);
  check("add insert sent", !!addIns, JSON.stringify(addIns && addIns.row));
  if (addIns) {
    check("insert carries group_id", addIns.row.group_id === GROUP_ID, "group_id=" + addIns.row.group_id);
    check("insert role is member", addIns.row.role === "member", "role=" + addIns.row.role);
  }
  check("member list grows to 2", doc.querySelectorAll("#grpMemberList .member-row").length === 2, "got " + doc.querySelectorAll("#grpMemberList .member-row").length);
  check("new member row shows friend", [...doc.querySelectorAll("#grpMemberList .member-row")].some((r) => r.textContent.indexOf("Test Friend") !== -1));
  check("meta shows 2 members", doc.getElementById("grpMeta").textContent.indexOf("2 members") !== -1, doc.getElementById("grpMeta").textContent);
  check("friend leaves the picker list after add", doc.querySelectorAll("#addMembersList .person-row").length === 0);
  check("picker empty state after add", !doc.getElementById("addMembersEmpty").classList.contains("hidden"));

  // ---- close picker, leave group -> button hides for non-admin ----
  doc.getElementById("addMembersCloseBtn").click();
  await sleep(200);
  check("picker closes", doc.getElementById("addMembersModal").classList.contains("hidden"));
  // creator cannot leave via the hidden Join button, so verify the guard directly:
  // simulate a non-admin view by removing my admin membership and reloading
  memberships = memberships.filter((m) => !(m.group_id === GROUP_ID && m.user_id === FAKE_USER.id));
  memberships.push({ id: "m2", group_id: GROUP_ID, user_id: FAKE_PEER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PEER } });
  window.location.hash = "#groups";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(600);
  const discRows2 = [...doc.querySelectorAll("#allGroupsList .group-row")];
  check("group now in Discover (I left)", discRows2.length === 1, "got " + discRows2.length);
  if (discRows2[0]) discRows2[0].click();
  await sleep(700);
  check("Add members button hidden for non-member", doc.getElementById("grpAddBtn").classList.contains("hidden"));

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
