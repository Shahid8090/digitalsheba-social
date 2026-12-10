#!/usr/bin/env node
/* DigitalSheba — Location share in chat probe (batch-3 item 13, v8.20).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots:
 *  - boot A (Smoke, 1-1 with Sakib): seeded location message renders a map
 *    card (coords + Open in Maps link); attach menu Location button +
 *    geolocation stub (Dhaka 23.8103, 90.4125) sends a location message
 *    (insert recorded with location_lat/lng, content ""); inbox preview
 *    shows the location snippet; replying to it shows the snippet in the
 *    reply bar; geolocation denied -> error toast + no insert; geolocation
 *    unsupported -> error toast + no insert
 *  - boot B (Smoke, group g1): seeded group location message renders a card;
 *    sending a location in the group inserts with conversation_id set
 *  - boot C (Sakib's view): he sees my location message as a map card too
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=101, sw.js v101,
 * migration-v37 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node location-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v37.sql"), "utf8");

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
  { id: "m1", sender_id: OTHER.id, receiver_id: FAKE_USER.id, conversation_id: null, content: "Hi Shahid!", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 3 * H) },
  { id: "m2", sender_id: FAKE_USER.id, receiver_id: OTHER.id, conversation_id: null, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: true, created_at: iso(NOW - 2 * H - 1000) },
  { id: "gm1", sender_id: OTHER.id, receiver_id: null, conversation_id: "g1", content: "Hello everyone", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 1 * H) },
  { id: "gm2", sender_id: FAKE_USER.id, receiver_id: null, conversation_id: "g1", content: "Hi!", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 30 * 60000) },
  { id: "gm3", sender_id: THIRD.id, receiver_id: null, conversation_id: "g1", content: "Hey all", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 10 * 60000) },
  { id: "m3", sender_id: OTHER.id, receiver_id: FAKE_USER.id, conversation_id: null, content: "", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: 23.8103, location_lng: 90.4125, parent_id: null, is_read: false, created_at: iso(NOW - 5 * 60000) },
  { id: "gm4", sender_id: THIRD.id, receiver_id: null, conversation_id: "g1", content: "", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: 22.3569, location_lng: 91.7832, parent_id: null, is_read: false, created_at: iso(NOW - 5 * 60000) },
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
        const row = { id: "m-new-" + (msgSeq++), created_at: new Date().toISOString(), is_read: false, image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, ...this._row };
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
// RPC stub: location share uses no RPC — record calls only.
async function rpcStub(fn, args) {
  rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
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
let GEO_MODE = "ok"; // "ok" | "denied" | "unavailable" — read by the geolocation stub in boot()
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
  window.navigator.geolocation = {
    getCurrentPosition: (ok, err) => {
      if (GEO_MODE === "denied") { if (err) err({ code: 1, message: "denied" }); return; }
      if (GEO_MODE === "unavailable") { if (err) err({ code: 2, message: "unavailable" }); return; }
      ok({ coords: { latitude: 23.8103, longitude: 90.4125, accuracy: 10 } });
    },
  };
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
  check("Location attach menu item in index.html",
    html.indexOf('id="chatLocBtn"') !== -1 && html.indexOf(">Location<") !== -1 &&
    html.indexOf('id="chatFile"') !== -1 && html.indexOf('id="chatVideoFile"') !== -1);
  check("app.js has location-share code",
    appSrc.indexOf("shareChatLocation") !== -1 && appSrc.indexOf("isLocationMsg") !== -1 &&
    appSrc.indexOf("locationCardHtml") !== -1 && appSrc.indexOf("locationMapsUrl") !== -1 &&
    appSrc.indexOf("getCurrentPosition") !== -1 && appSrc.indexOf(".watchPosition(") === -1 && appSrc.indexOf("geolocation.watchPosition") === -1 &&
    appSrc.indexOf("location_lat") !== -1 && appSrc.indexOf("location_lng") !== -1 &&
    appSrc.indexOf('sb.from("messages").insert(chatInsertRow({') !== -1);
  check("location card rendered in both message renderers",
    (appSrc.match(/locationCardHtml\(m\)/g) || []).length >= 2);
  check("i18n keys for location share (en+bn)",
    appSrc.indexOf('share_location: "Share location"') !== -1 &&
    appSrc.indexOf('location_shared: "Location shared"') !== -1 &&
    appSrc.indexOf('shared_location: "Shared location"') !== -1 &&
    appSrc.indexOf('open_in_maps: "Open in Maps"') !== -1 &&
    appSrc.indexOf('location_denied: "Location permission denied"') !== -1 &&
    appSrc.indexOf("location_failed: \"Couldn't get your location\"") !== -1 &&
    appSrc.indexOf("location_unsupported: \"Location isn't supported in this browser\"") !== -1 &&
    appSrc.indexOf('share_location: "অবস্থান শেয়ার করুন"') !== -1 &&
    appSrc.indexOf('location_shared: "অবস্থান শেয়ার করা হয়েছে"') !== -1 &&
    appSrc.indexOf('open_in_maps: "ম্যাপে খুলুন"') !== -1 &&
    appSrc.indexOf('location_denied: "অবস্থানের অনুমতি দেওয়া হয়নি"') !== -1);
  check("location card CSS present",
    css.indexOf(".msg-location") !== -1 && css.indexOf(".msg-location-link") !== -1 &&
    css.indexOf(".msg-location-coords") !== -1 && css.indexOf("button.attach-menu-item") !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v37 content",
    migSrc.indexOf("location_lat") !== -1 && migSrc.indexOf("location_lng") !== -1 &&
    migSrc.indexOf("messages_location_check") !== -1 &&
    migSrc.indexOf("between -90 and 90") !== -1 && migSrc.indexOf("between -180 and 180") !== -1 &&
    migSrc.indexOf("messages 4 (messages_select_party") !== -1 &&
    migSrc.indexOf("policyname") === -1 || migSrc.indexOf("pg_policies where tablename = 'messages'") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  async function openMessages(w) {
    const doc = w.document;
    w.location.hash = "#messages";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return doc;
  }
  async function openChatRow(doc, name) {
    const row = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf(name) !== -1);
    check('inbox: row for "' + name + '" present', !!row);
    if (!row) return false;
    row.click();
    await sleep(1200);
    return true;
  }
  const locCards = (doc) => [...doc.querySelectorAll("#chatMessages .msg-location")];
  const locInsert = () => insertedRows.find((r) => r.table === "messages" && r.row && r.row.location_lat != null);

  // ---------- boot A: Smoke, 1-1 with Sakib ----------
  GEO_MODE = "ok";
  setUser(SMOKE_PROFILE); resetFixtures();
  let w = await boot();
  let doc = w.document;
  check("boot A: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  doc = await openMessages(w);
  if (await openChatRow(doc, "Sakib Hasan")) {
    // seeded location message from Sakib renders as a map card
    check("boot A: seeded location message renders a map card", locCards(doc).length === 1, "cards=" + locCards(doc).length);
    const card = locCards(doc)[0];
    if (card) {
      check("boot A: card shows coords 23.81030, 90.41250", card.textContent.indexOf("23.81030") !== -1 && card.textContent.indexOf("90.41250") !== -1,
        JSON.stringify(card.textContent.slice(0, 120)));
      const link = card.querySelector(".msg-location-link");
      check("boot A: card has Open in Maps link", !!link && link.textContent === "Open in Maps");
      check("boot A: link href is Google Maps q=lat,lng",
        !!link && link.getAttribute("href") === "https://www.google.com/maps?q=23.8103%2C90.4125",
        link && link.getAttribute("href"));
      check("boot A: link opens in a new tab", !!link && link.getAttribute("target") === "_blank");
      check("boot A: card has no external map image", !card.querySelector("img") && !card.querySelector("iframe"));
    }
    // inbox preview shows the location preview (m3 is the newest 1-1 message)
    check("boot A: inbox preview shows Location for Sakib",
      [...doc.querySelectorAll("#convList .conv-row")].some((r) => r.textContent.indexOf("Sakib Hasan") !== -1 && r.textContent.indexOf("Location") !== -1),
      JSON.stringify([...doc.querySelectorAll("#convList .conv-row")].map((r) => r.textContent.slice(0, 80))));
    // reply to the location message -> reply bar shows the snippet
    const locBubble = doc.querySelector("#chatMessages .msg-location").closest(".msg-bubble");
    const locRow = locBubble.closest(".msg-row");
    const menuBtn = locRow.querySelector(".msg-menu-btn");
    check("boot A: location message has a message menu", !!menuBtn);
    if (menuBtn) {
      menuBtn.click();
      await sleep(400);
      const replyItem = [...locRow.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.trim() === "Reply");
      check("boot A: Reply item present on location message", !!replyItem);
      if (replyItem) {
        replyItem.click();
        await sleep(600);
        check("boot A: reply bar shows location snippet",
          doc.getElementById("chatReplySnippet").textContent.indexOf("📍 Location") !== -1,
          JSON.stringify(doc.getElementById("chatReplySnippet").textContent));
        doc.getElementById("chatReplyCancel").click();
        await sleep(300);
      }
    }
    // send my own location via the attach menu
    const before = insertedRows.length;
    doc.getElementById("chatAttachBtn").click();
    await sleep(400);
    check("boot A: attach menu opens and shows Location", !doc.getElementById("chatAttachMenu").classList.contains("hidden") &&
      !!doc.getElementById("chatLocBtn"));
    doc.getElementById("chatLocBtn").click();
    await sleep(1200);
    const ins = locInsert();
    check("boot A: location insert recorded (lat/lng, empty content)", !!ins && ins.row.location_lat === 23.8103 && ins.row.location_lng === 90.4125 && ins.row.content === "",
      JSON.stringify(ins && ins.row));
    check("boot A: insert targets the 1-1 peer", !!ins && ins.row.receiver_id === OTHER.id && !ins.row.conversation_id,
      JSON.stringify(ins && ins.row));
    check("boot A: toast says location shared", lastToast(doc).indexOf("Location shared") !== -1, JSON.stringify(lastToast(doc)));
    check("boot A: my location card renders in the thread", locCards(doc).length === 2, "cards=" + locCards(doc).length);
    check("boot A: only one location insert happened", insertedRows.length === before + 1, "inserts=" + (insertedRows.length - before));
    // geolocation denied -> error toast, no insert
    GEO_MODE = "denied";
    const deniedBefore = insertedRows.length;
    doc.getElementById("chatLocBtn").click();
    await sleep(900);
    check("boot A: denied -> permission toast, no insert",
      lastToast(doc).indexOf("Location permission denied") !== -1 && insertedRows.length === deniedBefore,
      JSON.stringify(lastToast(doc)));
    // geolocation unavailable -> error toast, no insert
    GEO_MODE = "unavailable";
    const unavBefore = insertedRows.length;
    doc.getElementById("chatLocBtn").click();
    await sleep(900);
    check("boot A: unavailable -> failed toast, no insert",
      lastToast(doc).indexOf("Couldn't get your location") !== -1 && insertedRows.length === unavBefore,
      JSON.stringify(lastToast(doc)));
    GEO_MODE = "ok";
  }

  // ---------- boot B: Smoke, group g1 ----------
  setUser(SMOKE_PROFILE); resetFixtures();
  w = await boot();
  doc = w.document;
  doc = await openMessages(w);
  if (await openChatRow(doc, "Dhaka Friends")) {
    check("boot B: seeded group location message renders a card", locCards(doc).length === 1, "cards=" + locCards(doc).length);
    const gcard = locCards(doc)[0];
    if (gcard) {
      check("boot B: group card shows Chittagong coords", gcard.textContent.indexOf("22.35690") !== -1 && gcard.textContent.indexOf("91.78320") !== -1,
        JSON.stringify(gcard.textContent.slice(0, 120)));
      const glink = gcard.querySelector(".msg-location-link");
      check("boot B: group card link is Google Maps q=lat,lng",
        !!glink && glink.getAttribute("href") === "https://www.google.com/maps?q=22.3569%2C91.7832",
        glink && glink.getAttribute("href"));
    }
    doc.getElementById("chatLocBtn").click();
    await sleep(1200);
    const gins = locInsert();
    check("boot B: group location insert recorded (conversation_id g1)", !!gins && gins.row.conversation_id === "g1" && !gins.row.receiver_id &&
      gins.row.location_lat === 23.8103 && gins.row.location_lng === 90.4125,
      JSON.stringify(gins && gins.row));
    check("boot B: group thread now has 2 location cards", locCards(doc).length === 2, "cards=" + locCards(doc).length);
  }

  // ---------- boot C: Sakib's view — my location message renders for him ----------
  setUser(OTHER); resetFixtures();
  FAKE_MESSAGES.push({ id: "m-mine-loc", sender_id: SMOKE_USER.id, receiver_id: OTHER.id, conversation_id: null, content: "", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: 23.8103, location_lng: 90.4125, parent_id: null, is_read: true, created_at: iso(NOW - 2 * 60000) });
  w = await boot();
  doc = w.document;
  doc = await openMessages(w);
  if (await openChatRow(doc, "Smoke Test")) {
    check("boot C: both location messages render as cards for Sakib", locCards(doc).length === 2, "cards=" + locCards(doc).length);
    const ccard = locCards(doc)[0];
    if (ccard) {
      check("boot C: card shows the coords + Maps link",
        ccard.textContent.indexOf("23.81030") !== -1 &&
        !!(ccard.querySelector(".msg-location-link") && ccard.querySelector(".msg-location-link").getAttribute("href") === "https://www.google.com/maps?q=23.8103%2C90.4125"));
    }
  }

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll location-share checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
