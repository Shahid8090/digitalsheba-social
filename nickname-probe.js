#!/usr/bin/env node
/* DigitalSheba — Chat nicknames + chat colour probe (batch-3 item 12, v8.19).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots:
 *  - boot A (Smoke, 1-1 with Sakib): set nickname "Saku" — header, inbox row
 *    and @username behaviour; pick a purple colour — --chat-accent on the
 *    chat window + rpc recorded; remove nickname + reset colour to default
 *  - boot B (Smoke, group g1): seeded group nickname shows on the sender
 *    name + inbox preview; settings modal lists per-member nickname inputs
 *    (no row for self); change Rahim's nickname via the input; pick a green
 *    group colour — rpc recorded + accent applied; members modal shows the
 *    nickname with the real name underneath
 *  - boot C (Sakib's view): my nickname for him does NOT leak into his view
 *    (header/inbox show my real name), but the shared 1-1 colour DOES show
 *    for him; he can set his own nickname for me
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=100, sw.js v100,
 * migration-v36 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node nickname-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v36.sql"), "utf8");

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

let FAKE_CONVS = [
  { id: "g1", created_by: FAKE_USER.id, name: "Dhaka Friends", accent_color: null, created_at: iso(NOW - 5 * H) },
];
let FAKE_MEMBERS = [
  { id: "cm1", conversation_id: "g1", user_id: FAKE_USER.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm2", conversation_id: "g1", user_id: OTHER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm3", conversation_id: "g1", user_id: THIRD.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
];
let FAKE_MESSAGES = [
  { id: "m1", sender_id: OTHER.id, receiver_id: FAKE_USER.id, conversation_id: null, content: "Hi Shahid!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 3 * H) },
  { id: "m2", sender_id: FAKE_USER.id, receiver_id: OTHER.id, conversation_id: null, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: iso(NOW - 2 * H - 1000) },
  { id: "gm1", sender_id: OTHER.id, receiver_id: null, conversation_id: "g1", content: "Hello everyone", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 1 * H) },
  { id: "gm2", sender_id: FAKE_USER.id, receiver_id: null, conversation_id: "g1", content: "Hi!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 30 * 60000) },
  { id: "gm3", sender_id: THIRD.id, receiver_id: null, conversation_id: "g1", content: "Hey all", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 10 * 60000) },
];
const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: FAKE_USER.id, receiver_id: OTHER.id, status: "accepted", created_at: iso(NOW - 10 * H) },
  { id: "fr2", sender_id: THIRD.id, receiver_id: FAKE_USER.id, status: "accepted", created_at: iso(NOW - 9 * H) },
];
// chat_nicknames / chat_colors fixtures — reset per boot via resetFixtures()
let FAKE_NICKS = [];
let FAKE_COLORS = [];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];
const rpcCalls = [];
let msgSeq = 100;
const INIT_CONVS = JSON.parse(JSON.stringify(FAKE_CONVS));
const INIT_MEMBERS = JSON.parse(JSON.stringify(FAKE_MEMBERS));
const INIT_MESSAGES = JSON.parse(JSON.stringify(FAKE_MESSAGES));
const INIT_NICKS = [];
const INIT_COLORS = [];
const SMOKE_USER = { ...FAKE_USER };
const SMOKE_PROFILE = { ...FAKE_PROFILE };
function resetFixtures() {
  FAKE_CONVS = JSON.parse(JSON.stringify(INIT_CONVS));
  FAKE_MEMBERS = JSON.parse(JSON.stringify(INIT_MEMBERS));
  FAKE_MESSAGES = JSON.parse(JSON.stringify(INIT_MESSAGES));
  FAKE_NICKS = JSON.parse(JSON.stringify(INIT_NICKS));
  FAKE_COLORS = JSON.parse(JSON.stringify(INIT_COLORS));
  insertedRows.length = 0; deletedRows.length = 0; updatedRows.length = 0; rpcCalls.length = 0;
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
      if (this._order && this._order.col === "created_at") {
        data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      }
    } else if (this.table === "conversations") {
      data = applyFilters(FAKE_CONVS).map((c) => ({ ...c }));
    } else if (this.table === "conversation_members") {
      data = applyFilters(FAKE_MEMBERS).map((x) => ({ ...x }));
    } else if (this.table === "chat_nicknames") {
      data = applyFilters(FAKE_NICKS).map((x) => ({ ...x }));
    } else if (this.table === "chat_colors") {
      data = applyFilters(FAKE_COLORS).map((x) => ({ ...x }));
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
// RPC stub: applies the three chat RPCs to the fixtures (server-side rules
// mirrored: empty nickname / null colour deletes the row).
async function rpcStub(fn, args) {
  rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
  if (fn === "set_chat_nickname") {
    const setter = FAKE_USER.id;
    const key = (x) => x.setter_id === setter && x.target_id === args.p_target_id &&
      (x.conversation_id || null) === (args.p_conversation_id || null);
    if (!args.p_nickname) FAKE_NICKS = FAKE_NICKS.filter((x) => !key(x));
    else {
      const ex = FAKE_NICKS.find(key);
      if (ex) ex.nickname = args.p_nickname;
      else FAKE_NICKS.push({ id: "cn-" + Math.random().toString(36).slice(2), setter_id: setter, target_id: args.p_target_id, conversation_id: args.p_conversation_id || null, nickname: args.p_nickname });
    }
    return { data: true, error: null };
  }
  if (fn === "set_chat_color_1to1") {
    const a = FAKE_USER.id < args.p_peer_id ? FAKE_USER.id : args.p_peer_id;
    const b = FAKE_USER.id < args.p_peer_id ? args.p_peer_id : FAKE_USER.id;
    if (!args.p_color) FAKE_COLORS = FAKE_COLORS.filter((x) => !(x.peer_a === a && x.peer_b === b));
    else {
      const ex = FAKE_COLORS.find((x) => x.peer_a === a && x.peer_b === b);
      if (ex) ex.color = args.p_color;
      else FAKE_COLORS.push({ id: "cc-" + Math.random().toString(36).slice(2), peer_a: a, peer_b: b, color: args.p_color });
    }
    return { data: true, error: null };
  }
  if (fn === "set_group_chat_color") {
    const g = FAKE_CONVS.find((c) => c.id === args.p_conversation_id);
    if (g) g.accent_color = args.p_color || null;
    return { data: true, error: null };
  }
  return { data: null, error: null };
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
  rpc: rpcStub,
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
  check("chat settings markup in index.html",
    html.indexOf('id="chatSettingsBtn"') !== -1 && html.indexOf('id="chatSettingsModal"') !== -1 &&
    html.indexOf('id="chatSettingsTitle"') !== -1 && html.indexOf('id="chatNickSection"') !== -1 &&
    html.indexOf('id="chatNickInput"') !== -1 && html.indexOf('id="chatNickSaveBtn"') !== -1 &&
    html.indexOf('id="chatNickRemoveBtn"') !== -1 && html.indexOf('id="chatGroupNickSection"') !== -1 &&
    html.indexOf('id="chatGroupNickList"') !== -1 && html.indexOf('id="chatColorRow"') !== -1);
  check("app.js has nickname + colour code",
    appSrc.indexOf("refreshChatCustomizations") !== -1 && appSrc.indexOf("chatNicknameFor") !== -1 &&
    appSrc.indexOf("chatDisplayName") !== -1 && appSrc.indexOf("applyChatColor") !== -1 &&
    appSrc.indexOf("openChatSettings") !== -1 && appSrc.indexOf("saveChatNickname") !== -1 &&
    appSrc.indexOf("saveGroupNickname") !== -1 && appSrc.indexOf("saveChatColor") !== -1 &&
    appSrc.indexOf('sb.rpc("set_chat_nickname"') !== -1 &&
    appSrc.indexOf('sb.rpc("set_chat_color_1to1"') !== -1 &&
    appSrc.indexOf('sb.rpc("set_group_chat_color"') !== -1 &&
    appSrc.indexOf("CHAT_COLORS") !== -1 && appSrc.indexOf("--chat-accent") !== -1);
  check("i18n keys for nicknames + colour (en+bn)",
    appSrc.indexOf('chat_settings: "Chat settings"') !== -1 &&
    appSrc.indexOf('nickname: "Nickname"') !== -1 &&
    appSrc.indexOf('nickname_saved: "Nickname saved"') !== -1 &&
    appSrc.indexOf('nickname_removed: "Nickname removed"') !== -1 &&
    appSrc.indexOf('chat_color: "Chat colour"') !== -1 &&
    appSrc.indexOf('color_saved: "Chat colour updated"') !== -1 &&
    appSrc.indexOf('chat_settings: "চ্যাট সেটিংস"') !== -1 &&
    appSrc.indexOf('nickname: "ডাকনাম"') !== -1 &&
    appSrc.indexOf('nickname_saved: "ডাকনাম সংরক্ষণ করা হয়েছে"') !== -1 &&
    appSrc.indexOf('chat_color: "চ্যাটের রং"') !== -1 &&
    appSrc.indexOf('color_saved: "চ্যাটের রং বদলানো হয়েছে"') !== -1);
  check("chat colour CSS present",
    css.indexOf("--chat-accent") !== -1 &&
    css.indexOf(".msg-row.mine .msg-bubble { background: var(--chat-accent, var(--blue));") !== -1 &&
    css.indexOf(".chat-color-swatch") !== -1 && css.indexOf(".chat-nick-row") !== -1 &&
    css.indexOf(".chat-nick-label") !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v36 content",
    migSrc.indexOf("chat_nicknames") !== -1 &&
    migSrc.indexOf("chat_colors") !== -1 &&
    migSrc.indexOf("accent_color") !== -1 &&
    migSrc.indexOf("chat_nicknames_1to1_unique") !== -1 &&
    migSrc.indexOf("chat_nicknames_group_unique") !== -1 &&
    migSrc.indexOf("chat_colors_one_pair") !== -1 &&
    migSrc.indexOf("set_chat_nickname") !== -1 &&
    migSrc.indexOf("set_chat_color_1to1") !== -1 &&
    migSrc.indexOf("set_group_chat_color") !== -1 &&
    migSrc.indexOf("chat_nicknames 4 (select/insert/update/delete_own)") !== -1 &&
    migSrc.indexOf("chat_colors 4 (select/insert/update/delete_party)") !== -1 &&
    migSrc.indexOf("policyname") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  const chatAccent = (doc) => doc.getElementById("chatWindowCol").style.getPropertyValue("--chat-accent");
  async function openMessages(w) {
    const doc = w.document;
    w.location.hash = "#messages";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return doc;
  }
  async function openChatRow(doc, name) {
    const row = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf(name) !== -1);
    check("inbox: row for \"" + name + "\" present", !!row);
    if (!row) return false;
    row.click();
    await sleep(1200);
    return true;
  }
  async function openSettings(doc) {
    doc.getElementById("chatSettingsBtn").click();
    await sleep(900);
    check("settings: modal opens", !doc.getElementById("chatSettingsModal").classList.contains("hidden"));
  }
  const swatches = (doc) => [...doc.querySelectorAll("#chatColorRow .chat-color-swatch")];
  const swatchFor = (doc, color) => swatches(doc).find((b) => (b.getAttribute("aria-label") || "") === color);

  // ---------- boot A: Smoke, 1-1 with Sakib ----------
  setUser(SMOKE_PROFILE); resetFixtures();
  let w = await boot();
  let doc = w.document;
  check("boot A: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  doc = await openMessages(w);
  if (await openChatRow(doc, "Sakib Hasan")) {
    check("boot A: header shows real name first", doc.getElementById("chatPeerName").textContent === "Sakib Hasan",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
    check("boot A: no accent before any colour is picked", chatAccent(doc) === "", JSON.stringify(chatAccent(doc)));
    await openSettings(doc);
    check("boot A: nickname section visible, group section hidden",
      !doc.getElementById("chatNickSection").classList.contains("hidden") &&
      doc.getElementById("chatGroupNickSection").classList.contains("hidden"));
    check("boot A: nickname input empty, Remove hidden",
      doc.getElementById("chatNickInput").value === "" &&
      doc.getElementById("chatNickRemoveBtn").classList.contains("hidden"));
    check("boot A: 8 colour swatches (Default + 7)", swatches(doc).length === 8, "swatches=" + swatches(doc).length);
    check("boot A: Default swatch selected", swatches(doc)[0].classList.contains("selected"));

    // set nickname "Saku"
    doc.getElementById("chatNickInput").value = "Saku";
    doc.getElementById("chatNickSaveBtn").click();
    await sleep(1200);
    const nickRpc = rpcCalls.find((c) => c.fn === "set_chat_nickname" && c.args.p_target_id === OTHER.id && c.args.p_conversation_id === null && c.args.p_nickname === "Saku");
    check("boot A: nickname rpc recorded (target Sakib, 1-1, 'Saku')", !!nickRpc, JSON.stringify(rpcCalls));
    check("boot A: header shows nickname", doc.getElementById("chatPeerName").textContent === "Saku",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
    check("boot A: @username still real", doc.getElementById("chatPeerUsername").textContent === "@sakib_test");
    check("boot A: toast says nickname saved", lastToast(doc).indexOf("Nickname saved") !== -1, JSON.stringify(lastToast(doc)));
    check("boot A: inbox row shows nickname",
      [...doc.querySelectorAll("#convList .conv-row")].some((r) => r.querySelector(".conv-name") && r.querySelector(".conv-name").textContent === "Saku"));
    check("boot A: Remove button now visible", !doc.getElementById("chatNickRemoveBtn").classList.contains("hidden"));

    // pick purple colour
    const purple = swatchFor(doc, "#8b5cf6");
    check("boot A: purple swatch present", !!purple);
    if (purple) {
      purple.click();
      await sleep(1200);
      const colRpc = rpcCalls.find((c) => c.fn === "set_chat_color_1to1" && c.args.p_peer_id === OTHER.id && c.args.p_color === "#8b5cf6");
      check("boot A: 1-1 colour rpc recorded (peer Sakib, #8b5cf6)", !!colRpc, JSON.stringify(rpcCalls));
      check("boot A: --chat-accent is purple", chatAccent(doc) === "#8b5cf6", JSON.stringify(chatAccent(doc)));
      check("boot A: purple swatch selected", !!(swatchFor(doc, "#8b5cf6") && swatchFor(doc, "#8b5cf6").classList.contains("selected")));
      check("boot A: toast says colour updated", lastToast(doc).indexOf("Chat colour updated") !== -1, JSON.stringify(lastToast(doc)));
    }

    // reopen settings — nickname persists in the input
    doc.getElementById("chatSettingsCloseBtn").click();
    await sleep(400);
    await openSettings(doc);
    check("boot A: nickname input still 'Saku' on reopen", doc.getElementById("chatNickInput").value === "Saku",
      JSON.stringify(doc.getElementById("chatNickInput").value));
    check("boot A: purple still selected on reopen",
      !!(swatchFor(doc, "#8b5cf6") && swatchFor(doc, "#8b5cf6").classList.contains("selected")));

    // remove nickname
    doc.getElementById("chatNickRemoveBtn").click();
    await sleep(1200);
    const rmRpc = rpcCalls.find((c) => c.fn === "set_chat_nickname" && c.args.p_target_id === OTHER.id && c.args.p_nickname === null);
    check("boot A: remove-nickname rpc recorded (nickname null)", !!rmRpc, JSON.stringify(rpcCalls));
    check("boot A: header back to real name", doc.getElementById("chatPeerName").textContent === "Sakib Hasan");
    check("boot A: inbox row back to real name",
      [...doc.querySelectorAll("#convList .conv-row")].some((r) => r.querySelector(".conv-name") && r.querySelector(".conv-name").textContent === "Sakib Hasan"));
    check("boot A: toast says nickname removed", lastToast(doc).indexOf("Nickname removed") !== -1, JSON.stringify(lastToast(doc)));

    // reset colour to default
    swatches(doc)[0].click();
    await sleep(1200);
    const defRpc = rpcCalls.find((c) => c.fn === "set_chat_color_1to1" && c.args.p_peer_id === OTHER.id && c.args.p_color === null);
    check("boot A: reset-colour rpc recorded (colour null)", !!defRpc, JSON.stringify(rpcCalls));
    check("boot A: --chat-accent cleared", chatAccent(doc) === "", JSON.stringify(chatAccent(doc)));
    check("boot A: Default swatch selected again", swatches(doc)[0].classList.contains("selected"));
  }

  // ---------- boot B: Smoke, group g1 (seeded group nicknames for Sakib + Rahim) ----------
  setUser(SMOKE_PROFILE); resetFixtures();
  FAKE_NICKS = [
    { id: "cn-seed1", setter_id: SMOKE_USER.id, target_id: OTHER.id, conversation_id: "g1", nickname: "Saku" },
    { id: "cn-seed2", setter_id: SMOKE_USER.id, target_id: THIRD.id, conversation_id: "g1", nickname: "Rahim Bhai" },
  ];
  w = await boot();
  doc = w.document;
  doc = await openMessages(w);
  if (await openChatRow(doc, "Dhaka Friends")) {
    check("boot B: header shows group name", doc.getElementById("chatPeerName").textContent === "Dhaka Friends");
    const senderNames = [...doc.querySelectorAll("#chatMessages .msg-sender-name")].map((e) => e.textContent);
    check("boot B: Sakib's bubble shows group nickname 'Saku'", senderNames.indexOf("Saku") !== -1, JSON.stringify(senderNames));
    check("boot B: Rahim's bubble shows group nickname 'Rahim Bhai'", senderNames.indexOf("Rahim Bhai") !== -1, JSON.stringify(senderNames));
    check("boot B: inbox preview uses nickname (latest msg is Rahim's)",
      [...doc.querySelectorAll("#convList .conv-row")].some((r) => r.textContent.indexOf("Rahim Bhai: Hey all") !== -1));
    await openSettings(doc);
    check("boot B: nickname section hidden, group section visible",
      doc.getElementById("chatNickSection").classList.contains("hidden") &&
      !doc.getElementById("chatGroupNickSection").classList.contains("hidden"));
    const nickRows = [...doc.querySelectorAll("#chatGroupNickList .chat-nick-row")];
    check("boot B: 2 member nickname rows (Sakib + Rahim, not self)", nickRows.length === 2, "rows=" + nickRows.length);
    const sakibRow = nickRows.find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
    const rahimRow = nickRows.find((r) => r.textContent.indexOf("Rahim Uddin") !== -1);
    check("boot B: Sakib's input prefilled 'Saku'",
      !!(sakibRow && sakibRow.querySelector("input") && sakibRow.querySelector("input").value === "Saku"));
    check("boot B: Rahim's input prefilled 'Rahim Bhai'",
      !!(rahimRow && rahimRow.querySelector("input") && rahimRow.querySelector("input").value === "Rahim Bhai"));
    // change Sakib's nickname via the input
    if (sakibRow) {
      const inp = sakibRow.querySelector("input");
      inp.value = "Sakib Bhai";
      inp.dispatchEvent(new w.Event("change", { bubbles: true }));
      await sleep(1200);
      const gNickRpc = rpcCalls.find((c) => c.fn === "set_chat_nickname" && c.args.p_target_id === OTHER.id && c.args.p_conversation_id === "g1" && c.args.p_nickname === "Sakib Bhai");
      check("boot B: group nickname rpc recorded (target Sakib, g1, 'Sakib Bhai')", !!gNickRpc, JSON.stringify(rpcCalls));
      const senderNames2 = [...doc.querySelectorAll("#chatMessages .msg-sender-name")].map((e) => e.textContent);
      check("boot B: Sakib's bubble now shows 'Sakib Bhai'", senderNames2.indexOf("Sakib Bhai") !== -1, JSON.stringify(senderNames2));
    }
    // pick green group colour
    const green = swatchFor(doc, "#2f9e44");
    check("boot B: green swatch present", !!green);
    if (green) {
      green.click();
      await sleep(1200);
      const gColRpc = rpcCalls.find((c) => c.fn === "set_group_chat_color" && c.args.p_conversation_id === "g1" && c.args.p_color === "#2f9e44");
      check("boot B: group colour rpc recorded (g1, #2f9e44)", !!gColRpc, JSON.stringify(rpcCalls));
      check("boot B: --chat-accent is green", chatAccent(doc) === "#2f9e44", JSON.stringify(chatAccent(doc)));
    }
    // members modal shows nickname + real name
    doc.getElementById("chatSettingsCloseBtn").click();
    await sleep(400);
    doc.getElementById("chatPeerName").click();
    await sleep(1200);
    check("boot B: members modal opens", !doc.getElementById("groupMembersModal").classList.contains("hidden"));
    const sakibWrap = [...doc.querySelectorAll("#grpChatMemberList .member-row-wrap")].find((r) => r.textContent.indexOf("Sakib Bhai") !== -1);
    check("boot B: members list shows 'Sakib Bhai' with real name 'Sakib Hasan'",
      !!(sakibWrap && sakibWrap.textContent.indexOf("Sakib Hasan") !== -1),
      sakibWrap && JSON.stringify(sakibWrap.textContent.slice(0, 120)));
  }

  // ---------- boot C: Sakib's view — nickname does NOT leak, colour IS shared ----------
  setUser(OTHER); resetFixtures();
  FAKE_NICKS = [{ id: "cn-seed", setter_id: SMOKE_USER.id, target_id: OTHER.id, conversation_id: null, nickname: "Saku" }];
  FAKE_COLORS = [{ id: "cc-seed", peer_a: SMOKE_USER.id, peer_b: OTHER.id, color: "#8b5cf6" }];
  w = await boot();
  doc = w.document;
  doc = await openMessages(w);
  if (await openChatRow(doc, "Smoke Test")) {
    check("boot C: header shows my real name, not his nickname for me",
      doc.getElementById("chatPeerName").textContent === "Smoke Test",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
    check("boot C: inbox row shows my real name",
      [...doc.querySelectorAll("#convList .conv-row")].some((r) => r.querySelector(".conv-name") && r.querySelector(".conv-name").textContent === "Smoke Test"));
    check("boot C: shared colour IS visible to him (--chat-accent purple)",
      chatAccent(doc) === "#8b5cf6", JSON.stringify(chatAccent(doc)));
    // Sakib sets his own nickname for me
    await openSettings(doc);
    check("boot C: his nickname input starts empty", doc.getElementById("chatNickInput").value === "");
    doc.getElementById("chatNickInput").value = "Shahid Bhai";
    doc.getElementById("chatNickSaveBtn").click();
    await sleep(1200);
    const hisRpc = rpcCalls.find((c) => c.fn === "set_chat_nickname" && c.args.p_target_id === SMOKE_USER.id && c.args.p_nickname === "Shahid Bhai");
    check("boot C: his own nickname rpc recorded (target me, 'Shahid Bhai')", !!hisRpc, JSON.stringify(rpcCalls));
    check("boot C: his header now shows his nickname for me",
      doc.getElementById("chatPeerName").textContent === "Shahid Bhai",
      JSON.stringify(doc.getElementById("chatPeerName").textContent));
  }

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll nickname + colour checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
