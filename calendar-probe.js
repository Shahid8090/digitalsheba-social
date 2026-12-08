#!/usr/bin/env node
/* DigitalSheba — Calendar view probe (batch-3 item 23, v8.30).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - #calendar shows the current month grid (weekday headers, today
 *    highlighted, today auto-selected with its day detail)
 *  - event dots + birthday dots on the right days; tapping a day lists
 *    that day's events (with "Your RSVP: …" badge) and friends' birthdays
 *    ("Turns N"), each linking to the event / profile
 *  - a non-friend's birthday never appears; an empty day shows the
 *    "Nothing on this day" state; next-month / last-month events do not
 *    leak into the current month
 *  - prev/next month navigation refetches and shows the right month;
 *    the Today button jumps back to the current month
 *  - Feb 29 birthdays roll to 1 March in a non-leap year (same rule as
 *    nextBirthday): no dot in February, dot on 1 March
 * Fixture days are computed from the real "today" so the probe works in
 * any month. Also checks the static files (markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node calendar-probe.js [dir]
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
const migration = ""; // কোনো মাইগ্রেশন নেই — events/event_rsvps/profiles.dob আগেই আছে (v16)

const errors = [];
const jsErrors = []; // শুধু jsdom/window এরর — স্ট্যাটিক চেকের ব্যর্থতা এখানে নয়
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => { const m = "jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e)); errors.push(m); jsErrors.push(m); });
virtualConsole.on("error", (...a) => { const m = "console.error: " + a.map(String).join(" "); errors.push(m); jsErrors.push(m); });

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const NUSRAT = { id: "44444444-5555-6666-7777-888888888888", name: "Nusrat Jahan", username: "nusrat_test", email: "nusrat@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const TANIA = { id: "55555555-6666-7777-8888-999999999999", name: "Tania Akter", username: "tania_test", email: "tania@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
let ALL_PROFILES = [ME, SAKIB, RAHIM, NUSRAT, TANIA];
const FAKE_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
const NOW = Date.now();
const H = 3600 * 1000;
const D = 24 * H;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function fmtDate(d) { return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear(); }
function post(id, user, content, tagged, hoursAgo, extra) {
  const p = { id: id, user_id: user.id, content: content, image_url: null, video_url: null, audio_url: null, audio_duration: null, created_at: new Date(NOW - hoursAgo * H).toISOString(), visibility: "public", shared_post_id: null, is_edited: false, is_pinned: false, status: "published", scheduled_at: null, tagged: tagged || [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, poll_options: [], poll_votes: [], likes: [], comments: [], profiles: { id: user.id, name: user.name, username: user.username, avatar_url: user.avatar_url, verified: false, is_private: user.is_private } };
  return Object.assign(p, extra || {});
}
let FAKE_POSTS = [];
let FAKE_POST_IMAGES = [];
function fr(id, sender, receiver, daysAgoCreated, daysAgoAccepted) {
  return { id: id, sender_id: sender.id, receiver_id: receiver.id, status: "accepted", created_at: new Date(NOW - daysAgoCreated * D).toISOString(), accepted_at: new Date(NOW - daysAgoAccepted * D).toISOString() };
}
let FAKE_FRIEND_REQS = [];
let FAKE_FOLLOWS = [];
let FAKE_GROUP_MEMBERS = [];
let FAKE_GROUPS = [];
let FAKE_RSVPS = [];
let FAKE_EVENTS = [];
const INSERTS = [];
const UPDATES = [];
const DELETES = [];
const CHANNELS = [];
const QUERIES = []; // কোন টেবিলে কী কুয়েরি গেল — not-friends গার্ড যাচাইয়ের জন্য

// ফিক্সচারের দিনগুলো আসল "আজ" থেকে গণনা করি — যেকোনো মাসে প্রোব চলবে।
const TODAY = new Date();
const CY = TODAY.getFullYear(), CM = TODAY.getMonth(), CD = TODAY.getDate();
const LAST_DAY = new Date(CY, CM + 1, 0).getDate();
const _usedDays = new Set([CD]);
function _freeDay(prefs) {
  for (const p of prefs) {
    let d = p;
    if (d < 1) d = 1;
    if (d > LAST_DAY) d = LAST_DAY;
    if (!_usedDays.has(d)) { _usedDays.add(d); return d; }
  }
  for (let d = 1; d <= LAST_DAY; d++) if (!_usedDays.has(d)) { _usedDays.add(d); return d; }
  return null;
}
const D_EV_SOON = _freeDay([CD + 2, CD + 3, CD - 2, CD - 3]);       // আরেক দিনের ইভেন্ট
const D_BDAY_SAKIB = _freeDay([CD + 3, CD + 4, CD - 3, CD - 4]);    // বন্ধু সাকিবের জন্মদিন
const D_BDAY_NUSRAT = _freeDay([CD + 5, CD + 6, CD - 5, CD - 6]);   // বন্ধু নয় নুসরাতের জন্মদিন
const D_EMPTY = _freeDay([CD + 7, CD - 7, 1, LAST_DAY]);             // খালি দিন
const D_PAST = CD > 1 ? CD - 1 : 1;                                  // গতকালের ইভেন্টের দিন
const SAKIB_AGE = CY - 2001, RAHIM_AGE = CY - 1999, TANIA_AGE = CY - 2000;
function pad2(n) { return String(n).padStart(2, "0"); }
function dobStr(year, month0, day) { return year + "-" + pad2(month0 + 1) + "-" + pad2(day); }
function evAt(day, hour, extra) {
  const d = new Date(CY, CM, day, hour, 0, 0);
  return Object.assign({ id: "", title: "", description: "", location: "Dhaka", starts_at: d.toISOString(), ends_at: null, cover_url: null, created_by: ME.id, created_at: new Date(NOW - 5 * D).toISOString() }, extra || {});
}

function resetState() {
  ALL_PROFILES = [ME, SAKIB, RAHIM, NUSRAT, TANIA].map((p) => ({ ...p }));
  // জন্মদিন (dob) — সাকিব/রহিম/তানিয়া বন্ধু, নুসরাত বন্ধু নয়
  ALL_PROFILES.find((p) => p.id === SAKIB.id).dob = dobStr(2001, CM, D_BDAY_SAKIB);
  ALL_PROFILES.find((p) => p.id === RAHIM.id).dob = dobStr(1999, CM, CD);
  ALL_PROFILES.find((p) => p.id === NUSRAT.id).dob = dobStr(2002, CM, D_BDAY_NUSRAT);
  ALL_PROFILES.find((p) => p.id === TANIA.id).dob = "2000-02-29";
  ALL_PROFILES.find((p) => p.id === ME.id).dob = "2000-06-15";
  FAKE_FRIEND_REQS = [
    fr("fr-1", ME, SAKIB, 40, 30),
    fr("fr-2", RAHIM, ME, 12, 10),
    fr("fr-3", ME, TANIA, 25, 20),
  ];
  FAKE_FOLLOWS = [];
  [[ME, SAKIB], [ME, RAHIM], [ME, TANIA]].forEach(function (pair) {
    FAKE_FOLLOWS.push({ follower_id: pair[0].id, following_id: pair[1].id });
    FAKE_FOLLOWS.push({ follower_id: pair[1].id, following_id: pair[0].id });
  });
  FAKE_POSTS = [];
  FAKE_POST_IMAGES = [];
  FAKE_GROUPS = [];
  FAKE_GROUP_MEMBERS = [];
  const nextMonth = new Date(CY, CM + 1, 1, 18, 0, 0);
  const lastMonth = new Date(CY, CM, 0, 18, 0, 0); // আগের মাসের শেষ দিন
  FAKE_EVENTS = [
    evAt(CD, 18, { id: "e-today", title: "Today Event", created_by: ME.id }),
    evAt(D_EV_SOON, 18, { id: "e-soon", title: "Soon Event", created_by: SAKIB.id }),
    evAt(D_PAST, 9, { id: "e-past", title: "Past Event", created_by: ME.id }),
    { id: "e-next-month", title: "Next Month Event", description: "", location: "Dhaka", starts_at: nextMonth.toISOString(), ends_at: null, cover_url: null, created_by: ME.id, created_at: new Date(NOW - 5 * D).toISOString() },
    { id: "e-last-month", title: "Last Month Event", description: "", location: "Dhaka", starts_at: lastMonth.toISOString(), ends_at: null, cover_url: null, created_by: ME.id, created_at: new Date(NOW - 6 * D).toISOString() },
  ];
  FAKE_RSVPS = [
    { event_id: "e-today", user_id: ME.id, status: "going" },
    { event_id: "e-today", user_id: SAKIB.id, status: "going" },
    { event_id: "e-soon", user_id: ME.id, status: "interested" },
    { event_id: "e-past", user_id: RAHIM.id, status: "going" },
  ];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; QUERIES.length = 0;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._ranges = []; this._order = null; this._deleted = false; this._insertedRow = null; this._updateRow = null; this._or = null; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte(col, val) { this._gt = { col, val, op: "gte" }; this._ranges.push({ col, op: "gte", val }); return this; }
  lte(col, val) { this._ranges.push({ col, op: "lte", val }); return this; }
  gt(col, val) { this._gt = { col, val, op: "gt" }; this._ranges.push({ col, op: "gt", val }); return this; }
  lt(col, val) { this._ranges.push({ col, op: "lt", val }); return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or(str) { this._or = str; return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    const r = Object.assign({}, row || {});
    INSERTS.push({ table: this.table, row: r });
    this._insertedRow = r;
    return this;
  }
  update(row) {
    // UPDATE-টি then()-এ প্রয়োগ করি — .eq() চেইনের পরে আসে বলে
    // update() ডাকার সময় _eqs এখনো খালি থাকে (নইলে সব সারিতে বসত)
    this._updateRow = Object.assign({}, row || {});
    return this;
  }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) { INSERTS.push({ table: this.table, row: row || null, upsert: true, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    QUERIES.push({ table: this.table, eqs: Object.assign({}, this._eqs), or: this._or, single: this._single });
    if (this._updateRow) {
      UPDATES.push({ table: this.table, row: this._updateRow, eqs: Object.assign({}, this._eqs) });
      this._updateRow = null;
    }
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
    }
    if (this._single && this._insertedRow) { res({ data: this._insertedRow, error: null }); return undefined; }
    let data = [];
    const applyEqs = (rows) => rows.filter((r) => Object.keys(this._eqs).every((k) => r[k] === this._eqs[k]));
    const applyIn = (rows) => this._in ? rows.filter((r) => this._in.vals.indexOf(r[this._in.col]) !== -1) : rows;
    const applyOrder = (rows) => {
      if (!this._order) return rows;
      const c = this._order.col;
      return rows.slice().sort((a, b) => this._order.asc ? (a[c] < b[c] ? -1 : 1) : (a[c] > b[c] ? -1 : 1));
    };
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...ME };
      } else if (this.table === "friend_requests") {
        // .or() থেকে জোড়া বের করি: and(sender.eq.A,receiver.eq.B),and(...)
        const ids = (this._or || "").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
        data = null;
        if (ids.length >= 2) {
          const a = ids[0], b = ids[1];
          data = FAKE_FRIEND_REQS.find((r) =>
            (r.sender_id === a && r.receiver_id === b) || (r.sender_id === b && r.receiver_id === a)) || null;
          if (data && this._eqs.status && data.status !== this._eqs.status) data = null;
        }
      } else if (this.table === "groups") {
        if (this._eqs.id) data = FAKE_GROUPS.find((g) => g.id === this._eqs.id) || null;
        else data = null;
      } else if (this.table === "events") {
        if (this._eqs.id) data = FAKE_EVENTS.find((e) => e.id === this._eqs.id) || null;
        else data = null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      data = FAKE_POSTS.map((p) => ({ ...p }));
      data = applyEqs(data);
      data = applyIn(data);
      if (this._gt) data = data.filter((p) => this._gt.op === "gt" ? p.created_at > this._gt.val : p.created_at >= this._gt.val);
      data = applyOrder(data);
    } else if (this.table === "post_images") {
      data = FAKE_POST_IMAGES.map((x) => ({ ...x }));
      data = applyIn(data);
      data = applyOrder(data);
    } else if (this.table === "friend_requests") {
      // তালিকা: .or() থেকে পক্ষের id বের করে সেই পক্ষের সারিগুলোই দিই
      const ids = (this._or || "").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
      data = FAKE_FRIEND_REQS.filter((r) => ids.length === 0 || ids.indexOf(r.sender_id) !== -1 || ids.indexOf(r.receiver_id) !== -1);
      data = applyEqs(data);
    } else if (this.table === "follows") {
      data = applyEqs(FAKE_FOLLOWS.map((x) => ({ ...x })));
    } else if (this.table === "group_members") {
      data = applyEqs(FAKE_GROUP_MEMBERS.map((x) => ({ ...x })));
      data = applyIn(data);
    } else if (this.table === "groups") {
      data = applyIn(FAKE_GROUPS.map((x) => ({ ...x })));
    } else if (this.table === "event_rsvps") {
      data = applyEqs(FAKE_RSVPS.map((x) => ({ ...x })));
      data = applyIn(data);
    } else if (this.table === "events") {
      data = applyIn(FAKE_EVENTS.map((x) => ({ ...x })));
      // ক্যালেন্ডারের মাস-সীমা: .gte()/.lt() (ISO স্ট্রিং তুলনা)
      (this._ranges || []).forEach(function (rg) {
        data = data.filter(function (r) {
          if (rg.op === "gte") return r[rg.col] >= rg.val;
          if (rg.op === "gt") return r[rg.col] > rg.val;
          if (rg.op === "lte") return r[rg.col] <= rg.val;
          if (rg.op === "lt") return r[rg.col] < rg.val;
          return true;
        });
      });
      data = applyOrder(data);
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
function makeStubClient() {
  return {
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
    channel: (name) => channelStub(name),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  if (!cond) errors.push(name + (extra ? " — " + extra : ""));
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
};

async function boot() {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => { const m = "window.onerror: " + (e.message || e.error); errors.push(m); jsErrors.push(m); });
  window.supabase = { createClient: () => makeStubClient() };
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
function navTo(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event("hashchange"));
}
async function gotoProfile(window, id) {
  navTo(window, "#feed");
  await sleep(300);
  navTo(window, "#profile/" + id);
  await sleep(1400);
}
async function gotoCalendar(window) {
  navTo(window, "#feed");
  await sleep(300);
  navTo(window, "#calendar");
  await sleep(1600);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  check("?v=111 cache-buster in index.html", html.indexOf("styles.css?v=111") !== -1 && html.indexOf("app.js?v=111") !== -1);
  check("sw.js CACHE_VERSION v111 + SHELL ?v=111", swSrc.indexOf('CACHE_VERSION = "v111"') !== -1 && swSrc.indexOf("styles.css?v=111") !== -1 && swSrc.indexOf("app.js?v=111") !== -1);
  check("calendar page markup",
    html.indexOf('id="page-calendar"') !== -1 && html.indexOf('id="calTodayBtn"') !== -1 &&
    html.indexOf('id="calPrevBtn"') !== -1 && html.indexOf('id="calNextBtn"') !== -1 &&
    html.indexOf('id="calMonthTitle"') !== -1 && html.indexOf('id="calWeekHead"') !== -1 &&
    html.indexOf('id="calGrid"') !== -1 && html.indexOf('id="calLoading"') !== -1 &&
    html.indexOf('id="calDayDetail"') !== -1 && html.indexOf('id="calDayTitle"') !== -1 &&
    html.indexOf('id="calDayEvents"') !== -1 && html.indexOf('id="calDayBirthdays"') !== -1 &&
    html.indexOf('id="calDayEmpty"') !== -1 && html.indexOf('data-i18n="calendar"') !== -1);
  check("calendar nav: sidebar + menu entries",
    (html.match(/data-nav="calendar"/g) || []).length >= 2);
  check("app.js has calendar code",
    appSrc.indexOf("loadCalendar") !== -1 && appSrc.indexOf("paintCalendar") !== -1 &&
    appSrc.indexOf("paintCalDay") !== -1 && appSrc.indexOf("calBirthdayInYear") !== -1 &&
    appSrc.indexOf("calShiftMonth") !== -1 && appSrc.indexOf('"calendar"') !== -1 &&
    appSrc.indexOf("cal_my_rsvp") !== -1 &&
    appSrc.indexOf("calDayDetail") !== -1);
  check("i18n calendar keys (en+bn)",
    appSrc.indexOf('calendar: "Calendar"') !== -1 && appSrc.indexOf('calendar: "ক্যালেন্ডার"') !== -1 &&
    appSrc.indexOf('cal_nothing: "Nothing on this day"') !== -1 &&
    appSrc.indexOf('cal_my_rsvp: "Your RSVP: {status}"') !== -1 &&
    appSrc.indexOf('wd_sun: "Sun"') !== -1 && appSrc.indexOf('wd_sun: "রবি"') !== -1 &&
    appSrc.indexOf('wd_sat: "Sat"') !== -1 && appSrc.indexOf('wd_sat: "শনি"') !== -1);
  check("CSS: calendar grid/cells/dots/badge",
    css.indexOf(".cal-card") !== -1 && css.indexOf(".cal-grid") !== -1 &&
    css.indexOf(".cal-week-head") !== -1 && css.indexOf(".cal-cell") !== -1 &&
    css.indexOf(".cal-today") !== -1 && css.indexOf(".cal-selected") !== -1 &&
    css.indexOf(".cal-dot-event") !== -1 && css.indexOf(".cal-dot-bday") !== -1 &&
    css.indexOf(".cal-rsvp-badge") !== -1 && css.indexOf(".cal-month-title") !== -1);
  check("no new migration: migration-v46.sql does not exist",
    !fs.existsSync(path.join(DIR, "migration-v46.sql")));

  // ---------- boot A: current month ----------
  resetState();
  const w = await boot();
  const doc = w.document;
  check("boot A: no window errors", jsErrors.length === 0, jsErrors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  await gotoCalendar(w);
  const monthTitle = MONTHS[CM] + " " + CY;
  check("month title is the current month",
    doc.getElementById("calMonthTitle").textContent === monthTitle,
    doc.getElementById("calMonthTitle").textContent + " want " + monthTitle);
  const wdText = [...doc.querySelectorAll("#calWeekHead .cal-wd")].map((e) => e.textContent).join(",");
  check("7 weekday headers, Sun first", wdText === "Sun,Mon,Tue,Wed,Thu,Fri,Sat", wdText);
  check("grid has exactly the month's days",
    doc.querySelectorAll("#calGrid [data-cal-day]").length === LAST_DAY,
    "cells=" + doc.querySelectorAll("#calGrid [data-cal-day]").length + " want " + LAST_DAY);
  const todayCell = doc.querySelector('[data-cal-day="' + CD + '"]');
  check("today cell highlighted + selected",
    todayCell.classList.contains("cal-today") && todayCell.classList.contains("cal-selected"));
  check("today cell: event dot + birthday dot",
    todayCell.querySelector(".cal-dot-event") !== null &&
    todayCell.querySelector(".cal-dot-bday") !== null);
  const todayTitle = fmtDate(new Date(CY, CM, CD));
  check("day detail auto-selected: today + date in title",
    doc.getElementById("calDayTitle").textContent.indexOf(todayTitle) !== -1 &&
    doc.getElementById("calDayTitle").textContent.indexOf("Today") !== -1,
    doc.getElementById("calDayTitle").textContent);
  const evText = doc.getElementById("calDayEvents").textContent;
  check("today: Today Event listed with my RSVP badge + counts",
    evText.indexOf("Today Event") !== -1 && evText.indexOf("Your RSVP: Going") !== -1 &&
    evText.indexOf("2 going") !== -1, evText.slice(0, 300));
  const bdText = doc.getElementById("calDayBirthdays").textContent;
  check("today: Rahim birthday (Turns " + RAHIM_AGE + "), no Nusrat",
    bdText.indexOf("Rahim Uddin") !== -1 && bdText.indexOf("Turns " + RAHIM_AGE) !== -1 &&
    bdText.indexOf("Nusrat") === -1, bdText.slice(0, 200));
  check("today: birthdays title shows count (1)",
    doc.getElementById("calDayBirthdaysTitle").textContent.indexOf("(1)") !== -1,
    doc.getElementById("calDayBirthdaysTitle").textContent);
  // event row click -> event page
  const evRow = doc.querySelector("#calDayEvents .event-row");
  evRow.click();
  await sleep(1200);
  check("event row click opens the event page",
    !doc.getElementById("page-event").classList.contains("hidden") &&
    w.location.hash.indexOf("#event/e-today") !== -1 &&
    doc.getElementById("evTitle").textContent.indexOf("Today Event") !== -1,
    w.location.hash);
  await gotoCalendar(w);

  // ---------- boot A2: tap the Soon Event day ----------
  const soonCell = doc.querySelector('[data-cal-day="' + D_EV_SOON + '"]');
  check("soon day cell: event dot, no birthday dot",
    soonCell.querySelector(".cal-dot-event") !== null &&
    soonCell.querySelector(".cal-dot-bday") === null);
  soonCell.click();
  await sleep(700);
  // গ্রিড আবার আঁকা হয় — পুরনো সেল রেফারেন্স বাসি হয়ে যায়, নতুন করে খুঁজি
  const soonCell2 = doc.querySelector('[data-cal-day="' + D_EV_SOON + '"]');
  const todayCell2 = doc.querySelector('[data-cal-day="' + CD + '"]');
  check("tap soon day: detail switches to that day",
    doc.getElementById("calDayTitle").textContent.indexOf(fmtDate(new Date(CY, CM, D_EV_SOON))) !== -1 &&
    soonCell2.classList.contains("cal-selected") && !todayCell2.classList.contains("cal-selected"),
    doc.getElementById("calDayTitle").textContent);
  const soonEvText = doc.getElementById("calDayEvents").textContent;
  check("soon day: Soon Event + my Interested badge, not Today Event",
    soonEvText.indexOf("Soon Event") !== -1 && soonEvText.indexOf("Your RSVP: Interested") !== -1 &&
    soonEvText.indexOf("Today Event") === -1, soonEvText.slice(0, 300));
  check("soon day: no birthdays section, empty state hidden",
    doc.getElementById("calDayBirthdaysTitle").classList.contains("hidden") &&
    doc.getElementById("calDayEmpty").classList.contains("hidden"));

  // ---------- boot A3: Sakib's birthday day ----------
  const sakibCell = doc.querySelector('[data-cal-day="' + D_BDAY_SAKIB + '"]');
  check("Sakib birthday cell: birthday dot, no event dot",
    sakibCell.querySelector(".cal-dot-bday") !== null &&
    sakibCell.querySelector(".cal-dot-event") === null);
  sakibCell.click();
  await sleep(700);
  const sakibBdText = doc.getElementById("calDayBirthdays").textContent;
  check("Sakib birthday day: Sakib listed, Turns " + SAKIB_AGE,
    sakibBdText.indexOf("Sakib Hasan") !== -1 && sakibBdText.indexOf("Turns " + SAKIB_AGE) !== -1,
    sakibBdText.slice(0, 200));
  check("Sakib birthday day: no events section",
    doc.getElementById("calDayEventsTitle").classList.contains("hidden") &&
    doc.getElementById("calDayEvents").textContent.trim() === "");
  // birthday row click -> Sakib's profile
  const bdRow = doc.querySelector("#calDayBirthdays .person-info");
  bdRow.click();
  await sleep(1400);
  check("birthday row click opens Sakib's profile",
    !doc.getElementById("page-profile").classList.contains("hidden") &&
    w.location.hash.indexOf("#profile/" + SAKIB.id) !== -1,
    w.location.hash);
  await gotoCalendar(w);

  // ---------- boot A4: Nusrat's (non-friend) birthday day + empty day ----------
  const nusratCell = doc.querySelector('[data-cal-day="' + D_BDAY_NUSRAT + '"]');
  check("Nusrat birthday cell: NO birthday dot (not a friend)",
    nusratCell.querySelector(".cal-dot-bday") === null);
  nusratCell.click();
  await sleep(700);
  check("Nusrat's day: birthdays list has no Nusrat",
    doc.getElementById("calDayBirthdays").textContent.indexOf("Nusrat") === -1);
  const emptyCell = doc.querySelector('[data-cal-day="' + D_EMPTY + '"]');
  emptyCell.click();
  await sleep(700);
  check("empty day: 'Nothing on this day' shown, both sections hidden",
    !doc.getElementById("calDayEmpty").classList.contains("hidden") &&
    doc.getElementById("calDayEmpty").textContent.indexOf("Nothing on this day") !== -1 &&
    doc.getElementById("calDayEventsTitle").classList.contains("hidden") &&
    doc.getElementById("calDayBirthdaysTitle").classList.contains("hidden"));
  // past-event day (D_PAST === today হলে আজকের তালিকায় Today Event-ও
  // থাকে — তখন শুধু Past Event আছে কি না দেখি, ব্যাজের দাবি করি না)
  const pastCell = doc.querySelector('[data-cal-day="' + D_PAST + '"]');
  pastCell.click();
  await sleep(700);
  const pastEvText = doc.getElementById("calDayEvents").textContent;
  check("past day: Past Event listed" + (D_PAST === CD ? "" : ", no RSVP badge for me"),
    pastEvText.indexOf("Past Event") !== -1 &&
    (D_PAST === CD || pastEvText.indexOf("Your RSVP:") === -1),
    pastEvText.slice(0, 200));

  // ---------- boot B: month navigation ----------
  doc.getElementById("calNextBtn").click();
  await sleep(1400);
  const nextM = (CM + 1) % 12, nextY = CM === 11 ? CY + 1 : CY;
  check("next month: title + Next Month Event on day 1, no current-month events",
    doc.getElementById("calMonthTitle").textContent === MONTHS[nextM] + " " + nextY &&
    doc.getElementById("calDayDetail").classList.contains("hidden"),
    doc.getElementById("calMonthTitle").textContent);
  const nmCell = doc.querySelector('[data-cal-day="1"]');
  nmCell.click();
  await sleep(700);
  check("next month day 1: Next Month Event listed",
    doc.getElementById("calDayEvents").textContent.indexOf("Next Month Event") !== -1,
    doc.getElementById("calDayEvents").textContent.slice(0, 200));
  doc.getElementById("calPrevBtn").click();
  await sleep(1400);
  doc.getElementById("calPrevBtn").click();
  await sleep(1400);
  const prevM = (CM + 11) % 12, prevY = CM === 0 ? CY - 1 : CY;
  check("prev month (×2 back): title is last month",
    doc.getElementById("calMonthTitle").textContent === MONTHS[prevM] + " " + prevY,
    doc.getElementById("calMonthTitle").textContent);
  const lmDay = new Date(CY, CM, 0).getDate();
  const lmCell = doc.querySelector('[data-cal-day="' + lmDay + '"]');
  lmCell.click();
  await sleep(700);
  check("last month's last day: Last Month Event listed",
    doc.getElementById("calDayEvents").textContent.indexOf("Last Month Event") !== -1,
    doc.getElementById("calDayEvents").textContent.slice(0, 200));
  // Today button jumps back to the current month + today selected
  doc.getElementById("calTodayBtn").click();
  await sleep(1400);
  check("Today button: back to current month, today selected",
    doc.getElementById("calMonthTitle").textContent === monthTitle &&
    doc.querySelector('[data-cal-day="' + CD + '"]').classList.contains("cal-selected") &&
    doc.getElementById("calDayTitle").textContent.indexOf(todayTitle) !== -1,
    doc.getElementById("calMonthTitle").textContent);

  // ---------- boot C: Feb 29 rollover ----------
  // চলতি বছরের ফেব্রুয়ারিতে যাই: অধিবর্ষে তানিয়ার জন্মদিন 29 ফেব্রুয়ারিতেই,
  // অধিবর্ষ না হলে ফেব্রুয়ারিতে নেই — 1 মার্চে গড়ায়।
  const isLeap = (CY % 4 === 0 && CY % 100 !== 0) || CY % 400 === 0;
  const clicksToFeb = CM >= 1 ? CM - 1 : 1;
  const febDir = CM >= 1 ? "calPrevBtn" : "calNextBtn";
  for (let i = 0; i < clicksToFeb; i++) { doc.getElementById(febDir).click(); await sleep(900); }
  check("February title reached",
    doc.getElementById("calMonthTitle").textContent === "February " + CY,
    doc.getElementById("calMonthTitle").textContent);
  const febDays = doc.querySelectorAll("#calGrid [data-cal-day]").length;
  check("February has " + (isLeap ? 29 : 28) + " days in " + CY,
    febDays === (isLeap ? 29 : 28), "days=" + febDays);
  if (isLeap) {
    const feb29Cell = doc.querySelector('[data-cal-day="29"]');
    check("leap year: birthday dot on 29 February",
      feb29Cell.querySelector(".cal-dot-bday") !== null);
    feb29Cell.click();
    await sleep(700);
    const febBdText = doc.getElementById("calDayBirthdays").textContent;
    check("leap year: Tania listed on 29 February, Turns " + TANIA_AGE,
      febBdText.indexOf("Tania Akter") !== -1 && febBdText.indexOf("Turns " + TANIA_AGE) !== -1,
      febBdText.slice(0, 200));
  } else {
    const febBdayDots = doc.querySelectorAll("#calGrid .cal-dot-bday").length;
    check("non-leap February: no birthday dot for the Feb 29 birthday",
      febBdayDots === 0, "bday dots=" + febBdayDots);
    doc.getElementById("calNextBtn").click();
    await sleep(1400);
    check("March title reached",
      doc.getElementById("calMonthTitle").textContent === "March " + CY,
      doc.getElementById("calMonthTitle").textContent);
    const mar1Cell = doc.querySelector('[data-cal-day="1"]');
    check("1 March: birthday dot for the rolled-over Feb 29 birthday",
      mar1Cell.querySelector(".cal-dot-bday") !== null);
    mar1Cell.click();
    await sleep(700);
    const marBdText = doc.getElementById("calDayBirthdays").textContent;
    check("1 March: Tania listed, Turns " + TANIA_AGE,
      marBdText.indexOf("Tania Akter") !== -1 && marBdText.indexOf("Turns " + TANIA_AGE) !== -1,
      marBdText.slice(0, 200));
  }

  // ---------- report ----------
  console.log("=== CALENDAR PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
