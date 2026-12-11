#!/usr/bin/env node
/* DigitalSheba — groups completion probe (batch-2 item 15, v8.6).
 * Boots the real app in jsdom with a stubbed Supabase client holding:
 *   G1 public group (peer admin) + G2 private group (peer admin) +
 *   G3 private group (ME admin) with two pending join requests (Sakib, peer),
 *   one post in each group, with STATEFUL memberships + requests so
 *   request/approve/decline/cancel/edit really change state.
 * Then: privacy badges, private-group gating, request → cancel, admin
 * approve/decline, rules edit, feed hides private-group posts for
 * non-members, create-private-group, public join regression.
 * Usage: NODE_PATH=/tmp/smoke-node/node_modules node groups2-probe.js [dir]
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
const cssSrc = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const migSrc = fs.readFileSync(path.join(DIR, "migration-v25.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase/functions/send-push/index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const FAKE_SAKIB = { id: "33333333-4444-5555-6666-777777777777", name: "Sakib Hasan", username: "sakib_hasan", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, FAKE_PEER, FAKE_SAKIB];
const G1 = "ffffffff-0000-1111-2222-333333333333";
const G2 = "ffffffff-0000-1111-2222-444444444444";
const G3 = "ffffffff-0000-1111-2222-555555555555";
const NEW_GROUP_ID = "ffffffff-0000-1111-2222-666666666666";
const now = Date.now();
const FAKE_GROUPS = [
  { id: G1, name: "Public Group", description: "Open to everyone", privacy: "public", rules: "", created_by: FAKE_PEER.id, created_at: new Date(now - 86400000).toISOString() },
  { id: G2, name: "Private Group", description: "Members only", privacy: "private", rules: "Be kind.", created_by: FAKE_PEER.id, created_at: new Date(now - 86400000).toISOString() },
  { id: G3, name: "My Private Group", description: "Mine", privacy: "private", rules: "", created_by: FAKE_USER.id, created_at: new Date(now - 86400000).toISOString() },
];
let memberships = [
  { id: "m1", group_id: G1, user_id: FAKE_PEER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PEER } },
  { id: "m2", group_id: G2, user_id: FAKE_PEER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PEER } },
  { id: "m3", group_id: G3, user_id: FAKE_USER.id, role: "admin", created_at: new Date(now - 86400000).toISOString(), profiles: { ...FAKE_PROFILE } },
];
let requests = [
  { id: "req-sakib", group_id: G3, user_id: FAKE_SAKIB.id, created_at: new Date(now - 3600000).toISOString() },
  { id: "req-peer", group_id: G3, user_id: FAKE_PEER.id, created_at: new Date(now - 1800000).toISOString() },
];
function fakePost(id, groupId, author, content) {
  return {
    id, user_id: author.id, content, image_url: null, video_url: null,
    created_at: new Date(now - 60000).toISOString(), visibility: "public",
    shared_post_id: null, is_edited: false, status: "published", tagged: [], location: null,
    feeling: null, bg_color: null, is_poll: false, group_id: groupId,
    poll_options: [], poll_votes: [],
    profiles: { id: author.id, name: author.name, username: author.username, avatar_url: null, verified: false },
    likes: [], comments: [],
  };
}
const FAKE_POSTS = [
  fakePost("dddddddd-0000-1111-2222-333333333333", G1, FAKE_PEER, "Welcome to the public group!"),
  fakePost("dddddddd-0000-1111-2222-444444444444", G2, FAKE_PEER, "Secret private post"),
  fakePost("dddddddd-0000-1111-2222-555555555555", G3, FAKE_USER, "My private group post"),
];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];

function matches(row, filters, inFilters) {
  return filters.every((f) => row[f[0]] === f[1]) &&
    inFilters.every((f) => Array.isArray(f[1]) && f[1].indexOf(row[f[0]]) !== -1);
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._inFilters = []; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; }
  in(c, v) { this._inFilters.push([c, v]); return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row) { this._op = "upsert"; this._row = row; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "group_members") {
        const rows = Array.isArray(this._row) ? this._row : [this._row];
        rows.forEach((r) => memberships.push({ id: "m" + Date.now() + Math.random(), group_id: r.group_id, user_id: r.user_id, role: r.role || "member", created_at: new Date().toISOString(), profiles: (ALL_PROFILES.find((p) => p.id === r.user_id) || { name: "User" }) }));
      }
      if (this.table === "group_join_requests") {
        const rows = Array.isArray(this._row) ? this._row : [this._row];
        rows.forEach((r) => requests.push({ id: "req-new", group_id: r.group_id, user_id: r.user_id, created_at: new Date().toISOString() }));
      }
      if (this.table === "groups") {
        const rows = Array.isArray(this._row) ? this._row : [this._row];
        rows.forEach((r) => FAKE_GROUPS.push({ id: NEW_GROUP_ID, name: r.name, description: r.description || "", privacy: r.privacy || "public", rules: r.rules || "", created_by: r.created_by, created_at: new Date().toISOString() }));
      }
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "groups") {
        FAKE_GROUPS.forEach((g) => { if (matches(g, this._filters, this._inFilters)) Object.assign(g, this._row); });
      }
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "group_members") {
        const gid = (this._filters.find((f) => f[0] === "group_id") || [])[1];
        const uid = (this._filters.find((f) => f[0] === "user_id") || [])[1];
        memberships = memberships.filter((m) => !(m.group_id === gid && m.user_id === uid));
      }
      if (this.table === "group_join_requests") {
        const rid = (this._filters.find((f) => f[0] === "id") || [])[1];
        if (rid) requests = requests.filter((q) => q.id !== rid);
      }
    }
    let data = [];
    if (this._op === "delete" || this._op === "update") data = [{ id: "affected" }];
    else if (this.table === "profiles") data = ALL_PROFILES.filter((p) => matches(p, this._filters, this._inFilters));
    else if (this.table === "groups") data = FAKE_GROUPS.filter((g) => matches(g, this._filters, this._inFilters)).map((g) => ({ ...g }));
    else if (this.table === "group_members") data = memberships
      .filter((m) => matches(m, this._filters, this._inFilters))
      .map((m) => ({ ...m, profiles: { ...(m.profiles || {}) } }));
    else if (this.table === "group_join_requests") data = requests
      .filter((q) => matches(q, this._filters, this._inFilters)).map((q) => ({ ...q }));
    else if (this.table === "posts") data = FAKE_POSTS
      .filter((p) => matches(p, this._filters, this._inFilters))
      .map((p) => JSON.parse(JSON.stringify(p)));
    else if (this.table === "notifications") data = [];
    if (this._single) {
      if (this._op === "insert" && this.table === "groups") data = { id: NEW_GROUP_ID };
      else if (this._op === "insert" && this.table === "posts") data = { id: "eeeeeeee-0000-1111-2222-333333333333" };
      else data = data.length ? data[0] : null;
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
  rpc: async (fn, args) => {
    if (fn === "approve_group_join_request") {
      const req = requests.find((q) => q.id === (args && args.p_request_id));
      if (!req) return { data: false, error: null };
      insertedRows.push({ table: "group_members", row: { group_id: req.group_id, user_id: req.user_id, role: "member" }, filters: [] });
      memberships.push({ id: "m-rpc", group_id: req.group_id, user_id: req.user_id, role: "member", created_at: new Date().toISOString(), profiles: (ALL_PROFILES.find((p) => p.id === req.user_id) || { name: "User" }) });
      deletedRows.push({ table: "group_join_requests", filters: [["id", req.id]] });
      requests = requests.filter((q) => q.id !== req.id);
      return { data: true, error: null };
    }
    return { data: null, error: null };
  },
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

  // ---- static checks (no boot needed) ----
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };
  const V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("static: ?v= in index.html", !!V && html.indexOf("styles.css?v=" + V) !== -1);
  check("static: google-site-verification intact", html.indexOf("google-site-verification") !== -1);
  check("static: sw.js CACHE_VERSION matches", swSrc.indexOf('CACHE_VERSION = "v' + V + '"') !== -1 && swSrc.indexOf("app.js?v=" + V) !== -1);
  ["groupPrivacyInput", "grpEditBtn", "grpCancelReqBtn", "grpPrivateNotice", "grpRulesCard", "grpRulesText",
    "grpRequestsCard", "grpRequestsList", "grpRequestsEmpty", "groupEditModal", "grpEditName", "grpEditDesc",
    "grpEditPrivacy", "grpEditRules", "grpEditSave", "grpEditCancelBtn", "groupEditCloseBtn", "grpMembersTitle"
  ].forEach((id) => check("static: markup #" + id, html.indexOf('id="' + id + '"') !== -1));
  ["group_join_requests", "loadGroupJoinRequests", "approveJoinRequest", "declineJoinRequest",
    "notifyGroupAdminsOfRequest", "groupPrivacy", "group_request", "openGroupEditModal",
    "grpEditPrivacy", "request_to_join"
  ].forEach((s) => check("static: app.js has " + s, appSrc.indexOf(s) !== -1));
  check("static: NOTIF_TYPES gains group_request", appSrc.indexOf('"group_request"') !== -1 && appSrc.indexOf("group_request\", \"call\"") === -1);
  ["group_privacy", "group_public", "group_private", "group_rules", "edit_group", "request_to_join",
    "request_sent", "cancel_request", "join_requests", "approve", "decline", "request_approved",
    "request_declined", "private_group_h", "notif_pref_group_request"
  ].forEach((k) => check("static: i18n key " + k, appSrc.indexOf(k + ":") !== -1));
  check("static: CSS .group-privacy-badge", cssSrc.indexOf(".group-privacy-badge") !== -1);
  check("static: CSS .grp-rules-text", cssSrc.indexOf(".grp-rules-text") !== -1);
  ["groups.privacy", "groups.rules", "group_join_requests", "group_members_insert_own_or_admin",
    "groups_update_owner_or_admin", "group_request"
  ].forEach((s) => check("static: migration-v25 has " + s, migSrc.indexOf(s) !== -1));
  check("static: migration-v25 type checks ×2", (migSrc.match(/group_request/g) || []).length >= 4);
  check("static: send-push group_request wording", pushSrc.indexOf("group_request") !== -1 && pushSrc.indexOf("requested to join your group") !== -1);
  check("static: send-push deep-links /#group/", pushSrc.indexOf("/#group/${gid}") !== -1);

  window.localStorage.setItem("ds_feed_tab", "home");
  window.eval(configSrc);
  window.eval(appSrc);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = window.document;
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  const openGroups = async () => {
    window.location.hash = "#groups";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(600);
  };
  const openGroup = async (gid) => {
    window.location.hash = "#group/" + gid;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(700);
  };

  // ---- groups list: privacy badges ----
  await openGroups();
  check("groups page opens", !doc.getElementById("page-groups").classList.contains("hidden"));
  const allRows = [...doc.querySelectorAll("#allGroupsList .group-row")];
  const myRows = [...doc.querySelectorAll("#myGroupsList .group-row")];
  check("discover shows public + private groups", allRows.length === 2, "got " + allRows.length);
  check("my groups shows G3", myRows.length === 1, "got " + myRows.length);
  const privRow = allRows.find((r) => r.textContent.indexOf("Private Group") !== -1);
  check("private group row shows Private badge", !!privRow && privRow.textContent.indexOf("Private") !== -1, privRow && privRow.textContent);
  const pubRow = allRows.find((r) => r.textContent.indexOf("Public Group") !== -1);
  check("public group row shows no Private badge", !!pubRow && pubRow.textContent.indexOf("Private") === -1);

  // ---- public group join (regression of the reworked handler) ----
  if (pubRow) pubRow.click();
  await sleep(700);
  check("public group page opens", doc.getElementById("grpName").textContent === "Public Group");
  check("public group meta shows Public", doc.getElementById("grpMeta").textContent.indexOf("Public") !== -1, doc.getElementById("grpMeta").textContent);
  check("public group posts visible", doc.querySelectorAll("#grpPostList .post-card").length === 1);
  const joinBtn = doc.getElementById("grpJoinBtn");
  check("public Join button shows", joinBtn && joinBtn.textContent === "Join group");
  if (joinBtn) joinBtn.click();
  await sleep(700);
  const joinIns = insertedRows.find((r) => r.table === "group_members" && r.row && r.row.user_id === FAKE_USER.id && r.row.group_id === G1);
  check("public join insert sent", !!joinIns);
  check("button becomes Leave after public join", doc.getElementById("grpJoinBtn").textContent === "Leave group");

  // ---- private group as non-member: gated ----
  await openGroup(G2);
  check("private group page opens", doc.getElementById("grpName").textContent === "Private Group");
  check("private meta shows Private", doc.getElementById("grpMeta").textContent.indexOf("Private") !== -1, doc.getElementById("grpMeta").textContent);
  check("private notice shown to non-member", !doc.getElementById("grpPrivateNotice").classList.contains("hidden"));
  check("private posts hidden from non-member", doc.querySelectorAll("#grpPostList .post-card").length === 0);
  check("private member list hidden from non-member", doc.getElementById("grpMemberList").classList.contains("hidden"));
  check("private composer hidden from non-member", doc.getElementById("grpComposerCard").classList.contains("hidden"));
  check("private rules shown (set on G2)", !doc.getElementById("grpRulesCard").classList.contains("hidden") && doc.getElementById("grpRulesText").textContent === "Be kind.");
  check("edit button hidden from non-admin", doc.getElementById("grpEditBtn").classList.contains("hidden"));
  const reqBtn = doc.getElementById("grpJoinBtn");
  check("private Join becomes Request to join", reqBtn && reqBtn.textContent === "Request to join", reqBtn && reqBtn.textContent);
  check("cancel-request hidden before requesting", doc.getElementById("grpCancelReqBtn").classList.contains("hidden"));

  // ---- request to join ----
  if (reqBtn) reqBtn.click();
  await sleep(700);
  const reqIns = insertedRows.find((r) => r.table === "group_join_requests" && r.row && r.row.group_id === G2 && r.row.user_id === FAKE_USER.id);
  check("join request insert sent", !!reqIns, JSON.stringify(reqIns && reqIns.row));
  const reqNotif = insertedRows.find((r) => r.table === "notifications" && r.row && r.row.type === "group_request" && r.row.user_id === FAKE_PEER.id);
  check("admin notified of request", !!reqNotif && reqNotif.row.detail === "request:" + G2, JSON.stringify(reqNotif && reqNotif.row));
  check("button becomes Request sent + disabled", doc.getElementById("grpJoinBtn").textContent === "Request sent" && doc.getElementById("grpJoinBtn").disabled);
  check("cancel-request shows after requesting", !doc.getElementById("grpCancelReqBtn").classList.contains("hidden"));

  // ---- cancel the request ----
  doc.getElementById("grpCancelReqBtn").click();
  await sleep(700);
  const reqDel = deletedRows.find((r) => r.table === "group_join_requests" && r.filters.some((f) => f[0] === "id" && f[1] === "req-new"));
  check("cancel deletes the request row", !!reqDel);
  check("button back to Request to join", doc.getElementById("grpJoinBtn").textContent === "Request to join");

  // ---- my private group as admin: requests + edit ----
  await openGroup(G3);
  check("my private group page opens", doc.getElementById("grpName").textContent === "My Private Group");
  check("admin sees own private post", doc.querySelectorAll("#grpPostList .post-card").length === 1);
  check("admin sees member list", !doc.getElementById("grpMemberList").classList.contains("hidden"));
  check("rules card hidden when no rules", doc.getElementById("grpRulesCard").classList.contains("hidden"));
  check("edit button visible to admin", !doc.getElementById("grpEditBtn").classList.contains("hidden"));
  check("requests card visible to admin", !doc.getElementById("grpRequestsCard").classList.contains("hidden"));
  const reqRows = [...doc.querySelectorAll("#grpRequestsList .person-row")];
  check("two pending requests listed", reqRows.length === 2, "got " + reqRows.length);
  check("requests show Sakib + Peer", reqRows.some((r) => r.textContent.indexOf("Sakib Hasan") !== -1) && reqRows.some((r) => r.textContent.indexOf("Test Peer") !== -1));

  // ---- edit rules ----
  doc.getElementById("grpEditBtn").click();
  await sleep(300);
  check("edit modal opens", !doc.getElementById("groupEditModal").classList.contains("hidden"));
  check("edit form prefilled private", doc.getElementById("grpEditPrivacy").value === "private");
  doc.getElementById("grpEditRules").value = "Be kind. No spam.";
  doc.getElementById("grpEditSave").click();
  await sleep(700);
  const gUpd = updatedRows.find((r) => r.table === "groups" && r.row && r.row.rules === "Be kind. No spam.");
  check("group update sent with new rules", !!gUpd, JSON.stringify(gUpd && gUpd.row));
  check("rules card shows saved rules", !doc.getElementById("grpRulesCard").classList.contains("hidden") && doc.getElementById("grpRulesText").textContent === "Be kind. No spam.");

  // ---- approve Sakib ----
  const sakibRow = [...doc.querySelectorAll("#grpRequestsList .person-row")].find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
  const approveBtn = sakibRow && [...sakibRow.querySelectorAll("button")].find((b) => b.textContent === "Approve");
  check("approve button present", !!approveBtn);
  if (approveBtn) approveBtn.click();
  await sleep(700);
  const apprIns = insertedRows.find((r) => r.table === "group_members" && r.row && r.row.user_id === FAKE_SAKIB.id && r.row.group_id === G3);
  check("approve inserts member", !!apprIns);
  const apprDel = deletedRows.find((r) => r.table === "group_join_requests" && r.filters.some((f) => f[0] === "id" && f[1] === "req-sakib"));
  check("approve deletes the request", !!apprDel);
  const apprNotif = insertedRows.find((r) => r.table === "notifications" && r.row && r.row.type === "group_request" && r.row.user_id === FAKE_SAKIB.id);
  check("requester notified of approval", !!apprNotif && apprNotif.row.detail === "approved:" + G3, JSON.stringify(apprNotif && apprNotif.row));
  check("one request left after approve", doc.querySelectorAll("#grpRequestsList .person-row").length === 1);

  // ---- decline Peer ----
  const peerRow = [...doc.querySelectorAll("#grpRequestsList .person-row")].find((r) => r.textContent.indexOf("Test Peer") !== -1);
  const declineBtn = peerRow && [...peerRow.querySelectorAll("button")].find((b) => b.textContent === "Decline");
  check("decline button present", !!declineBtn);
  if (declineBtn) declineBtn.click();
  await sleep(700);
  const decDel = deletedRows.find((r) => r.table === "group_join_requests" && r.filters.some((f) => f[0] === "id" && f[1] === "req-peer"));
  check("decline deletes the request", !!decDel);
  const peerMemberIns = insertedRows.find((r) => r.table === "group_members" && r.row && r.row.user_id === FAKE_PEER.id && r.row.group_id === G3);
  check("decline adds no member", !peerMemberIns);
  check("requests empty state shows", !doc.getElementById("grpRequestsEmpty").classList.contains("hidden"));

  // ---- feed: private-group post hidden from non-member, others shown ----
  window.location.hash = "#feed";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(800);
  const feedText = doc.getElementById("feedList").textContent;
  check("feed shows public-group post", feedText.indexOf("Welcome to the public group!") !== -1);
  check("feed shows my private-group post", feedText.indexOf("My private group post") !== -1);
  check("feed hides private-group post of others", feedText.indexOf("Secret private post") === -1, feedText.slice(0, 200));

  // ---- create a private group ----
  await openGroups();
  doc.getElementById("createGroupBtn").click();
  await sleep(200);
  doc.getElementById("groupNameInput").value = "Secret Club";
  doc.getElementById("groupDescInput").value = "Top secret";
  doc.getElementById("groupPrivacyInput").value = "private";
  doc.getElementById("groupCreateSubmit").click();
  await sleep(700);
  const gIns = insertedRows.find((r) => r.table === "groups" && r.row && r.row.name === "Secret Club");
  check("private group insert sent", !!gIns);
  if (gIns) check("insert carries privacy private", gIns.row.privacy === "private", "privacy=" + gIns.row.privacy);
  const newAdminIns = insertedRows.find((r) => r.table === "group_members" && r.row && r.row.role === "admin" && r.row.group_id === NEW_GROUP_ID);
  check("creator added as admin of new private group", !!newAdminIns);
  check("navigates to the new group page", !doc.getElementById("page-group").classList.contains("hidden"));
  check("creator sees no Join button", doc.getElementById("grpJoinBtn").classList.contains("hidden"));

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
