#!/usr/bin/env node
/* DigitalSheba — Event reminder notifications probe (batch-3 item 15, v8.22).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - boot A (all prefs on): my Going RSVP for tomorrow's event + my
 *    Interested RSVP for another tomorrow event each get ONE
 *    create_event_reminder rpc call (true) and one notification row;
 *    my Not going RSVP for a tomorrow event gets no rpc (client filters
 *    by status); my Going RSVP for today's event and for the day-after
 *    event get no rpc (outside the tomorrow window); an event RSVP'd
 *    only by Sakib gets no rpc (not my RSVP)
 *  - boot A2 (same day, same fixtures): the daily check runs again but
 *    both rpcs return false (dedupe) and no new rows appear
 *  - boot B (event_reminder pref OFF): no event rpc at all, no rows;
 *    Settings shows the event_reminder toggle OFF and 16 toggles total
 *  - boot C (rendering): seeded event_reminder rows render with the right
 *    text ("has an event tomorrow: <title>"); clicking one opens the
 *    event page (#event/<id>)
 * The stub rpc emulates the migration-v39 SECURITY DEFINER function
 * (RSVP going/interested + starts tomorrow + pref + once-per-event-per-day
 * dedupe; actor = event creator, detail = event title).
 * Also checks the static files (migration, app.js, i18n en+bn, send-push
 * text + deep-link, ?v=103, sw.js v103).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node eventreminder-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v39.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase/functions/send-push/index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME_ID = "11111111-2222-3333-4444-555555555555";
const SAKIB_ID = "22222222-3333-4444-5555-666666666666";
const RAHIM_ID = "33333333-4444-5555-6666-777777777777";
let FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
// B9: app+server Asia/Dhaka তারিখে হিসাব করে — probe-ও তাই
const _dp = {};
new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" })
  .formatToParts(new Date()).forEach((x) => { _dp[x.type] = +x.value; });
const NOW = new Date(_dp.year, _dp.month - 1, _dp.day, 12);
const pad2 = (n) => String(n).padStart(2, "0");
const atLocal = (y, m, d, h) => new Date(Date.UTC(y, m, d, (h || 9) - 6)).toISOString();
const TOM = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 1);
const DAYAFTER = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 2);
let FAKE_PROFILE = { id: ME_ID, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: "1990-01-15", created_at: new Date().toISOString() };
const SAKIB = { id: SAKIB_ID, name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: "1998-05-10", created_at: new Date().toISOString() };
const RAHIM = { id: RAHIM_ID, name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, dob: "1997-03-20", created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM];
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

// Events: two tomorrow (going + interested — must remind), one tomorrow
// not_going (must not), one today going (must not), one day-after going
// (must not), one tomorrow RSVP'd only by Sakib (must not — not my RSVP).
const FAKE_EVENTS = [
  { id: "e-tom-going", created_by: SAKIB_ID, title: "Dhaka Adda Night", description: "", location: "Dhaka", starts_at: atLocal(TOM.getFullYear(), TOM.getMonth(), TOM.getDate(), 18), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
  { id: "e-tom-interested", created_by: RAHIM_ID, title: "Book Fair Visit", description: "", location: "Dhaka", starts_at: atLocal(TOM.getFullYear(), TOM.getMonth(), TOM.getDate(), 10), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
  { id: "e-tom-notgoing", created_by: SAKIB_ID, title: "Early Morning Run", description: "", location: "Dhaka", starts_at: atLocal(TOM.getFullYear(), TOM.getMonth(), TOM.getDate(), 6), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
  { id: "e-today-going", created_by: SAKIB_ID, title: "Today Lunch", description: "", location: "Dhaka", starts_at: atLocal(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), 13), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
  { id: "e-dayafter-going", created_by: RAHIM_ID, title: "Weekend Trip", description: "", location: "Cox's Bazar", starts_at: atLocal(DAYAFTER.getFullYear(), DAYAFTER.getMonth(), DAYAFTER.getDate(), 8), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
  { id: "e-tom-sakib", created_by: SAKIB_ID, title: "Sakib's Party", description: "", location: "Dhaka", starts_at: atLocal(TOM.getFullYear(), TOM.getMonth(), TOM.getDate(), 20), ends_at: null, cover_url: null, created_at: new Date().toISOString() },
];
const FAKE_RSVPS = [
  { id: "r1", event_id: "e-tom-going", user_id: ME_ID, status: "going", created_at: new Date().toISOString() },
  { id: "r2", event_id: "e-tom-interested", user_id: ME_ID, status: "interested", created_at: new Date().toISOString() },
  { id: "r3", event_id: "e-tom-notgoing", user_id: ME_ID, status: "not_going", created_at: new Date().toISOString() },
  { id: "r4", event_id: "e-today-going", user_id: ME_ID, status: "going", created_at: new Date().toISOString() },
  { id: "r5", event_id: "e-dayafter-going", user_id: ME_ID, status: "going", created_at: new Date().toISOString() },
  { id: "r6", event_id: "e-tom-sakib", user_id: SAKIB_ID, status: "going", created_at: new Date().toISOString() },
];
let FAKE_NOTIFICATIONS = [];
let FAKE_PREFS = []; // { user_id, type, enabled }
let RPC_CALLS = [];
let notifSeq = 1;
const todayKey = (d) => { const x = new Date(d); return x.getFullYear() + "-" + pad2(x.getMonth() + 1) + "-" + pad2(x.getDate()); };
function prefOn(type) {
  const row = FAKE_PREFS.find((p) => p.user_id === ME_ID && p.type === type);
  return !row || row.enabled !== false;
}
// Emulates public.create_event_reminder (migration-v39) — same rules:
// pref on, my RSVP going/interested, event starts tomorrow (local date),
// once per event per local day; actor = event creator, detail = title.
function emulateEventReminder(params) {
  const { p_event_id } = params || {};
  let ok = false;
  const ev = FAKE_EVENTS.find((e) => e.id === p_event_id);
  if (ev && prefOn("event_reminder")) {
    const dup = FAKE_NOTIFICATIONS.some((n) => n.user_id === ME_ID && n.type === "event_reminder" &&
      n.event_id === p_event_id && todayKey(n.created_at) === todayKey(Date.now()));
    const rsvp = FAKE_RSVPS.find((r) => r.event_id === p_event_id && r.user_id === ME_ID);
    const s = new Date(ev.starts_at);
    const isTomorrow = s.getFullYear() === TOM.getFullYear() && s.getMonth() === TOM.getMonth() && s.getDate() === TOM.getDate();
    ok = !dup && !!rsvp && (rsvp.status === "going" || rsvp.status === "interested") && isTomorrow;
  }
  if (ok) {
    FAKE_NOTIFICATIONS.push({
      id: "n" + (notifSeq++), user_id: ME_ID, actor_id: ev.created_by, type: "event_reminder",
      post_id: null, event_id: p_event_id, detail: ev.title, is_read: false,
      created_at: new Date().toISOString(),
    });
  }
  return ok;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._gte = []; this._lt = []; this._lte = []; this._sel = null; this._order = null; }
  select(s) { this._sel = s; return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; }
  range() { return this; }
  gte(c, v) { this._gte.push([c, v]); return this; }
  lte(c, v) { this._lte.push([c, v]); return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt(c, v) { this._lt.push([c, v]); return this; }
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
      for (const [c, v] of this._gte) if (!(r[c] >= v)) return false;
      for (const [c, v] of this._lt) if (!(r[c] < v)) return false;
      for (const [c, v] of this._lte) if (!(r[c] <= v)) return false;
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
      if (this.table === "notifications") {
        const row = { id: "n" + (notifSeq++), created_at: new Date().toISOString(), is_read: false, ...this._row };
        FAKE_NOTIFICATIONS.push(row);
      }
    }
    if (this._op === "update") {
      if (this.table === "notifications") {
        applyFilters(FAKE_NOTIFICATIONS).forEach((x) => Object.assign(x, this._row));
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "events") {
        data = FAKE_EVENTS.find((e) => e.id === eqVal("id")) || null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "friend_requests") {
      data = applyFilters([]).map((r) => ({ ...r }));
    } else if (this.table === "follows") {
      data = applyFilters([]).map((r) => ({ ...r }));
    } else if (this.table === "posts") {
      data = [];
    } else if (this.table === "events") {
      data = applyFilters(FAKE_EVENTS).map((e) => ({ ...e }));
    } else if (this.table === "event_rsvps") {
      data = applyFilters(FAKE_RSVPS).map((r) => ({ ...r }));
    } else if (this.table === "notifications") {
      data = applyFilters(FAKE_NOTIFICATIONS).map((n) => ({ ...n, profiles: profOf(n.actor_id) || { name: "Someone" } }));
      if (this._order && this._order.col === "created_at") {
        data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      }
    } else if (this.table === "notification_preferences") {
      data = applyFilters(FAKE_PREFS).map((r) => ({ ...r }));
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
  rpc: async (fn, params) => {
    if (fn === "notif_type_enabled") return { data: prefOn(params.p_type), error: null };
    if (fn === "create_event_reminder") {
      const ok = emulateEventReminder(params || {});
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: ok });
      return { data: ok, error: null };
    }
    if (fn === "create_daily_notification") return { data: false, error: null };
    return { data: null, error: null };
  },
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
  window.RTCPeerConnection = class { constructor() { this.state = "inactive"; } createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }
  window.confirm = () => true;

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}
function navToHash(w, hash) {
  w.location.hash = hash;
  w.dispatchEvent(new w.Event("hashchange"));
}
const reminderCalls = () => RPC_CALLS.filter((c) => c.fn === "create_event_reminder");

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("?v= cache-buster in index.html", !!V && html.indexOf("styles.css?v=" + V) !== -1);
  check("sw.js CACHE_VERSION matches", swSrc.indexOf('CACHE_VERSION = "v' + V + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + V) !== -1 && swSrc.indexOf("app.js?v=" + V) !== -1);
  check("app.js has event-reminder code",
    appSrc.indexOf("create_event_reminder") !== -1 &&
    appSrc.indexOf('"event_reminder"') !== -1 &&
    appSrc.indexOf('has an event tomorrow: "') !== -1 &&
    appSrc.indexOf('n.event_id) navTo("event", n.event_id)') !== -1 &&
    appSrc.indexOf('.in("status", ["going", "interested"])') !== -1 &&
    appSrc.indexOf('sb.from("event_rsvps").select("event_id")') !== -1 &&
    appSrc.indexOf('sb.from("events").select("id")') !== -1 &&
    appSrc.indexOf('notifTypeOn("event_reminder")') !== -1);
  check("i18n keys for event_reminder pref (en+bn)",
    appSrc.indexOf('notif_pref_event_reminder: "Event reminders"') !== -1 &&
    appSrc.indexOf('notif_pref_event_reminder: "ইভেন্টের মনে করিয়ে দেওয়া"') !== -1);
  check("send-push has event_reminder text + event deep-link",
    pushSrc.indexOf('has an event tomorrow: "') !== -1 &&
    pushSrc.indexOf('n.type === "event_reminder" && n.event_id') !== -1 &&
    pushSrc.indexOf('event_id: (n.event_id as string | null)') !== -1);
  check("migration-v39 content",
    migSrc.indexOf("create_event_reminder") !== -1 &&
    migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("prosecdef true") !== -1 && // verification-query comment
    migSrc.indexOf("'event_reminder'") !== -1 &&
    migSrc.indexOf("event_id uuid references public.events") !== -1 &&
    migSrc.indexOf("Asia/Dhaka") !== -1 &&
    migSrc.indexOf("notif_type_enabled(v_me, 'event_reminder')") !== -1 &&
    migSrc.indexOf("event_rsvps") !== -1 &&
    migSrc.indexOf("v_today + 1") !== -1 &&
    migSrc.indexOf("grant execute on function public.create_event_reminder") !== -1 &&
    migSrc.indexOf("authenticated") !== -1);

  // ---------- boot A: all prefs on ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = [];
  let w = await boot();
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  let calls = reminderCalls();
  check("boot A: reminder rpc for tomorrow going event (true)",
    calls.some((c) => c.params.p_event_id === "e-tom-going" && c.data === true),
    JSON.stringify(calls));
  check("boot A: reminder rpc for tomorrow interested event (true)",
    calls.some((c) => c.params.p_event_id === "e-tom-interested" && c.data === true),
    JSON.stringify(calls));
  check("boot A: exactly 2 reminder rpcs",
    calls.length === 2, JSON.stringify(calls));
  check("boot A: no rpc for not_going / today / day-after / Sakib-only events",
    !calls.some((c) => ["e-tom-notgoing", "e-today-going", "e-dayafter-going", "e-tom-sakib"].indexOf(c.params.p_event_id) !== -1),
    JSON.stringify(calls));
  check("boot A: 2 notification rows created", FAKE_NOTIFICATIONS.length === 2, "got " + FAKE_NOTIFICATIONS.length);
  const rowGoing = FAKE_NOTIFICATIONS.find((n) => n.event_id === "e-tom-going");
  check("boot A: going row carries creator actor + title detail + event_id",
    !!rowGoing && rowGoing.actor_id === SAKIB_ID && rowGoing.detail === "Dhaka Adda Night" && rowGoing.type === "event_reminder",
    JSON.stringify(rowGoing));

  // ---------- boot A2: same day again — dedupe, nothing new ----------
  RPC_CALLS = [];
  w = await boot();
  check("boot A2: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  calls = reminderCalls();
  check("boot A2: daily check re-ran (2 calls) but all returned false (dedupe)",
    calls.length === 2 && calls.every((c) => c.data === false), JSON.stringify(calls));
  check("boot A2: still 2 notification rows", FAKE_NOTIFICATIONS.length === 2, "got " + FAKE_NOTIFICATIONS.length);

  // ---------- boot B: event_reminder pref OFF ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = [{ user_id: ME_ID, type: "event_reminder", enabled: false }]; RPC_CALLS = [];
  w = await boot();
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  calls = reminderCalls();
  check("boot B: no event reminder rpc at all (pref off)",
    calls.length === 0, JSON.stringify(calls));
  check("boot B: no notification rows", FAKE_NOTIFICATIONS.length === 0, "got " + FAKE_NOTIFICATIONS.length);
  navToHash(w, "#settings");
  await sleep(600);
  const prefsList = w.document.getElementById("notifPrefsList");
  const evCb = prefsList && prefsList.querySelector('input[data-ntype="event_reminder"]');
  check("boot B: settings event_reminder toggle OFF", !!evCb && evCb.checked === false);
  const allToggles = prefsList ? [...prefsList.querySelectorAll('input[data-ntype]')] : [];
  check("boot B: 18 notif pref toggles", allToggles.length === 18, "got " + allToggles.length);

  // ---------- boot C: rendering + navigation ----------
  FAKE_NOTIFICATIONS = [
    { id: "n-seed-g", user_id: ME_ID, actor_id: SAKIB_ID, type: "event_reminder", post_id: null, event_id: "e-tom-going", detail: "Dhaka Adda Night", is_read: false, created_at: new Date().toISOString() },
    { id: "n-seed-i", user_id: ME_ID, actor_id: RAHIM_ID, type: "event_reminder", post_id: null, event_id: "e-tom-interested", detail: "Book Fair Visit", is_read: false, created_at: new Date().toISOString() },
  ];
  FAKE_PREFS = []; RPC_CALLS = [];
  w = await boot();
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot C: seeded rows not duplicated by the daily check", FAKE_NOTIFICATIONS.length === 2, "got " + FAKE_NOTIFICATIONS.length);
  navToHash(w, "#notifications");
  await sleep(700);
  const rows = [...w.document.querySelectorAll("#notifList .notif-row")];
  check("boot C: 2 notification rows rendered", rows.length === 2, "got " + rows.length);
  const goingRow = rows.find((r) => r.textContent.indexOf("has an event tomorrow: Dhaka Adda Night") !== -1);
  const intRow = rows.find((r) => r.textContent.indexOf("has an event tomorrow: Book Fair Visit") !== -1);
  check("boot C: going row shows Sakib + title", !!goingRow && goingRow.textContent.indexOf("Sakib Hasan") !== -1);
  check("boot C: interested row shows Rahim + title", !!intRow && intRow.textContent.indexOf("Rahim Uddin") !== -1);
  if (goingRow) { goingRow.click(); await sleep(600); }
  check("boot C: reminder click opens the event page",
    w.location.hash.indexOf("#event/e-tom-going") !== -1, "hash=" + w.location.hash);

  if (errors.length) {
    console.log("\nFAIL: " + errors.length + " error(s)");
    process.exit(1);
  }
  console.log("\nPASS: event-reminder probe — all checks passed");
  process.exit(0); // app timers would otherwise keep the probe alive (B13)
}

main().catch((e) => { console.error("probe crashed: " + (e && e.stack ? e.stack : e)); process.exit(1); });
