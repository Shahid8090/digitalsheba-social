#!/usr/bin/env node
/* DigitalSheba — Privacy toggles functional probe (batch-3 item 25, v8.32).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - READ RECEIPTS (new, migration v47): Settings Privacy toggle
 *    "Read receipts" (profiles.hide_read_receipts). ON (default): opening a
 *    1:1 chat writes messages.is_read=true and opening a group advances
 *    conversation_members.last_read_at, exactly as before. OFF: neither write
 *    happens — the sender never sees "Seen" — but my own unread badges still
 *    clear, because the read is remembered only on this device
 *    (localStorage ds_local_reads_<uid>), and the badge survives a reload
 *    via that stored watermark (row-fetch count path in refreshBadges).
 *  - "Seen" on MY sent messages is purely is_read-driven: a peer who reads
 *    with receipts OFF writes nothing, so my bubble shows no "· Seen";
 *    a peer who reads with receipts ON writes is_read=true, so it shows.
 *  - HIDE ONLINE STATUS (pre-existing, migration-v2 show_active): verified,
 *    not re-built — with show_active=false the boot writes no last_seen
 *    (touchPresence suppressed) and the Settings toggle is unchecked; with
 *    show_active=true the boot writes last_seen once (startPresence).
 *  - Toggling either switch writes the right profiles row and updates
 *    state.me (the toggle reflects the new value).
 * Also checks the static files (migration v47, toggle markup, i18n en+bn,
 * ?v=113, sw.js v113).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node privacy-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v47.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v47.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const SAKIB_USER = { id: "22222222-3333-4444-5555-666666666666", email: "sakib@test.local", user_metadata: { name: "Sakib Hasan", username: "sakib_test" } };
const NOW = Date.now();
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();
function baseProfile(u) {
  return {
    id: u.id, name: u.user_metadata.name, username: u.user_metadata.username,
    email: u.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "",
    verified: false, show_active: true, last_seen: iso(NOW - 60000),
    hide_read_receipts: false, is_private: false, ask_enabled: true,
    created_at: iso(NOW - 30 * 24 * H),
  };
}

let FAKE_PROFILES, FAKE_MESSAGES, FAKE_MEMBERS, FAKE_CONVS;
const UPDATES = []; // every sb update: { table, patch, eqs }
let CURRENT_USER = ME_USER;

function resetFixtures(meFields, m2Read) {
  const me = baseProfile(ME_USER);
  Object.assign(me, meFields || {});
  const sakib = baseProfile(SAKIB_USER);
  const rahim = baseProfile({ id: "33333333-4444-5555-6666-777777777777", email: "rahim@test.local", user_metadata: { name: "Rahim Uddin", username: "rahim_test" } });
  FAKE_PROFILES = [me, sakib, rahim];
  FAKE_CONVS = [
    { id: "g1", created_by: ME_USER.id, name: "Dhaka Friends", created_at: iso(NOW - 5 * H) },
  ];
  FAKE_MEMBERS = [
    { id: "cm1", conversation_id: "g1", user_id: ME_USER.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
    { id: "cm2", conversation_id: "g1", user_id: SAKIB_USER.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
    { id: "cm3", conversation_id: "g1", user_id: rahim.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  ];
  FAKE_MESSAGES = [
    // 1:1 with Sakib — m1 unread (to me), m2 mine (Seen depends on is_read)
    { id: "m1", sender_id: SAKIB_USER.id, receiver_id: ME_USER.id, conversation_id: null, content: "Hi Shahid!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 3 * H) },
    { id: "m2", sender_id: ME_USER.id, receiver_id: SAKIB_USER.id, conversation_id: null, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: !!m2Read, created_at: iso(NOW - 2 * H) },
    // group g1 — gm1 + gm3 unread for me (after my last_read_at 2h ago), gm2 mine
    { id: "gm1", sender_id: SAKIB_USER.id, receiver_id: null, conversation_id: "g1", content: "Hello everyone", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 1 * H) },
    { id: "gm2", sender_id: ME_USER.id, receiver_id: null, conversation_id: "g1", content: "Hi!", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 30 * 60000) },
    { id: "gm3", sender_id: "33333333-4444-5555-6666-777777777777", receiver_id: null, conversation_id: "g1", content: "Hey all", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(NOW - 10 * 60000) },
  ];
  UPDATES.length = 0;
}
const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: ME_USER.id, receiver_id: SAKIB_USER.id, status: "accepted", created_at: iso(NOW - 10 * H) },
  { id: "fr2", sender_id: "33333333-4444-5555-6666-777777777777", receiver_id: ME_USER.id, status: "accepted", created_at: iso(NOW - 9 * H) },
];
function tableRows(table) {
  if (table === "profiles") return FAKE_PROFILES;
  if (table === "messages") return FAKE_MESSAGES;
  if (table === "conversation_members") return FAKE_MEMBERS;
  if (table === "conversations") return FAKE_CONVS;
  if (table === "friend_requests") return FAKE_FRIEND_REQS;
  return [];
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._head = false; }
  select(cols, opts) { if (opts && opts.head) this._head = true; return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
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
  upsert(row, opts) { this._op = "upsert"; this._row = row; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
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
    const rows = tableRows(this.table);
    if (this._op === "update") {
      const patch = this._row || {};
      const eqs = {};
      this._filters.forEach(([c, v]) => { eqs[c] = v; });
      UPDATES.push({ table: this.table, patch: { ...patch }, eqs });
      const matched = applyFilters(rows);
      matched.forEach((r) => Object.assign(r, patch));
      res({ data: this._single ? (matched[0] ? { ...matched[0] } : null) : matched.map((r) => ({ ...r })), error: null });
      return undefined;
    }
    if (this._op === "insert") {
      const row = { id: "new-" + Date.now() + Math.random(), created_at: new Date().toISOString(), ...this._row };
      rows.push(row);
      res({ data: this._single ? { ...row } : [{ ...row }], error: null });
      return undefined;
    }
    if (this._op === "delete") {
      const matched = applyFilters(rows);
      matched.forEach((r) => { const i = rows.indexOf(r); if (i !== -1) rows.splice(i, 1); });
      res({ data: [], error: null });
      return undefined;
    }
    if (this._op === "upsert") {
      res({ data: this._row || null, error: null });
      return undefined;
    }
    const filtered = applyFilters(rows);
    if (this._order) {
      filtered.sort((a, b) => {
        const av = a[this._order.col], bv = b[this._order.col];
        if (av === bv) return 0;
        return this._order.asc ? (av < bv ? -1 : 1) : (av > bv ? -1 : 1);
      });
    }
    if (this._head) { res({ data: [], count: filtered.length, error: null }); return undefined; }
    if (this._single) { res({ data: filtered[0] ? { ...filtered[0] } : null, error: null }); return undefined; }
    res({ data: filtered.map((r) => ({ ...r })), count: filtered.length, error: null });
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
    getSession: async () => ({ data: { session: { user: CURRENT_USER, access_token: "fake" } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { user: CURRENT_USER, session: { user: CURRENT_USER } }, error: null }),
    signUp: async () => ({ data: { user: CURRENT_USER }, error: null }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
    getUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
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

async function bootAs(user, seedLocal) {
  CURRENT_USER = user;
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
  if (seedLocal) {
    Object.keys(seedLocal).forEach((k) => window.localStorage.setItem(k, seedLocal[k]));
  }

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

function msgUpdates(table) { return UPDATES.filter((u) => u.table === table); }
function navTo(w, hash) {
  w.location.hash = hash;
  w.dispatchEvent(new w.Event("hashchange"));
}
function convRow(doc, name) {
  return [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf(name) !== -1);
}
function convBadge(row) {
  if (!row) return null;
  const b = row.querySelector(".conv-badge");
  return b ? b.textContent : null;
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("cache-buster in index.html", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION + SHELL match", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("app.js has privacy-toggle code", appSrc.indexOf("hide_read_receipts") !== -1 && appSrc.indexOf("markLocalRead1to1") !== -1 &&
    appSrc.indexOf("markLocalReadGroup") !== -1 && appSrc.indexOf("effectiveGroupRead") !== -1 &&
    appSrc.indexOf("loadLocalReads") !== -1 && appSrc.indexOf("ds_local_reads_") !== -1 &&
    appSrc.indexOf("readReceiptsToggle") !== -1);
  check("i18n keys for read receipts (en+bn)", appSrc.indexOf('read_receipts: "Read receipts"') !== -1 &&
    appSrc.indexOf('read_receipts: "রিড রিসিট"') !== -1 &&
    appSrc.indexOf('read_receipts_on: "Read receipts turned on"') !== -1 &&
    appSrc.indexOf('read_receipts_off: "Read receipts turned off') !== -1);
  check("Settings markup: readReceiptsToggle row after showActiveToggle",
    html.indexOf('id="readReceiptsToggle"') !== -1 && html.indexOf('id="showActiveToggle"') !== -1 &&
    html.indexOf('id="readReceiptsToggle"') > html.indexOf('id="showActiveToggle"') &&
    html.indexOf('data-i18n="read_receipts"') !== -1);
  check("migration-v47.sql: hide_read_receipts column + no RLS change needed",
    migration.indexOf("hide_read_receipts") !== -1 &&
    migration.indexOf("boolean not null default false") !== -1 &&
    migration.indexOf("profiles_update_own") !== -1 &&
    migration.indexOf("show_active") !== -1);

  // ================= BOOT A: me, receipts ON, show_active ON =================
  resetFixtures({}, false);
  let w = await bootAs(ME_USER, null);
  let doc = w.document;
  check("A boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  check("A boot: touchPresence wrote last_seen (show_active ON)",
    msgUpdates("profiles").some((u) => u.patch.last_seen), JSON.stringify(msgUpdates("profiles")));
  check("A boot: msgBadge visible (unread exists)", !doc.getElementById("msgBadge").classList.contains("hidden"));

  navTo(w, "#messages");
  await sleep(1200);
  let sakibRow = convRow(doc, "Sakib Hasan");
  let groupRow = convRow(doc, "Dhaka Friends");
  check("A inbox: Sakib row present", !!sakibRow);
  check("A inbox: Sakib unread badge 1", convBadge(sakibRow) === "1", "badge=" + convBadge(sakibRow));
  check("A inbox: group row present", !!groupRow);
  check("A inbox: group unread badge 2", convBadge(groupRow) === "2", "badge=" + convBadge(groupRow));

  // open 1:1 with Sakib — receipts ON writes is_read
  const msgUpdBefore = msgUpdates("messages").length;
  sakibRow.click();
  await sleep(1200);
  check("A 1:1: route is #messages/<sakib-id>", (w.location.hash || "") === "#messages/" + SAKIB_USER.id, w.location.hash);
  check("A 1:1: opening the chat wrote is_read=true",
    msgUpdates("messages").length === msgUpdBefore + 1 &&
    msgUpdates("messages")[msgUpdates("messages").length - 1].patch.is_read === true &&
    msgUpdates("messages")[msgUpdates("messages").length - 1].eqs.receiver_id === ME_USER.id &&
    msgUpdates("messages")[msgUpdates("messages").length - 1].eqs.sender_id === SAKIB_USER.id,
    JSON.stringify(msgUpdates("messages")));
  const myTimes = [...doc.querySelectorAll(".msg-row.mine .msg-time")];
  check("A 1:1: my sent bubble shows NO Seen (m2 is_read=false)", myTimes.length === 1 && myTimes[0].textContent.indexOf("Seen") === -1,
    myTimes.map((t) => t.textContent).join("|"));
  check("A 1:1: no local-read watermark written while receipts ON",
    !w.localStorage.getItem("ds_local_reads_" + ME_USER.id));

  // back to inbox — Sakib badge cleared
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  check("A inbox: Sakib badge gone after read", convBadge(sakibRow) === null, "badge=" + convBadge(sakibRow));

  // open group — receipts ON advances last_read_at
  groupRow = convRow(doc, "Dhaka Friends");
  const memUpdBefore = msgUpdates("conversation_members").length;
  groupRow.click();
  await sleep(1200);
  check("A group: route is #messages/group/g1", (w.location.hash || "") === "#messages/group/g1", w.location.hash);
  check("A group: opening the group wrote last_read_at",
    msgUpdates("conversation_members").length === memUpdBefore + 1 &&
    !!msgUpdates("conversation_members")[msgUpdates("conversation_members").length - 1].patch.last_read_at &&
    msgUpdates("conversation_members")[msgUpdates("conversation_members").length - 1].eqs.conversation_id === "g1" &&
    msgUpdates("conversation_members")[msgUpdates("conversation_members").length - 1].eqs.user_id === ME_USER.id,
    JSON.stringify(msgUpdates("conversation_members")));
  check("A group: msgBadge hidden after both reads", doc.getElementById("msgBadge").classList.contains("hidden"));

  // Settings: toggles reflect ON state; turn receipts OFF
  navTo(w, "#settings");
  await sleep(1000);
  const rrToggle = doc.getElementById("readReceiptsToggle");
  const saToggle = doc.getElementById("showActiveToggle");
  check("A settings: read-receipts toggle checked (ON)", !!rrToggle && rrToggle.checked === true);
  check("A settings: show-active toggle checked (ON)", !!saToggle && saToggle.checked === true);
  const profUpdBefore = msgUpdates("profiles").length;
  rrToggle.checked = false;
  rrToggle.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(900);
  check("A settings: turning receipts OFF wrote hide_read_receipts=true",
    msgUpdates("profiles").length === profUpdBefore + 1 &&
    msgUpdates("profiles")[msgUpdates("profiles").length - 1].patch.hide_read_receipts === true,
    JSON.stringify(msgUpdates("profiles")));
  check("A settings: toggle stays unchecked after save", rrToggle.checked === false);

  // receipts now OFF in this boot: a fresh unread message must NOT be written
  FAKE_MESSAGES.push({ id: "m3", sender_id: SAKIB_USER.id, receiver_id: ME_USER.id, conversation_id: null, content: "Are you there?", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: new Date().toISOString() });
  const msgUpdBefore2 = msgUpdates("messages").length;
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  check("A inbox: Sakib badge 1 again (fresh m3)", convBadge(sakibRow) === "1", "badge=" + convBadge(sakibRow));
  sakibRow.click();
  await sleep(1200);
  check("A receipts-OFF: opening the chat wrote NO messages update",
    msgUpdates("messages").length === msgUpdBefore2, "updates=" + msgUpdates("messages").length);
  const storedA = w.localStorage.getItem("ds_local_reads_" + ME_USER.id);
  let parsedA = null;
  try { parsedA = JSON.parse(storedA || "{}"); } catch (e) { parsedA = null; }
  check("A receipts-OFF: local watermark stored for Sakib",
    !!parsedA && !!parsedA.p && !!parsedA.p[SAKIB_USER.id], storedA);
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  check("A receipts-OFF: Sakib badge gone via local read (no server write)", convBadge(sakibRow) === null, "badge=" + convBadge(sakibRow));

  // group, receipts OFF: fresh group message, no members update, local watermark
  FAKE_MESSAGES.push({ id: "gm4", sender_id: "33333333-4444-5555-6666-777777777777", receiver_id: null, conversation_id: "g1", content: "New here", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: new Date().toISOString() });
  const memUpdBefore2 = msgUpdates("conversation_members").length;
  navTo(w, "#feed"); // তালিকা আবার আঁকাতে রুট বদলে ফেরত আসি (একই হ্যাশে রি-রেন্ডার হয় না)
  await sleep(600);
  navTo(w, "#messages");
  await sleep(1200);
  groupRow = convRow(doc, "Dhaka Friends");
  check("A inbox: group badge 1 again (fresh gm4)", convBadge(groupRow) === "1", "badge=" + convBadge(groupRow));
  groupRow.click();
  await sleep(1200);
  check("A receipts-OFF: opening the group wrote NO members update",
    msgUpdates("conversation_members").length === memUpdBefore2, "updates=" + msgUpdates("conversation_members").length);
  let parsedA2 = null;
  try { parsedA2 = JSON.parse(w.localStorage.getItem("ds_local_reads_" + ME_USER.id) || "{}"); } catch (e) { parsedA2 = null; }
  check("A receipts-OFF: local watermark stored for g1",
    !!parsedA2 && !!parsedA2.g && !!parsedA2.g.g1, JSON.stringify(parsedA2));
  navTo(w, "#messages");
  await sleep(1200);
  groupRow = convRow(doc, "Dhaka Friends");
  check("A receipts-OFF: group badge gone via local read", convBadge(groupRow) === null, "badge=" + convBadge(groupRow));
  check("A receipts-OFF: msgBadge hidden after both local reads", doc.getElementById("msgBadge").classList.contains("hidden"));

  // show_active toggle OFF writes show_active=false + last_seen=null
  navTo(w, "#settings");
  await sleep(1000);
  const saToggle2 = doc.getElementById("showActiveToggle");
  const profUpdBefore2 = msgUpdates("profiles").length;
  saToggle2.checked = false;
  saToggle2.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(900);
  const lastProf = msgUpdates("profiles")[msgUpdates("profiles").length - 1];
  check("A settings: turning active OFF wrote show_active=false + last_seen=null",
    msgUpdates("profiles").length === profUpdBefore2 + 1 &&
    lastProf.patch.show_active === false && lastProf.patch.last_seen === null,
    JSON.stringify(lastProf));

  // ================= BOOT B: me, receipts OFF + show_active OFF from the start =================
  resetFixtures({ hide_read_receipts: true, show_active: false, last_seen: null }, false);
  w = await bootAs(ME_USER, null);
  doc = w.document;
  check("B boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  check("B boot: NO last_seen write at boot (show_active OFF)",
    !msgUpdates("profiles").some((u) => u.patch.last_seen !== undefined && u.patch.last_seen !== null),
    JSON.stringify(msgUpdates("profiles")));
  navTo(w, "#settings");
  await sleep(1000);
  check("B settings: read-receipts toggle unchecked (OFF)", !!doc.getElementById("readReceiptsToggle") && doc.getElementById("readReceiptsToggle").checked === false);
  check("B settings: show-active toggle unchecked (OFF)", !!doc.getElementById("showActiveToggle") && doc.getElementById("showActiveToggle").checked === false);
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  groupRow = convRow(doc, "Dhaka Friends");
  check("B inbox: Sakib badge 1 (DB still says unread)", convBadge(sakibRow) === "1", "badge=" + convBadge(sakibRow));
  check("B inbox: group badge 2", convBadge(groupRow) === "2", "badge=" + convBadge(groupRow));
  const msgB = msgUpdates("messages").length;
  const memB = msgUpdates("conversation_members").length;
  sakibRow.click();
  await sleep(1200);
  check("B receipts-OFF: opening 1:1 wrote NO messages update", msgUpdates("messages").length === msgB);
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  check("B receipts-OFF: Sakib badge gone via local read", convBadge(sakibRow) === null, "badge=" + convBadge(sakibRow));
  groupRow = convRow(doc, "Dhaka Friends");
  groupRow.click();
  await sleep(1200);
  check("B receipts-OFF: opening group wrote NO members update", msgUpdates("conversation_members").length === memB);
  navTo(w, "#messages");
  await sleep(1200);
  groupRow = convRow(doc, "Dhaka Friends");
  check("B receipts-OFF: group badge gone via local read", convBadge(groupRow) === null, "badge=" + convBadge(groupRow));
  check("B receipts-OFF: msgBadge hidden after both local reads", doc.getElementById("msgBadge").classList.contains("hidden"));

  // ================= BOOT B2: reload persistence — seeded localStorage =================
  resetFixtures({ hide_read_receipts: true, show_active: false, last_seen: null }, false);
  const m1 = FAKE_MESSAGES.find((m) => m.id === "m1");
  const gm3 = FAKE_MESSAGES.find((m) => m.id === "gm3");
  const seed = {};
  seed["ds_local_reads_" + ME_USER.id] = JSON.stringify({ p: { [SAKIB_USER.id]: m1.created_at }, g: { g1: gm3.created_at } });
  w = await bootAs(ME_USER, seed);
  doc = w.document;
  check("B2 reload: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  check("B2 reload: msgBadge hidden at boot (local watermarks clear both)", doc.getElementById("msgBadge").classList.contains("hidden"));
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  groupRow = convRow(doc, "Dhaka Friends");
  check("B2 reload: Sakib badge gone without opening the chat", convBadge(sakibRow) === null, "badge=" + convBadge(sakibRow));
  check("B2 reload: group badge gone without opening the group", convBadge(groupRow) === null, "badge=" + convBadge(groupRow));

  // ================= BOOT C: Sakib as me, receipts OFF → my m2 gets no Seen =================
  resetFixtures({}, false);
  // swap "me" to Sakib: his profile carries hide_read_receipts=true
  const sakibMe = FAKE_PROFILES.find((p) => p.id === SAKIB_USER.id);
  sakibMe.hide_read_receipts = true;
  w = await bootAs(SAKIB_USER, null);
  doc = w.document;
  check("C boot: appView visible as Sakib", !doc.getElementById("appView").classList.contains("hidden"));
  navTo(w, "#messages");
  await sleep(1200);
  const smokeRow = convRow(doc, "Smoke Test");
  check("C inbox: Smoke row present", !!smokeRow);
  check("C inbox: Smoke unread badge 1 (my m2)", convBadge(smokeRow) === "1", "badge=" + convBadge(smokeRow));
  const msgC = msgUpdates("messages").length;
  smokeRow.click();
  await sleep(1200);
  check("C receipts-OFF (Sakib): opening Smoke's chat wrote NO messages update (no Seen for me)",
    msgUpdates("messages").length === msgC, "updates=" + msgUpdates("messages").length);
  // turn receipts ON in Settings, reopen — now the write happens
  navTo(w, "#settings");
  await sleep(1000);
  const rrC = doc.getElementById("readReceiptsToggle");
  check("C settings: receipts toggle unchecked (OFF)", !!rrC && rrC.checked === false);
  rrC.checked = true;
  rrC.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(900);
  check("C settings: turning receipts ON wrote hide_read_receipts=false",
    msgUpdates("profiles").some((u) => u.patch.hide_read_receipts === false),
    JSON.stringify(msgUpdates("profiles")));
  navTo(w, "#messages");
  await sleep(1200);
  const smokeRow2 = convRow(doc, "Smoke Test");
  smokeRow2.click();
  await sleep(1200);
  check("C receipts-ON (Sakib): opening the chat wrote is_read=true for m2",
    msgUpdates("messages").some((u) => u.patch.is_read === true && u.eqs.receiver_id === SAKIB_USER.id && u.eqs.sender_id === ME_USER.id),
    JSON.stringify(msgUpdates("messages")));

  // ================= BOOT D: me, m2 already read → my bubble shows Seen =================
  resetFixtures({}, true);
  w = await bootAs(ME_USER, null);
  doc = w.document;
  navTo(w, "#messages");
  await sleep(1200);
  sakibRow = convRow(doc, "Sakib Hasan");
  sakibRow.click();
  await sleep(1200);
  const myTimesD = [...doc.querySelectorAll(".msg-row.mine .msg-time")];
  check("D Seen display: my sent bubble shows '· Seen' when is_read=true",
    myTimesD.length === 1 && myTimesD[0].textContent.indexOf("Seen") !== -1,
    myTimesD.map((t) => t.textContent).join("|"));

  console.log("--- unique errors (" + errors.length + ") ---");
  const seen = new Set();
  for (const e of errors) {
    const key = String(e).split("\n")[0].slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(" * " + key);
  }
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
