#!/usr/bin/env node
/* DigitalSheba — Group chat functional probe (batch-2 item 8, v8.0).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - #messages lists 1:1 chats AND group chats, sorted by last activity,
 *    with the group last message prefixed by the sender's name and a
 *    per-group unread count (last_read_at based)
 *  - clicking a group opens #messages/group/<id>: header shows the group
 *    name + member count, call buttons visible (group calls v8.25), messages carry the sender's
 *    name + avatar; sending writes conversation_id (no receiver_id)
 *  - opening a group advances my last_read_at (unread clears)
 *  - members modal: roster with roles, admin can remove a member (who then
 *    reappears in the add picker) and add a friend back; creator sees
 *    Delete (not Leave), members see Leave (not Delete)
 *  - "New group" modal: pick friends + name, creates the conversation and
 *    member rows (creator admin), then opens the new group chat
 *  - 1:1 chats still work unchanged (receiver_id path, no conversation_id)
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=81, sw.js v81,
 * migration-v17 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node groupchat-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const migSrc = fs.readFileSync(path.join(DIR, "migration-v17.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

// G1 "Dhaka Friends" — I created it, admin; OTHER + THIRD members.
// My last_read_at is 2h ago, so the two others' messages since then are unread.
let FAKE_CONVS = [
  { id: "g1", created_by: FAKE_USER.id, name: "Dhaka Friends", created_at: iso(NOW - 5 * H) },
];
let FAKE_MEMBERS = [
  { id: "cm1", conversation_id: "g1", user_id: FAKE_USER.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm2", conversation_id: "g1", user_id: OTHER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm3", conversation_id: "g1", user_id: THIRD.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
];
let FAKE_MESSAGES = [
  // 1:1 with Sakib — m1 unread (to me), m2 mine
  { id: "m1", sender_id: OTHER.id, receiver_id: FAKE_USER.id, conversation_id: null, content: "Hi Shahid!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 3 * H) },
  { id: "m2", sender_id: FAKE_USER.id, receiver_id: OTHER.id, conversation_id: null, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: iso(NOW - 2 * H - 1000) },
  // group g1 — gm1 + gm3 unread for me (after my last_read_at), gm2 mine
  { id: "gm1", sender_id: OTHER.id, receiver_id: null, conversation_id: "g1", content: "Hello everyone", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 1 * H) },
  { id: "gm2", sender_id: FAKE_USER.id, receiver_id: null, conversation_id: "g1", content: "Hi!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 30 * 60000) },
  { id: "gm3", sender_id: THIRD.id, receiver_id: null, conversation_id: "g1", content: "Hey all", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 10 * 60000) },
];
const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: FAKE_USER.id, receiver_id: OTHER.id, status: "accepted", created_at: iso(NOW - 10 * H) },
  { id: "fr2", sender_id: THIRD.id, receiver_id: FAKE_USER.id, status: "accepted", created_at: iso(NOW - 9 * H) },
];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];
let msgSeq = 100;

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt() { return this; }
  like() { return this; } ilike() { return this; }
  is(c, v) { if (v === null) this._isNull = c; return this; }
  not() { return this; }
  or(s) { this._or = s; return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row, opts) { this._op = "upsert"; this._row = row; this._onConflict = opts && opts.onConflict; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    const eqVal = (col) => { const f = this._filters.find((x) => x[0] === col); return f ? f[1] : undefined; };
    const applyFilters = (rows) => rows.filter((r) => {
      for (const [c, v] of this._filters) if (r[c] !== v) return false;
      if (this._in && this._in.vals.indexOf(r[this._in.col]) === -1) return false;
      if (this._isNull && r[this._isNull] !== null && r[this._isNull] !== undefined) return false;
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      for (const [c, v] of this._gt) if (!(r[c] > v)) return false;
      // .or("and(sender_id.eq.A,receiver_id.eq.B),and(...)") — 1:1 thread:
      // row must match one and-group; plain "a.eq.X,b.eq.Y" means ANY term
      if (this._or) {
        const andGroups = [...this._or.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1]);
        let ok;
        if (andGroups.length) {
          ok = andGroups.some((g) => g.split(",").every((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          }));
        } else {
          ok = this._or.split(",").some((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          });
        }
        if (!ok) return false;
      }
      return true;
    });
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "conversations") {
        const row = { id: "g-new", created_at: new Date().toISOString(), ...this._row };
        FAKE_CONVS.push(row);
        if (this._single) { res({ data: { ...row }, error: null }); return undefined; }
      } else if (this.table === "conversation_members") {
        const rows = Array.isArray(this._row) ? this._row : [this._row];
        rows.forEach((x) => FAKE_MEMBERS.push({ id: "cm" + Date.now() + Math.random(), last_read_at: new Date().toISOString(), joined_at: new Date().toISOString(), ...x }));
      } else if (this.table === "messages") {
        const row = { id: "m-new-" + (msgSeq++), created_at: new Date().toISOString(), is_read: false, image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, ...this._row };
        FAKE_MESSAGES.push(row);
      }
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "conversation_members") {
        applyFilters(FAKE_MEMBERS).forEach((x) => Object.assign(x, this._row));
      } else if (this.table === "messages") {
        applyFilters(FAKE_MESSAGES).forEach((x) => Object.assign(x, this._row));
      }
    }
    let affected = null;
    if (this._op === "delete" || this._op === "update") {
      // PostgREST .select() after delete/update returns the affected rows
      const src = this.table === "conversation_members" ? FAKE_MEMBERS
        : this.table === "conversations" ? FAKE_CONVS
        : this.table === "messages" ? FAKE_MESSAGES : [];
      affected = applyFilters(src).map((x) => ({ ...x }));
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "conversation_members") {
        const cid = eqVal("conversation_id"), uid = eqVal("user_id");
        FAKE_MEMBERS = FAKE_MEMBERS.filter((x) => !(x.conversation_id === cid && x.user_id === uid));
      } else if (this.table === "conversations") {
        const cid = eqVal("id");
        FAKE_CONVS = FAKE_CONVS.filter((c) => c.id !== cid);
        FAKE_MEMBERS = FAKE_MEMBERS.filter((x) => x.conversation_id !== cid);
        FAKE_MESSAGES = FAKE_MESSAGES.filter((m) => m.conversation_id !== cid);
      } else if (this.table === "messages") {
        const mid = eqVal("id");
        FAKE_MESSAGES = FAKE_MESSAGES.filter((m) => m.id !== mid);
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "conversations") {
        data = FAKE_CONVS.find((c) => c.id === eqVal("id")) ? { ...FAKE_CONVS.find((c) => c.id === eqVal("id")) } : null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "messages") {
      data = applyFilters(FAKE_MESSAGES).map((m) => ({ ...m }));
      // the app relies on the requested order: inbox desc (newest first),
      // thread asc (oldest first) — honour the order() call like Supabase
      if (this._order && this._order.col === "created_at") {
        data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      }
    } else if (this.table === "conversations") {
      data = applyFilters(FAKE_CONVS).map((c) => ({ ...c }));
    } else if (this.table === "conversation_members") {
      data = applyFilters(FAKE_MEMBERS).map((x) => ({ ...x }));
    } else if (this.table === "friend_requests") {
      data = FAKE_FRIEND_REQS.map((r) => ({ ...r }));
    } else if (this.table === "message_reactions") {
      data = [];
    } else data = [];
    if (affected) data = affected;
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

async function boot() {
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
    matches: false,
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
  window.confirm = () => true;

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("group chat markup in index.html",
    html.indexOf('id="newGroupBtn"') !== -1 && html.indexOf('id="newGroupModal"') !== -1 &&
    html.indexOf('id="newGroupName"') !== -1 && html.indexOf('id="newGroupSearch"') !== -1 &&
    html.indexOf('id="newGroupList"') !== -1 && html.indexOf('id="newGroupCreateBtn"') !== -1 &&
    html.indexOf('id="groupMembersModal"') !== -1 && html.indexOf('id="grpChatTitle"') !== -1 &&
    html.indexOf('id="grpChatMemberList"') !== -1 && html.indexOf('id="grpChatLeaveBtn"') !== -1 &&
    html.indexOf('id="grpChatDeleteBtn"') !== -1 && html.indexOf('id="chatGroupAvatar"') !== -1 &&
    html.indexOf('id="chatCallBtns"') !== -1 && html.indexOf('id="grpChatAddWrap"') !== -1 &&
    html.indexOf('id="grpChatAddList"') !== -1);
  check("app.js has group chat code", appSrc.indexOf("openGroupChat") !== -1 && appSrc.indexOf("openGroupChatById") !== -1 &&
    appSrc.indexOf("loadGroupChatMembers") !== -1 && appSrc.indexOf("chatInsertRow") !== -1 &&
    appSrc.indexOf("conversation_members") !== -1 && appSrc.indexOf("conversations") !== -1 &&
    appSrc.indexOf("messages/group/") !== -1 && appSrc.indexOf("groupSenders") !== -1 &&
    appSrc.indexOf('group/") === 0') !== -1 && appSrc.indexOf("paintGroupHeader") !== -1);
  check("i18n keys for group chat (en+bn)", appSrc.indexOf('new_group: "New group"') !== -1 &&
    appSrc.indexOf('create_group: "Create group"') !== -1 &&
    appSrc.indexOf('group_members: "Members"') !== -1 &&
    appSrc.indexOf('leave_group: "Leave group"') !== -1 &&
    appSrc.indexOf('new_group: "নতুন গ্রুপ"') !== -1 && appSrc.indexOf('create_group: "গ্রুপ তৈরি করুন"') !== -1 &&
    appSrc.indexOf('leave_group: "গ্রুপ ছাড়ুন"') !== -1 &&
    appSrc.indexOf('members_count: "{n} জন সদস্য"') !== -1);
  check("group chat CSS present", css.indexOf(".group-avatar") !== -1 && css.indexOf(".msg-sender-name") !== -1 &&
    css.indexOf(".group-pick-row") !== -1 && css.indexOf(".chat-list-head") !== -1 &&
    css.indexOf(".group-pick-check") !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v17 content", migSrc.indexOf("create table if not exists public.conversations") !== -1 &&
    migSrc.indexOf("create table if not exists public.conversation_members") !== -1 &&
    migSrc.indexOf("conversation_members_unique") !== -1 && migSrc.indexOf("conversation_members_role_check") !== -1 &&
    migSrc.indexOf("messages_one_target_check") !== -1 && migSrc.indexOf("messages_select_party") !== -1 &&
    migSrc.indexOf("messages_insert_own") !== -1 && migSrc.indexOf("conversations_select_member") !== -1 &&
    migSrc.indexOf("conversation_members_insert_creator_admin") !== -1 &&
    migSrc.indexOf("conversations 5 (select/insert/update/delete_creator/delete_admin)") !== -1 &&
    migSrc.indexOf("conversation_members 4 (select/insert/update/delete)") !== -1 &&
    migSrc.indexOf("messages 4 (select/insert/update_receiver/delete_party)") !== -1);

  // ---------- boot + open Messages list ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  w.location.hash = "#messages";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("messages: page visible", !doc.getElementById("page-messages").classList.contains("hidden"));
  const convRows = [...doc.querySelectorAll("#convList .conv-row")];
  check("inbox: 2 rows (1:1 Sakib + group Dhaka Friends)", convRows.length === 2, "rows=" + convRows.length);
  const grpRow = convRows.find((r) => r.textContent.indexOf("Dhaka Friends") !== -1);
  const dmRow = convRows.find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
  check("inbox: group row present", !!grpRow);
  check("inbox: 1:1 row present", !!dmRow);
  if (grpRow) {
    check("inbox: group row first (newest activity)", convRows[0] === grpRow, convRows.map((r) => r.textContent.slice(0, 30)).join(" | "));
    check("inbox: group last preview prefixed with sender name", grpRow.textContent.indexOf("Rahim Uddin: Hey all") !== -1,
      JSON.stringify(grpRow.textContent.slice(0, 160)));
    const badge = grpRow.querySelector(".conv-badge");
    check("inbox: group unread badge shows 2", !!badge && badge.textContent.trim() === "2", badge && badge.textContent);
  }
  if (dmRow) {
    check("inbox: 1:1 last preview is my latest message", dmRow.textContent.indexOf("You: Hello Sakib") !== -1,
      JSON.stringify(dmRow.textContent.slice(0, 160)));
    const badge = dmRow.querySelector(".conv-badge");
    check("inbox: 1:1 unread badge shows 1", !!badge && badge.textContent.trim() === "1", badge && badge.textContent);
  }

  // ---------- open the group ----------
  if (grpRow) {
    grpRow.click();
    await sleep(1200);
    check("group: chat window visible", !doc.getElementById("chatWindowCol").classList.contains("hidden"));
    check("group: route is #messages/group/g1", (w.location.hash || "") === "#messages/group/g1", w.location.hash);
    check("group: header shows name", doc.getElementById("chatPeerName").textContent === "Dhaka Friends",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
    check("group: header shows 3 members", doc.getElementById("chatPeerPresence").textContent.indexOf("3") !== -1,
      JSON.stringify(doc.getElementById("chatPeerPresence").textContent));
    check("group: call buttons visible (group calls since v8.25)", !doc.getElementById("chatCallBtns").classList.contains("hidden"));
    check("group: group avatar shown, peer avatar hidden",
      !doc.getElementById("chatGroupAvatar").classList.contains("hidden") &&
      doc.getElementById("chatPeerAvatar").classList.contains("hidden"));
    const bubbles = [...doc.querySelectorAll("#chatMessages .msg-row")];
    check("group: 3 messages rendered", bubbles.length === 3, "bubbles=" + bubbles.length);
    if (bubbles.length === 3) {
      check("group: first bubble has Sakib's name label",
        bubbles[0].textContent.indexOf("Sakib Hasan") !== -1 && bubbles[0].textContent.indexOf("Hello everyone") !== -1,
        JSON.stringify(bubbles[0].textContent.slice(0, 120)));
      check("group: my bubble has no sender name label",
        bubbles[1].querySelector(".msg-sender-name") === null && bubbles[1].textContent.indexOf("Hi!") !== -1);
      check("group: third bubble has Rahim's name label",
        bubbles[2].textContent.indexOf("Rahim Uddin") !== -1 && bubbles[2].textContent.indexOf("Hey all") !== -1);
    }
    check("group: last_read_at update sent (unread cleared)",
      updatedRows.some((u) => u.table === "conversation_members" && u.row && u.row.last_read_at &&
        u.filters.some((f) => f[0] === "conversation_id" && f[1] === "g1")),
      JSON.stringify(updatedRows));

    // ---------- send a group message ----------
    const input = doc.getElementById("chatInput");
    input.value = "Testing group send";
    input.dispatchEvent(new w.Event("input", { bubbles: true }));
    doc.getElementById("chatForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(1200);
    const sent = insertedRows.find((r) => r.table === "messages" && r.row && r.row.content === "Testing group send");
    check("group send: insert recorded", !!sent, JSON.stringify(insertedRows.filter((r) => r.table === "messages")));
    if (sent) {
      check("group send: conversation_id=g1, no receiver_id",
        sent.row.conversation_id === "g1" && (sent.row.receiver_id === undefined || sent.row.receiver_id === null),
        JSON.stringify(sent.row));
    }
    const bubbles2 = [...doc.querySelectorAll("#chatMessages .msg-row")];
    check("group send: message appears (4 bubbles)", bubbles2.length === 4, "bubbles=" + bubbles2.length);
    if (bubbles2.length === 4) {
      check("group send: new bubble shows my text", bubbles2[3].textContent.indexOf("Testing group send") !== -1);
    }

    // ---------- members modal ----------
    doc.getElementById("chatPeerName").click();
    await sleep(1200);
    check("members: modal opens", !doc.getElementById("groupMembersModal").classList.contains("hidden"));
    check("members: title is group name", doc.getElementById("grpChatTitle").textContent === "Dhaka Friends");
    const mRows = [...doc.querySelectorAll("#grpChatMemberList .member-row-wrap")];
    check("members: 3 members listed", mRows.length === 3, "members=" + mRows.length);
    if (mRows.length === 3) {
      check("members: my row says Admin · You",
        mRows[0].textContent.indexOf("Smoke Test") !== -1 && mRows[0].textContent.indexOf("Admin") !== -1,
        JSON.stringify(mRows[0].textContent.slice(0, 120)));
      check("members: Sakib row says Member", mRows[1].textContent.indexOf("Sakib Hasan") !== -1 && mRows[1].textContent.indexOf("Member") !== -1);
    }
    check("members: Leave hidden for creator", doc.getElementById("grpChatLeaveBtn").classList.contains("hidden"));
    check("members: Delete visible for creator", !doc.getElementById("grpChatDeleteBtn").classList.contains("hidden"));
    check("members: add-friends section visible for admin", !doc.getElementById("grpChatAddWrap").classList.contains("hidden"));

    // ---------- remove Rahim, then add him back ----------
    const rahimWrap = mRows.find((r) => r.textContent.indexOf("Rahim Uddin") !== -1);
    const rmBtn = rahimWrap && rahimWrap.querySelector(".btn");
    check("members: Rahim has a Remove button", !!rmBtn);
    if (rmBtn) {
      rmBtn.click();
      await sleep(1000);
      check("members: delete recorded for Rahim",
        deletedRows.some((d) => d.table === "conversation_members" &&
          d.filters.some((f) => f[0] === "conversation_id" && f[1] === "g1") &&
          d.filters.some((f) => f[0] === "user_id" && f[1] === THIRD.id)),
        JSON.stringify(deletedRows));
      const mRows2 = [...doc.querySelectorAll("#grpChatMemberList .member-row-wrap")];
      check("members: 2 members after removal", mRows2.length === 2, "members=" + mRows2.length);
      check("members: count now 2 members", doc.getElementById("grpChatCount").textContent.indexOf("2") !== -1,
        JSON.stringify(doc.getElementById("grpChatCount").textContent));
      const addRows = [...doc.querySelectorAll("#grpChatAddList .person-row")];
      check("members: Rahim reappears in add picker", addRows.some((r) => r.textContent.indexOf("Rahim Uddin") !== -1),
        addRows.map((r) => r.textContent.slice(0, 40)).join(" | "));
      const rahimAdd = addRows.find((r) => r.textContent.indexOf("Rahim Uddin") !== -1);
      const addBtn = rahimAdd && rahimAdd.querySelector(".btn");
      if (addBtn) {
        addBtn.click();
        await sleep(1200);
        check("members: add insert recorded for Rahim",
          insertedRows.some((r) => r.table === "conversation_members" && r.row && r.row.conversation_id === "g1" && r.row.user_id === THIRD.id && r.row.role === "member"),
          JSON.stringify(insertedRows.filter((r) => r.table === "conversation_members")));
        const mRows3 = [...doc.querySelectorAll("#grpChatMemberList .member-row-wrap")];
        check("members: 3 members after re-add", mRows3.length === 3, "members=" + mRows3.length);
      }
    }
    doc.getElementById("groupMembersCloseBtn").click();
    await sleep(300);
    check("members: modal closes", doc.getElementById("groupMembersModal").classList.contains("hidden"));
  }

  // ---------- back to list: 1:1 still works ----------
  doc.getElementById("chatBackBtn").click();
  await sleep(800);
  const dmRow2 = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
  check("1:1: Sakib row still in list", !!dmRow2);
  if (dmRow2) {
    dmRow2.click();
    await sleep(1200);
    check("1:1: route is #messages/<sakib-id>", (w.location.hash || "") === "#messages/" + OTHER.id, w.location.hash);
    check("1:1: call buttons visible again", !doc.getElementById("chatCallBtns").classList.contains("hidden"));
    check("1:1: group avatar hidden again", doc.getElementById("chatGroupAvatar").classList.contains("hidden"));
    const dmBubbles = [...doc.querySelectorAll("#chatMessages .msg-row")];
    check("1:1: 2 messages rendered", dmBubbles.length === 2, "bubbles=" + dmBubbles.length);
    const input2 = doc.getElementById("chatInput");
    input2.value = "Testing 1:1 send";
    input2.dispatchEvent(new w.Event("input", { bubbles: true }));
    doc.getElementById("chatForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(1200);
    const sent2 = insertedRows.find((r) => r.table === "messages" && r.row && r.row.content === "Testing 1:1 send");
    check("1:1 send: insert recorded", !!sent2);
    if (sent2) {
      check("1:1 send: receiver_id=Sakib, no conversation_id",
        sent2.row.receiver_id === OTHER.id && (sent2.row.conversation_id === undefined || sent2.row.conversation_id === null),
        JSON.stringify(sent2.row));
    }
    doc.getElementById("chatBackBtn").click();
    await sleep(600);
  }

  // ---------- create a new group ----------
  doc.getElementById("newGroupBtn").click();
  await sleep(1000);
  check("create: modal opens", !doc.getElementById("newGroupModal").classList.contains("hidden"));
  const pickRows = [...doc.querySelectorAll("#newGroupList .group-pick-row")];
  check("create: friends listed (Sakib + Rahim)", pickRows.length === 2, "pick=" + pickRows.length);
  if (pickRows.length === 2) {
    const sakibPick = pickRows.find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
    check("create: Sakib pick row present", !!sakibPick);
    if (sakibPick) {
      sakibPick.querySelector("input").click();
      await sleep(200);
      check("create: checkbox checked", sakibPick.querySelector("input").checked === true);
    }
  }
  doc.getElementById("newGroupName").value = "Test Group";
  doc.getElementById("newGroupCreateBtn").click();
  await sleep(1200);
  check("create: conversation insert recorded",
    insertedRows.some((r) => r.table === "conversations" && r.row && r.row.name === "Test Group" && r.row.created_by === FAKE_USER.id),
    JSON.stringify(insertedRows.filter((r) => r.table === "conversations")));
  const memIns = insertedRows.find((r) => r.table === "conversation_members" && Array.isArray(r.row));
  check("create: members insert recorded (admin me + Sakib)", !!memIns &&
    memIns.row.some((x) => x.user_id === FAKE_USER.id && x.role === "admin") &&
    memIns.row.some((x) => x.user_id === OTHER.id && x.role === "member"),
    JSON.stringify(memIns && memIns.row));
  check("create: modal closes", doc.getElementById("newGroupModal").classList.contains("hidden"));
  check("create: new group chat opens (#messages/group/g-new)",
    (w.location.hash || "") === "#messages/group/g-new", w.location.hash);
  check("create: header shows Test Group", doc.getElementById("chatPeerName").textContent === "Test Group",
    JSON.stringify(doc.getElementById("chatPeerName").textContent));

  // ---------- delete the new group (creator path) ----------
  doc.getElementById("chatPeerName").click();
  await sleep(1000);
  check("delete: members modal opens for new group", !doc.getElementById("groupMembersModal").classList.contains("hidden"));
  doc.getElementById("grpChatDeleteBtn").click();
  await sleep(1000);
  check("delete: conversations delete recorded",
    deletedRows.some((d) => d.table === "conversations" && d.filters.some((f) => f[0] === "id" && f[1] === "g-new")),
    JSON.stringify(deletedRows));
  check("delete: chat window closed", doc.getElementById("chatWindowCol").classList.contains("hidden"));

  // ---------- deep link: #messages/group/g1 ----------
  w.location.hash = "#messages/group/g1";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("route: #messages/group/g1 opens the group",
    !doc.getElementById("chatWindowCol").classList.contains("hidden") &&
    doc.getElementById("chatPeerName").textContent === "Dhaka Friends",
    JSON.stringify(doc.getElementById("chatPeerName").textContent));

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll group chat checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
