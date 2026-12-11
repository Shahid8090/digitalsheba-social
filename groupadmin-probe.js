#!/usr/bin/env node
/* DigitalSheba — Group chat admin controls probe (batch-3 item 6, v8.13).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots (creator/admin, plain member,
 * non-creator admin):
 *  - creator renames the group: conversations update, header + modal title +
 *    inbox row all show the new name; empty name is rejected, no update sent
 *  - creator promotes a member to admin (role flips, button becomes
 *    "Remove admin") and demotes back; own row and creator row have no
 *    promote button
 *  - plain member: no rename row, no promote buttons, Leave visible,
 *    Delete hidden; member list still visible
 *  - non-creator admin: rename row visible and rename works, can remove a
 *    member, but no promote buttons (creator-only)
 *  - regression: remove member still works (creator)
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=94, sw.js v94,
 * migration-v31 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node groupadmin-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v31.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

let FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
let FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

// G1 "Dhaka Friends" — I created it, admin; OTHER + THIRD members.
// My last_read_at is 2h ago, so the two others' messages since then are unread.
// G2 "Chattogram Crew" — OTHER created it; I am a plain member.
// G3 "Admin Test" — OTHER created it; THIRD is a non-creator admin, I am a member.
let FAKE_CONVS = [
  { id: "g1", created_by: FAKE_USER.id, name: "Dhaka Friends", created_at: iso(NOW - 5 * H) },
  { id: "g2", created_by: OTHER.id, name: "Chattogram Crew", created_at: iso(NOW - 4 * H) },
  { id: "g3", created_by: OTHER.id, name: "Admin Test", created_at: iso(NOW - 3 * H) },
];
let FAKE_MEMBERS = [
  { id: "cm1", conversation_id: "g1", user_id: FAKE_USER.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm2", conversation_id: "g1", user_id: OTHER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm3", conversation_id: "g1", user_id: THIRD.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm4", conversation_id: "g2", user_id: OTHER.id, role: "admin", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 4 * H) },
  { id: "cm5", conversation_id: "g2", user_id: FAKE_USER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 4 * H) },
  { id: "cm6", conversation_id: "g3", user_id: OTHER.id, role: "admin", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 3 * H) },
  { id: "cm7", conversation_id: "g3", user_id: THIRD.id, role: "admin", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 3 * H) },
  { id: "cm8", conversation_id: "g3", user_id: FAKE_USER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 3 * H) },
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
// Multi-boot support: restore the pristine fixtures + clear the op logs, and
// switch the signed-in user (FAKE_USER/FAKE_PROFILE are `let` on purpose).
const INIT_CONVS = JSON.parse(JSON.stringify(FAKE_CONVS));
const INIT_MEMBERS = JSON.parse(JSON.stringify(FAKE_MEMBERS));
const INIT_MESSAGES = JSON.parse(JSON.stringify(FAKE_MESSAGES));
const SMOKE_USER = { ...FAKE_USER };
const SMOKE_PROFILE = { ...FAKE_PROFILE };
function resetFixtures() {
  FAKE_CONVS = JSON.parse(JSON.stringify(INIT_CONVS));
  FAKE_MEMBERS = JSON.parse(JSON.stringify(INIT_MEMBERS));
  FAKE_MESSAGES = JSON.parse(JSON.stringify(INIT_MESSAGES));
  insertedRows.length = 0; deletedRows.length = 0; updatedRows.length = 0;
}
function setUser(profile) {
  FAKE_USER = { id: profile.id, email: profile.email, user_metadata: { name: profile.name, username: profile.username } };
  FAKE_PROFILE = profile;
}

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
      if (this.table === "conversations") {
        applyFilters(FAKE_CONVS).forEach((x) => Object.assign(x, this._row));
      } else if (this.table === "conversation_members") {
        applyFilters(FAKE_MEMBERS).forEach((x) => Object.assign(x, this._row));
      } else if (this.table === "messages") {
        applyFilters(FAKE_MESSAGES).forEach((x) => Object.assign(x, this._row));
      }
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
    if (this._op === "delete" || this._op === "update") data = [{ id: "affected" }];
    else if (this._single) {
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
  const V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("?v= cache-buster in index.html", !!V && html.indexOf("styles.css?v=" + V) !== -1);
  check("group admin markup in index.html",
    html.indexOf('id="grpChatRenameWrap"') !== -1 && html.indexOf('id="grpChatRenameInput"') !== -1 &&
    html.indexOf('id="grpChatRenameBtn"') !== -1 && html.indexOf('id="groupMembersModal"') !== -1 &&
    html.indexOf('id="grpChatMemberList"') !== -1);
  check("app.js has group admin code",
    appSrc.indexOf("renameGroupChat") !== -1 && appSrc.indexOf("toggleGroupChatAdmin") !== -1 &&
    appSrc.indexOf('sb.from("conversations").update({ name: name })') !== -1 &&
    appSrc.indexOf('sb.from("conversation_members").update({ role: newRole })') !== -1 &&
    appSrc.indexOf("grpChatRenameWrap") !== -1 && appSrc.indexOf("grpChatRenameInput") !== -1);
  check("i18n keys for group admin (en+bn)",
    appSrc.indexOf('rename_group: "Rename group"') !== -1 &&
    appSrc.indexOf('group_renamed: "Group renamed"') !== -1 &&
    appSrc.indexOf('made_admin: "{name} is now an admin"') !== -1 &&
    appSrc.indexOf('admin_removed: "{name} is no longer an admin"') !== -1 &&
    appSrc.indexOf('rename_group: "নাম বদলান"') !== -1 &&
    appSrc.indexOf('group_renamed: "গ্রুপের নাম বদলানো হয়েছে"') !== -1 &&
    appSrc.indexOf('made_admin: "{name} এখন অ্যাডমিন"') !== -1 &&
    appSrc.indexOf('admin_removed: "{name} আর অ্যাডমিন নন"') !== -1);
  check("group admin CSS present", css.indexOf(".grp-rename-row") !== -1);
  check("sw.js CACHE_VERSION matches", swSrc.indexOf('CACHE_VERSION = "v' + V + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + V) !== -1 && swSrc.indexOf("app.js?v=" + V) !== -1);
  check("migration-v31 content",
    migSrc.indexOf("conversations_update_admin") !== -1 &&
    migSrc.indexOf("conversation_members_update_creator_admin") !== -1 &&
    migSrc.indexOf("conversation_members_role_guard") !== -1 &&
    migSrc.indexOf("conversation_members_role_guard_trg") !== -1 &&
    migSrc.indexOf("the group creator always stays admin") !== -1 &&
    migSrc.indexOf("only the group creator or an admin can change member roles") !== -1 &&
    migSrc.indexOf("conversations 6 (select/insert/update_creator/update_admin/delete_creator/delete_admin)") !== -1 &&
    migSrc.indexOf("conversation_members 5 (select/insert/update_own/update_creator_admin/delete_self_creator_admin)") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  const memberWraps = (doc) => [...doc.querySelectorAll("#grpChatMemberList .member-row-wrap")];
  const wrapFor = (doc, name) => memberWraps(doc).find((r) => r.textContent.indexOf(name) !== -1);
  const btnIn = (wrap, label) => wrap && [...wrap.querySelectorAll(".btn")].find((b) => b.textContent.trim() === label);
  async function openGroup(w, name) {
    const doc = w.document;
    w.location.hash = "#messages";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    const row = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf(name) !== -1);
    check("inbox: row for \"" + name + "\" present", !!row);
    if (!row) return null;
    row.click();
    await sleep(1200);
    return doc;
  }
  async function openMembers(doc, w) {
    doc.getElementById("chatPeerName").click();
    await sleep(1200);
    check("members: modal opens", !doc.getElementById("groupMembersModal").classList.contains("hidden"));
  }

  // ---------- boot A: creator/admin (Smoke) on g1 ----------
  setUser(SMOKE_PROFILE); resetFixtures();
  let w = await boot();
  let doc = w.document;
  check("boot A: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  doc = await openGroup(w, "Dhaka Friends");
  if (doc) {
    check("boot A: header shows group name", doc.getElementById("chatPeerName").textContent === "Dhaka Friends");
    await openMembers(doc, w);
    check("boot A: rename row visible for admin", !doc.getElementById("grpChatRenameWrap").classList.contains("hidden"));
    check("boot A: rename input prefilled", doc.getElementById("grpChatRenameInput").value === "Dhaka Friends",
      JSON.stringify(doc.getElementById("grpChatRenameInput").value));
    check("boot A: 3 members listed", memberWraps(doc).length === 3, "members=" + memberWraps(doc).length);
    check("boot A: Leave hidden for creator", doc.getElementById("grpChatLeaveBtn").classList.contains("hidden"));
    check("boot A: Delete visible for creator", !doc.getElementById("grpChatDeleteBtn").classList.contains("hidden"));

    // rename to "Dhaka Adda"
    const updBefore = updatedRows.length;
    doc.getElementById("grpChatRenameInput").value = "Dhaka Adda";
    doc.getElementById("grpChatRenameBtn").click();
    await sleep(1200);
    const ren = updatedRows.find((u) => u.table === "conversations" && u.row && u.row.name === "Dhaka Adda");
    check("boot A: rename update recorded on conversations",
      !!ren && ren.filters.some((f) => f[0] === "id" && f[1] === "g1"), JSON.stringify(updatedRows.slice(updBefore)));
    check("boot A: header shows new name", doc.getElementById("chatPeerName").textContent === "Dhaka Adda",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
    check("boot A: modal title shows new name", doc.getElementById("grpChatTitle").textContent === "Dhaka Adda");
    check("boot A: toast says renamed", lastToast(doc).indexOf("Group renamed") !== -1, JSON.stringify(lastToast(doc)));
    const inboxRow = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf("Dhaka Adda") !== -1);
    check("boot A: inbox row shows new name", !!inboxRow);

    // empty rename rejected, no update sent
    const updBefore2 = updatedRows.length;
    doc.getElementById("grpChatRenameInput").value = "   ";
    doc.getElementById("grpChatRenameBtn").click();
    await sleep(800);
    check("boot A: empty rename sends no update", updatedRows.length === updBefore2,
      "updates=" + (updatedRows.length - updBefore2));
    check("boot A: name unchanged after empty rename", doc.getElementById("chatPeerName").textContent === "Dhaka Adda");

    // promote Sakib to admin, then demote back
    let sakibWrap = wrapFor(doc, "Sakib Hasan");
    check("boot A: Sakib has a Make admin button", !!btnIn(sakibWrap, "Make admin"));
    check("boot A: my own row has no Make admin button", !btnIn(wrapFor(doc, "Smoke Test"), "Make admin"));
    if (btnIn(sakibWrap, "Make admin")) {
      btnIn(sakibWrap, "Make admin").click();
      await sleep(1200);
      const prom = updatedRows.find((u) => u.table === "conversation_members" && u.row && u.row.role === "admin" &&
        u.filters.some((f) => f[0] === "user_id" && f[1] === OTHER.id));
      check("boot A: promote update recorded (role=admin)", !!prom, JSON.stringify(updatedRows));
      check("boot A: Sakib row now says Admin",
        wrapFor(doc, "Sakib Hasan") && wrapFor(doc, "Sakib Hasan").textContent.indexOf("Admin") !== -1,
        wrapFor(doc, "Sakib Hasan") && JSON.stringify(wrapFor(doc, "Sakib Hasan").textContent.slice(0, 120)));
      check("boot A: Sakib now has a Remove admin button", !!btnIn(wrapFor(doc, "Sakib Hasan"), "Remove admin"));
      check("boot A: toast says made admin", lastToast(doc).indexOf("is now an admin") !== -1, JSON.stringify(lastToast(doc)));
      sakibWrap = wrapFor(doc, "Sakib Hasan");
      if (btnIn(sakibWrap, "Remove admin")) {
        btnIn(sakibWrap, "Remove admin").click();
        await sleep(1200);
        const dem = updatedRows.find((u) => u.table === "conversation_members" && u.row && u.row.role === "member" &&
          u.filters.some((f) => f[0] === "user_id" && f[1] === OTHER.id));
        check("boot A: demote update recorded (role=member)", !!dem);
        check("boot A: Sakib row back to Member",
          wrapFor(doc, "Sakib Hasan") && wrapFor(doc, "Sakib Hasan").textContent.indexOf("Member") !== -1);
        check("boot A: Sakib has Make admin again", !!btnIn(wrapFor(doc, "Sakib Hasan"), "Make admin"));
      }
    }

    // regression: remove Rahim still works
    const rahimWrap = wrapFor(doc, "Rahim Uddin");
    check("boot A: Rahim has a Remove button", !!btnIn(rahimWrap, "Remove"));
    if (btnIn(rahimWrap, "Remove")) {
      btnIn(rahimWrap, "Remove").click();
      await sleep(1200);
      check("boot A: remove delete recorded for Rahim",
        deletedRows.some((d) => d.table === "conversation_members" &&
          d.filters.some((f) => f[0] === "user_id" && f[1] === THIRD.id)));
      check("boot A: 2 members after removal", memberWraps(doc).length === 2, "members=" + memberWraps(doc).length);
    }
  }

  // ---------- boot B: plain member (Sakib) on g1 ----------
  setUser(OTHER); resetFixtures();
  w = await boot();
  doc = w.document;
  doc = await openGroup(w, "Dhaka Friends");
  if (doc) {
    check("boot B: header shows group name", doc.getElementById("chatPeerName").textContent === "Dhaka Friends");
    await openMembers(doc, w);
    check("boot B: rename row hidden for plain member", doc.getElementById("grpChatRenameWrap").classList.contains("hidden"));
    check("boot B: 3 members listed", memberWraps(doc).length === 3, "members=" + memberWraps(doc).length);
    const anyAdminBtn = memberWraps(doc).some((wr) => btnIn(wr, "Make admin") || btnIn(wr, "Remove admin"));
    check("boot B: no promote/demote buttons for plain member", !anyAdminBtn);
    const anyRemoveBtn = memberWraps(doc).some((wr) => btnIn(wr, "Remove"));
    check("boot B: no Remove buttons for plain member", !anyRemoveBtn);
    check("boot B: Leave visible for member", !doc.getElementById("grpChatLeaveBtn").classList.contains("hidden"));
    check("boot B: Delete hidden for member", doc.getElementById("grpChatDeleteBtn").classList.contains("hidden"));
    check("boot B: add-friends section hidden for member", doc.getElementById("grpChatAddWrap").classList.contains("hidden"));
  }

  // ---------- boot C: non-creator admin (Rahim) on g3 ----------
  setUser(THIRD); resetFixtures();
  w = await boot();
  doc = w.document;
  doc = await openGroup(w, "Admin Test");
  if (doc) {
    check("boot C: header shows group name", doc.getElementById("chatPeerName").textContent === "Admin Test");
    await openMembers(doc, w);
    check("boot C: rename row visible for non-creator admin", !doc.getElementById("grpChatRenameWrap").classList.contains("hidden"));
    check("boot C: rename input prefilled", doc.getElementById("grpChatRenameInput").value === "Admin Test");
    doc.getElementById("grpChatRenameInput").value = "Admin Test 2";
    doc.getElementById("grpChatRenameBtn").click();
    await sleep(1200);
    check("boot C: rename update recorded (non-creator admin)",
      updatedRows.some((u) => u.table === "conversations" && u.row && u.row.name === "Admin Test 2" &&
        u.filters.some((f) => f[0] === "id" && f[1] === "g3")), JSON.stringify(updatedRows));
    check("boot C: header shows new name", doc.getElementById("chatPeerName").textContent === "Admin Test 2");
    const anyAdminBtn = memberWraps(doc).some((wr) => btnIn(wr, "Make admin") || btnIn(wr, "Remove admin"));
    check("boot C: no promote/demote buttons (creator-only)", !anyAdminBtn);
    const smokeWrap = wrapFor(doc, "Smoke Test");
    check("boot C: Smoke has a Remove button for admin", !!btnIn(smokeWrap, "Remove"));
    if (btnIn(smokeWrap, "Remove")) {
      btnIn(smokeWrap, "Remove").click();
      await sleep(1200);
      check("boot C: remove delete recorded for Smoke",
        deletedRows.some((d) => d.table === "conversation_members" &&
          d.filters.some((f) => f[0] === "conversation_id" && f[1] === "g3") &&
          d.filters.some((f) => f[0] === "user_id" && f[1] === SMOKE_USER.id)));
      check("boot C: 2 members after removal", memberWraps(doc).length === 2, "members=" + memberWraps(doc).length);
    }
    check("boot C: Leave visible for non-creator admin", !doc.getElementById("grpChatLeaveBtn").classList.contains("hidden"));
    check("boot C: Delete hidden for non-creator", doc.getElementById("grpChatDeleteBtn").classList.contains("hidden"));
  }

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll group admin checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
