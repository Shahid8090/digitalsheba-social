#!/usr/bin/env node
/* DigitalSheba — Notification preferences + mutual friends probe (batch-2 item 14, v8.5).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - Settings shows 15 per-type toggle rows; toggling one upserts
 *    notification_preferences (onConflict user_id,type) and updates state
 *  - notify() honours the recipient's preference via the notif_type_enabled
 *    rpc: following Sakib (follow disabled) creates NO notification row,
 *    following Rahim (no row = on) DOES create one
 *  - the notifications list hides rows of disabled types (like + comment
 *    after the toggle) and the unread badge counts only enabled types
 *  - mutual counts appear on the profile header, the profile Friends tab,
 *    the Viewers tab, the People directory rows and the People Friends tab
 * Also checks the static files (migration v24, markup, CSS, i18n, send-push).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node notifprefs-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const sendPushSrc = fs.readFileSync(path.join(DIR, "supabase", "functions", "send-push", "index.ts"), "utf8");
const migration = fs.existsSync(path.join(DIR, "migration-v24.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v24.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const KARIM = { id: "44444444-5555-6666-7777-888888888888", name: "Karim Mia", username: "karim_test", email: "karim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const JAMAL = { id: "55555555-6666-7777-8888-999999999999", name: "Jamal Hossain", username: "jamal_test", email: "jamal@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM, KARIM, JAMAL];
const NOW = Date.now();
const H = 3600 * 1000;
// Accepted friend requests: me<->Sakib, me<->Rahim, Sakib<->Rahim.
// Mutual follows: Sakib<->Rahim only (I follow nobody yet).
// => my friends = {Sakib, Rahim}; mutual(Sakib) = {Rahim} = 1; mutual(Rahim) = {Sakib} = 1.
const FAKE_FRIEND_REQUESTS = [
  { id: "fr-1", sender_id: FAKE_USER.id, receiver_id: SAKIB.id, status: "accepted", created_at: new Date(NOW - 30 * 24 * H).toISOString() },
  { id: "fr-2", sender_id: FAKE_USER.id, receiver_id: RAHIM.id, status: "accepted", created_at: new Date(NOW - 29 * 24 * H).toISOString() },
  { id: "fr-3", sender_id: SAKIB.id, receiver_id: RAHIM.id, status: "accepted", created_at: new Date(NOW - 28 * 24 * H).toISOString() },
];
const FAKE_FOLLOWS = [
  { follower_id: SAKIB.id, following_id: RAHIM.id },
  { follower_id: RAHIM.id, following_id: SAKIB.id },
];
// Preferences: I disabled "like"; Sakib disabled "follow" (for me, follow is on).
const FAKE_PREFS = [
  { user_id: FAKE_USER.id, type: "like", enabled: false },
  { user_id: KARIM.id, type: "friend_request", enabled: false },
];
const FAKE_NOTIFICATIONS = [
  { id: "n1", user_id: FAKE_USER.id, actor_id: SAKIB.id, type: "like", post_id: "p1", detail: null, is_read: false, created_at: new Date(NOW - 2 * H).toISOString(), profiles: { id: SAKIB.id, name: SAKIB.name, username: SAKIB.username, avatar_url: null, verified: false } },
  { id: "n2", user_id: FAKE_USER.id, actor_id: SAKIB.id, type: "comment", post_id: "p1", detail: null, is_read: false, created_at: new Date(NOW - 1 * H).toISOString(), profiles: { id: SAKIB.id, name: SAKIB.name, username: SAKIB.username, avatar_url: null, verified: false } },
  { id: "n3", user_id: FAKE_USER.id, actor_id: RAHIM.id, type: "follow", post_id: null, detail: null, is_read: false, created_at: new Date(NOW - 30 * 60 * 1000).toISOString(), profiles: { id: RAHIM.id, name: RAHIM.name, username: RAHIM.username, avatar_url: null, verified: false } },
];
const FAKE_VIEWS = [{ profile_id: FAKE_USER.id, viewer_id: RAHIM.id, viewed_at: new Date(NOW - 3 * H).toISOString() }];
const INSERTS = []; // every sb insert: { table, row }
const UPSERTS = []; // every sb upsert: { table, row, opts }
const DELETES = []; // every sb delete: { table, eqs }
const RPC_CALLS = []; // every sb rpc: { fn, args }
const CHANNELS = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._eqs = {}; this._in = null; this._or = null; this._not = null; this._order = null; this._deleted = false; this._neq = {}; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq(col, val) { this._neq[col] = val; return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; }
  not(col, op, val) { this._not = { col, op, val }; return this; }
  or(expr) { this._or = expr; return this; }
  match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { INSERTS.push({ table: this.table, row: row || null }); return this; }
  update() { return this; }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) {
    UPSERTS.push({ table: this.table, row: row || null, opts: opts || null });
    if (this.table === "notification_preferences" && row) {
      const i = FAKE_PREFS.findIndex((p) => p.user_id === row.user_id && p.type === row.type);
      if (i >= 0) FAKE_PREFS[i].enabled = row.enabled; else FAKE_PREFS.push({ user_id: row.user_id, type: row.type, enabled: row.enabled });
    }
    if (this.table === "follows" && row) FAKE_FOLLOWS.push({ follower_id: row.follower_id, following_id: row.following_id });
    return this;
  }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  _applyOr(rows) {
    if (!this._or) return rows;
    // "sender_id.eq.<id>,receiver_id.eq.<id>" — keep rows matching either side
    const m = this._or.match(/(\w+)\.eq\.([^,]+),(\w+)\.eq\.(.+)/);
    if (!m) return rows;
    return rows.filter((r) => String(r[m[1]]) === m[2] || String(r[m[3]]) === m[4]);
  }
  _applyNot(rows) {
    if (!this._not) return rows;
    if (this._not.op === "in" && typeof this._not.val === "string") {
      const vals = this._not.val.replace(/^\(|\)$/g, "").split(",").filter(Boolean);
      return rows.filter((r) => vals.indexOf(String(r[this._not.col])) === -1);
    }
    return rows;
  }
  then(res) {
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
      if (this.table === "follows") {
        for (let i = FAKE_FOLLOWS.length - 1; i >= 0; i--) {
          const f = FAKE_FOLLOWS[i];
          if (f.follower_id === this._eqs.follower_id && f.following_id === this._eqs.following_id) FAKE_FOLLOWS.splice(i, 1);
        }
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...FAKE_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      data = ALL_PROFILES.map((p) => ({ ...p }));
      if (this._neq.id) data = data.filter((p) => p.id !== this._neq.id);
      if (this._in && this._in.col === "id") data = data.filter((p) => this._in.vals.indexOf(p.id) !== -1);
    } else if (this.table === "friend_requests") {
      data = FAKE_FRIEND_REQUESTS.map((r) => ({ ...r }));
      if (this._eqs.status) data = data.filter((r) => r.status === this._eqs.status);
      data = this._applyOr(data);
    } else if (this.table === "follows") {
      data = FAKE_FOLLOWS.map((r) => ({ ...r }));
      Object.keys(this._eqs).forEach((c) => { data = data.filter((r) => String(r[c]) === String(this._eqs[c])); });
    } else if (this.table === "notification_preferences") {
      data = FAKE_PREFS.map((r) => ({ ...r }));
      Object.keys(this._eqs).forEach((c) => { data = data.filter((r) => String(r[c]) === String(this._eqs[c])); });
    } else if (this.table === "notifications") {
      data = FAKE_NOTIFICATIONS.map((r) => ({ ...r }));
      Object.keys(this._eqs).forEach((c) => { data = data.filter((r) => String(r[c]) === String(this._eqs[c])); });
      data = this._applyNot(data);
      if (this._order) data.sort((a, b) => this._order.asc ? (a.created_at < b.created_at ? -1 : 1) : (a.created_at > b.created_at ? -1 : 1));
    } else if (this.table === "profile_views") {
      data = FAKE_VIEWS.map((r) => ({ ...r }));
      Object.keys(this._eqs).forEach((c) => { data = data.filter((r) => String(r[c]) === String(this._eqs[c])); });
    } else data = [];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function channelStub(name) {
  const ch = {
    _name: name, _handlers: [],
    on(type, filter, cb) { ch._handlers.push({ type, filter: filter || {}, cb }); return ch; },
    subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; },
    unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; },
    send() { return Promise.resolve(); },
  };
  CHANNELS.push(ch);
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
    RPC_CALLS.push({ fn, args: args || null });
    if (fn === "notif_type_enabled" && args) {
      const row = FAKE_PREFS.find((p) => p.user_id === args.p_recipient && p.type === args.p_type);
      return { data: row ? row.enabled : true, error: null };
    }
    return { data: null, error: null };
  },
  channel: (name) => channelStub(name),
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
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

function navTo(window, hash) {
  window.location.hash = "#" + hash;
  window.dispatchEvent(new window.Event("hashchange"));
}
function mutualTexts(doc, scope) {
  return [...(scope || doc).querySelectorAll(".p-mutual:not(.hidden)")].map((e) => e.textContent.trim());
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("settings markup: notifPrefsList", html.indexOf("notifPrefsList") !== -1 && html.indexOf('data-i18n="notif_prefs_h"') !== -1);
  check("app.js has notif prefs code",
    appSrc.indexOf("NOTIF_TYPES") !== -1 && appSrc.indexOf("notif_type_enabled") !== -1 &&
    appSrc.indexOf("refreshNotifPrefs") !== -1 && appSrc.indexOf("notifTypeOn") !== -1 &&
    appSrc.indexOf("paintNotifPrefs") !== -1 && appSrc.indexOf("notification_preferences") !== -1 &&
    appSrc.indexOf('onConflict: "user_id,type"') !== -1 &&
    appSrc.indexOf('.not("type", "in"') !== -1);
  check("app.js mutual on all four row builders",
    (appSrc.match(/p-mutual/g) || []).length >= 6 &&
    appSrc.indexOf("paintMutual(info.querySelector(\".p-mutual\"), p.id)") !== -1);
  check("i18n notif pref keys (en+bn)",
    appSrc.indexOf('notif_prefs_h: "Notification preferences"') !== -1 &&
    appSrc.indexOf('notif_prefs_h: "নোটিফিকেশন পছন্দ"') !== -1 &&
    appSrc.indexOf('notif_pref_like: "Likes"') !== -1 && appSrc.indexOf('notif_pref_like: "লাইক"') !== -1 &&
    appSrc.indexOf('notif_pref_follow: "New followers"') !== -1 &&
    appSrc.indexOf('notif_pref_call: "Missed calls"') !== -1 && appSrc.indexOf('notif_pref_call: "মিসড কল"') !== -1 &&
    appSrc.indexOf('notif_pref_saved: "Notification preference saved"') !== -1 &&
    appSrc.indexOf('notif_pref_story_reaction: "Story reactions"') !== -1);
  check("migration-v24.sql: table + 4 policies + function",
    migration.indexOf("notification_preferences") !== -1 &&
    migration.indexOf("notification_preferences_unique_user_type") !== -1 &&
    migration.indexOf("notification_preferences_select_own") !== -1 &&
    migration.indexOf("notification_preferences_insert_own") !== -1 &&
    migration.indexOf("notification_preferences_update_own") !== -1 &&
    migration.indexOf("notification_preferences_delete_own") !== -1 &&
    migration.indexOf("notif_type_enabled") !== -1 &&
    migration.indexOf("coalesce(") !== -1 &&
    migration.indexOf("'like', 'comment', 'follow'") !== -1 &&
    migration.indexOf("'story_reaction'") !== -1);
  check("send-push honours notification_preferences",
    sendPushSrc.indexOf("notification_preferences") !== -1 &&
    sendPushSrc.indexOf("disabled by preference") !== -1 &&
    sendPushSrc.indexOf("pref.enabled === false") !== -1);

  // ---------- live checks ----------
  const window = await boot();
  const doc = window.document;
  check("boot: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));

  // Badge counts only enabled types: like is off => 2 unread (comment + follow)
  const badge = doc.getElementById("notifBadge");
  check("badge excludes disabled like (2 unread)", badge && !badge.classList.contains("hidden") && badge.textContent.trim() === "2",
    badge ? ("text=" + badge.textContent.trim() + " hidden=" + badge.classList.contains("hidden")) : "no badge");

  // Settings: 15 toggle rows (v8.6 adds group_request, v8.9 adds follow_request, v8.10 adds verification, v8.14 adds birthday + memory, v8.22 adds event_reminder, v8.23 adds ludo_invite), like off, comment on
  navTo(window, "settings");
  await sleep(600);
  const prefsList = doc.getElementById("notifPrefsList");
  const rows = prefsList ? [...prefsList.querySelectorAll('input[data-ntype]')] : [];
  check("settings: 17 notif pref toggles", rows.length === 17, "got " + rows.length);
  const likeCb = prefsList ? prefsList.querySelector('input[data-ntype="like"]') : null;
  const commentCb = prefsList ? prefsList.querySelector('input[data-ntype="comment"]') : null;
  check("settings: like toggle OFF (pref row)", !!likeCb && likeCb.checked === false);
  check("settings: comment toggle ON (no row = default on)", !!commentCb && commentCb.checked === true);
  const groupReqCb = prefsList ? prefsList.querySelector('input[data-ntype="group_request"]') : null;
  check("settings: group_request toggle present + ON by default", !!groupReqCb && groupReqCb.checked === true);
  const followReqCb = prefsList ? prefsList.querySelector('input[data-ntype="follow_request"]') : null;
  check("settings: follow_request toggle present + ON by default", !!followReqCb && followReqCb.checked === true);
  const bdayCb = prefsList ? prefsList.querySelector('input[data-ntype="birthday"]') : null;
  check("settings: birthday toggle present + ON by default", !!bdayCb && bdayCb.checked === true);
  const memCb = prefsList ? prefsList.querySelector('input[data-ntype="memory"]') : null;
  check("settings: memory toggle present + ON by default", !!memCb && memCb.checked === true);

  // Toggle comment OFF -> upsert recorded, state updated
  if (commentCb) { commentCb.click(); await sleep(500); }
  const up = UPSERTS.find((u) => u.table === "notification_preferences" && u.row && u.row.type === "comment");
  check("toggle comment off upserts notification_preferences", !!up && up.row.enabled === false && up.opts && up.opts.onConflict === "user_id,type",
    up ? JSON.stringify(up.row) : "no upsert");

  // Notifications list: like + comment now filtered, only follow remains
  navTo(window, "notifications");
  await sleep(700);
  const notifRows = [...doc.querySelectorAll("#notifList .notif-row")];
  check("notifications list hides disabled like + comment (1 row)", notifRows.length === 1, "got " + notifRows.length);
  check("remaining row is Rahim's follow", notifRows.length === 1 && notifRows[0].textContent.indexOf("Rahim Uddin") !== -1 &&
    notifRows[0].textContent.indexOf("started following you") !== -1,
    notifRows.length ? notifRows[0].textContent.slice(0, 80) : "no rows");

  // Add Friend gate (2026-12-11: no user Follow buttons): Karim
  // (friend_request disabled) -> friend_requests insert but NO notification;
  // Jamal (no pref row) -> notification insert happens. rpc was consulted.
  navTo(window, "people");
  await sleep(700);
  check("directory: NO user follow buttons", !doc.querySelector("[data-follow]"));
  const karimBtn = doc.querySelector('[data-friend-add="' + KARIM.id + '"]');
  check("directory: Karim Add Friend button present", !!karimBtn);
  if (karimBtn) { karimBtn.click(); await sleep(700); }
  check("add Karim: friend_requests insert recorded",
    INSERTS.some((i) => i.table === "friend_requests" && i.row && i.row.receiver_id === KARIM.id));
  check("add Karim: NO notification insert (friend_request disabled for Karim)",
    !INSERTS.some((i) => i.table === "notifications" && i.row && i.row.user_id === KARIM.id));
  check("notify() consulted notif_type_enabled rpc for Karim/friend_request",
    RPC_CALLS.some((c) => c.fn === "notif_type_enabled" && c.args && c.args.p_recipient === KARIM.id && c.args.p_type === "friend_request"));
  navTo(window, "people");
  await sleep(700);
  const jamalBtn = doc.querySelector('[data-friend-add="' + JAMAL.id + '"]');
  check("directory: Jamal Add Friend button present", !!jamalBtn);
  if (jamalBtn) { jamalBtn.click(); await sleep(700); }
  check("add Jamal: notification insert recorded (friend_request on by default)",
    INSERTS.some((i) => i.table === "notifications" && i.row && i.row.user_id === JAMAL.id && i.row.type === "friend_request"));

  // Mutual: directory rows show "1 mutual friend" for both
  const dirMutual = mutualTexts(doc, doc.getElementById("peopleList"));
  check("directory rows show mutual counts", dirMutual.length === 2 && dirMutual.every((x) => x === "1 mutual friend"),
    JSON.stringify(dirMutual));

  // Profile header mutual
  navTo(window, "profile/" + SAKIB.id);
  await sleep(900);
  const profMutual = doc.getElementById("profMutual");
  check("profile header shows 1 mutual friend", !!profMutual && !profMutual.classList.contains("hidden") &&
    profMutual.textContent.trim() === "1 mutual friend",
    profMutual ? ("'" + profMutual.textContent.trim() + "' hidden=" + profMutual.classList.contains("hidden")) : "no el");

  // Profile Friends sub-tab rows
  const friendsTab = doc.querySelector('#profTabs [data-ptab-view="friends"]');
  if (friendsTab) { friendsTab.click(); await sleep(700); }
  const profFriendMutual = mutualTexts(doc, doc.getElementById("profileFriends"));
  check("profile Friends tab rows show mutual counts", profFriendMutual.indexOf("1 mutual friend") !== -1,
    JSON.stringify(profFriendMutual));

  // Viewers tab rows (my own profile)
  navTo(window, "profile/" + FAKE_USER.id);
  await sleep(900);
  const viewersTab = doc.querySelector('#profTabs [data-ptab-view="viewers"]');
  if (viewersTab) { viewersTab.click(); await sleep(700); }
  const viewerMutual = mutualTexts(doc, doc.getElementById("profileViewers"));
  check("viewers rows show mutual counts", viewerMutual.indexOf("1 mutual friend") !== -1,
    JSON.stringify(viewerMutual));

  // People Friends tab rows
  navTo(window, "people/friends");
  await sleep(700);
  const peopleFriendMutual = mutualTexts(doc, doc.getElementById("peopleList"));
  check("people Friends tab rows show mutual counts", peopleFriendMutual.length === 2 &&
    peopleFriendMutual.every((x) => x === "1 mutual friend"), JSON.stringify(peopleFriendMutual));

  check("no window errors at end", errors.length === 0, errors.slice(0, 3).join(" | "));
  console.log("\n" + (errors.length ? "FAIL (" + errors.length + " errors)" : "PASS") +
    " — notifprefs-probe: " + (errors.length ? "see FAIL lines above" : "all checks passed"));
  process.exit(errors.length ? 1 : 0);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
