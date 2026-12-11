#!/usr/bin/env node
/* DigitalSheba — Birthday + Memories notifications probe (batch-3 item 7, v8.14).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - boot A (all prefs on): friend Sakib (birthday today) gets ONE birthday
 *    rpc call; friend Rahim (birthday tomorrow) gets none; Nusrat (birthday
 *    today but NOT a friend) gets none; memory rpcs fire for my personal
 *    post from exactly 1 year ago today (earliest of the day wins) and for
 *    the one from exactly 6 months ago today — but NOT for yesterday's post
 *    or for a group post from 1 year ago today; 3 notification rows exist
 *  - boot A2 (same day, same fixtures): the daily check runs again but the
 *    rpc returns false for all three (dedupe) and no new rows appear
 *  - boot B (birthday pref OFF): no birthday rpc at all, memories still
 *    fire; Settings shows the birthday toggle OFF and memory toggle ON
 *  - boot C (rendering): seeded birthday + memory rows render with the
 *    right text; clicking the birthday row opens the friend's profile,
 *    clicking the memory row opens the old post
 * The stub rpc emulates the migration-v32 SECURITY DEFINER function
 * (friendship + dob-today + post-date + pref + once-per-day dedupe).
 * Also checks the static files (migration, app.js, i18n en+bn, send-push
 * text, ?v=95, sw.js v95).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node birthday-memory-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v32.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase/functions/send-push/index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME_ID = "11111111-2222-3333-4444-555555555555";
const SAKIB_ID = "22222222-3333-4444-5555-666666666666";
const RAHIM_ID = "33333333-4444-5555-6666-777777777777";
const NUSRAT_ID = "44444444-5555-6666-7777-888888888888";
let FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const NOW = new Date();
const pad2 = (n) => String(n).padStart(2, "0");
const todayStr = (y) => y + "-" + pad2(NOW.getMonth() + 1) + "-" + pad2(NOW.getDate());
const tomorrow = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 1);
const tomorrowStr = (y) => y + "-" + pad2(tomorrow.getMonth() + 1) + "-" + pad2(tomorrow.getDate());
const atLocal = (y, m, d, h) => new Date(y, m, d, h || 9).toISOString();
let FAKE_PROFILE = { id: ME_ID, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: "1990-01-15", created_at: new Date().toISOString() };
const SAKIB = { id: SAKIB_ID, name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: todayStr(1998), created_at: new Date().toISOString() };
const RAHIM = { id: RAHIM_ID, name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, dob: tomorrowStr(1997), created_at: new Date().toISOString() };
const NUSRAT = { id: NUSRAT_ID, name: "Nusrat Jahan", username: "nusrat_test", email: "nusrat@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: todayStr(2000), created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM, NUSRAT];
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

// Friends: Sakib + Rahim via accepted friend_requests. Nusrat: no request,
// no follows — not a friend even though her birthday is today.
const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: ME_ID, receiver_id: SAKIB_ID, status: "accepted", created_at: new Date(Date.now() - 86400000).toISOString() },
  { id: "fr2", sender_id: RAHIM_ID, receiver_id: ME_ID, status: "accepted", created_at: new Date(Date.now() - 86400000).toISOString() },
];
const FAKE_FOLLOWS = [
  { follower_id: ME_ID, following_id: SAKIB_ID },
  { follower_id: SAKIB_ID, following_id: ME_ID },
];
// My posts: p1y (1y ago today 09:00) + p1y-late (same day 18:00, must NOT be
// picked — earliest wins), p6m (6m ago today), p1y-old (1y ago yesterday),
// p1y-group (1y ago today but a group post — not a memory).
const Y1 = new Date(NOW.getFullYear() - 1, NOW.getMonth(), NOW.getDate());
const M6 = new Date(NOW.getFullYear(), NOW.getMonth() - 6, NOW.getDate());
const Y1Y = new Date(NOW.getFullYear() - 1, NOW.getMonth(), NOW.getDate() - 1);
let FAKE_POSTS = [
  { id: "p1y", user_id: ME_ID, content: "One year ago", image_url: null, video_url: null, created_at: atLocal(Y1.getFullYear(), Y1.getMonth(), Y1.getDate(), 9), visibility: "public", status: "published", group_id: null, page_id: null },
  { id: "p1y-late", user_id: ME_ID, content: "One year ago later", image_url: null, video_url: null, created_at: atLocal(Y1.getFullYear(), Y1.getMonth(), Y1.getDate(), 18), visibility: "public", status: "published", group_id: null, page_id: null },
  { id: "p6m", user_id: ME_ID, content: "Six months ago", image_url: null, video_url: null, created_at: atLocal(M6.getFullYear(), M6.getMonth(), M6.getDate(), 9), visibility: "public", status: "published", group_id: null, page_id: null },
  { id: "p1y-old", user_id: ME_ID, content: "One year ago yesterday", image_url: null, video_url: null, created_at: atLocal(Y1Y.getFullYear(), Y1Y.getMonth(), Y1Y.getDate(), 9), visibility: "public", status: "published", group_id: null, page_id: null },
  { id: "p1y-group", user_id: ME_ID, content: "Group post one year ago", image_url: null, video_url: null, created_at: atLocal(Y1.getFullYear(), Y1.getMonth(), Y1.getDate(), 10), visibility: "public", status: "published", group_id: "g1", page_id: null },
];
let FAKE_NOTIFICATIONS = [];
let FAKE_PREFS = []; // { user_id, type, enabled }
let RPC_CALLS = [];
let notifSeq = 1;
const todayKey = (d) => { const x = new Date(d); return x.getFullYear() + "-" + pad2(x.getMonth() + 1) + "-" + pad2(x.getDate()); };
const isFriend = (a, b) => FAKE_FRIEND_REQS.some((r) => r.status === "accepted" &&
  ((r.sender_id === a && r.receiver_id === b) || (r.sender_id === b && r.receiver_id === a))) ||
  (FAKE_FOLLOWS.some((f) => f.follower_id === a && f.following_id === b) &&
   FAKE_FOLLOWS.some((f) => f.follower_id === b && f.following_id === a));
function prefOn(type) {
  const row = FAKE_PREFS.find((p) => p.user_id === ME_ID && p.type === type);
  return !row || row.enabled !== false;
}
// Emulates public.create_daily_notification (migration-v32) — same rules:
// pref on, friendship + dob-today (birthday), own personal published post on
// exactly the 1y/6m day (memory), once per (type, actor, post) per local day.
function emulateDailyNotif(params) {
  const { p_type, p_actor_id, p_post_id, p_detail } = params;
  let ok = false;
  if ((p_type === "birthday" || p_type === "memory") && prefOn(p_type)) {
    const dup = FAKE_NOTIFICATIONS.some((n) => n.user_id === ME_ID && n.type === p_type &&
      n.actor_id === p_actor_id && (n.post_id || null) === (p_post_id || null) &&
      todayKey(n.created_at) === todayKey(Date.now()));
    if (!dup) {
      if (p_type === "birthday") {
        const p = profOf(p_actor_id);
        ok = !!p && p_actor_id !== ME_ID && !p_post_id && isFriend(ME_ID, p_actor_id) &&
          !!p.dob && p.dob.slice(5) === todayStr(2000).slice(5);
      } else {
        const post = FAKE_POSTS.find((x) => x.id === p_post_id);
        if (post && p_actor_id === ME_ID && post.user_id === ME_ID && !post.group_id && !post.page_id &&
            post.status === "published" && (p_detail === "1y" || p_detail === "6m")) {
          const want = p_detail === "1y" ? Y1 : M6;
          const got = new Date(post.created_at);
          ok = got.getFullYear() === want.getFullYear() && got.getMonth() === want.getMonth() && got.getDate() === want.getDate();
        }
      }
    }
  }
  if (ok) {
    FAKE_NOTIFICATIONS.push({
      id: "n" + (notifSeq++), user_id: ME_ID, actor_id: p_actor_id, type: p_type,
      post_id: p_post_id || null, detail: p_detail || null, is_read: false,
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
      } else if (this.table === "posts") {
        applyFilters(FAKE_POSTS).forEach((x) => Object.assign(x, this._row));
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "friend_requests") {
      data = applyFilters(FAKE_FRIEND_REQS).map((r) => ({ ...r }));
    } else if (this.table === "follows") {
      data = applyFilters(FAKE_FOLLOWS).map((r) => ({ ...r }));
    } else if (this.table === "posts") {
      // Only the memory query selects bare "id"; the feed/other post queries
      // get an empty list (feed stays empty in the probe).
      if (this._sel === "id") {
        data = applyFilters(FAKE_POSTS).map((p) => ({ id: p.id }));
        if (this._order && this._order.col === "created_at") {
          data.sort((a, b) => {
            const pa = FAKE_POSTS.find((x) => x.id === a.id);
            const pb = FAKE_POSTS.find((x) => x.id === b.id);
            return this._order.asc ? new Date(pa.created_at) - new Date(pb.created_at) : new Date(pb.created_at) - new Date(pa.created_at);
          });
        }
        data = data.slice(0, 1);
      } else data = [];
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
    if (fn === "create_daily_notification") {
      const ok = emulateDailyNotif(params || {});
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: ok });
      return { data: ok, error: null };
    }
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
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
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
const dailyCalls = () => RPC_CALLS.filter((c) => c.fn === "create_daily_notification");

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const vMatch = html.match(/styles\.css\?v=(\d+)/);
  const vNum = vMatch && vMatch[1];
  check("cache-buster in index.html", !!vNum && html.indexOf("app.js?v=" + vNum) !== -1);
  check("sw.js CACHE_VERSION matches", !!vNum && swSrc.indexOf('CACHE_VERSION = "v' + vNum + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + vNum) !== -1 && swSrc.indexOf("app.js?v=" + vNum) !== -1);
  check("app.js has daily-notifications code",
    appSrc.indexOf("checkDailyNotifications") !== -1 &&
    appSrc.indexOf('sb.rpc("create_daily_notification"') !== -1 &&
    appSrc.indexOf('checkDailyNotifications().then') !== -1 &&
    appSrc.indexOf('"birthday", "memory"') !== -1 &&
    appSrc.indexOf('birthday: "has a birthday today"') !== -1 &&
    appSrc.indexOf('posted this 1 year ago') !== -1 &&
    appSrc.indexOf('posted this 6 months ago') !== -1 &&
    appSrc.indexOf('is("page_id", null).is("group_id", null)') !== -1 &&
    appSrc.indexOf('isBlockedEither(id)') !== -1);
  check("i18n keys for birthday/memory prefs (en+bn)",
    appSrc.indexOf('notif_pref_birthday: "Birthdays"') !== -1 &&
    appSrc.indexOf('notif_pref_memory: "Memories"') !== -1 &&
    appSrc.indexOf('notif_pref_birthday: "জন্মদিন"') !== -1 &&
    appSrc.indexOf('notif_pref_memory: "স্মৃতি"') !== -1);
  check("send-push has birthday/memory text + birthday deep-link",
    pushSrc.indexOf('birthday: "has a birthday today"') !== -1 &&
    pushSrc.indexOf('posted this 1 year ago') !== -1 &&
    pushSrc.indexOf('posted this 6 months ago') !== -1 &&
    pushSrc.indexOf('n.type === "birthday" && n.actor_id') !== -1);
  check("migration-v32 content",
    migSrc.indexOf("create_daily_notification") !== -1 &&
    migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("prosecdef true") !== -1 && // verification-query comment
    migSrc.indexOf("'birthday', 'memory'") !== -1 &&
    migSrc.indexOf("Asia/Dhaka") !== -1 &&
    migSrc.indexOf("notif_type_enabled(v_me, p_type)") !== -1 &&
    migSrc.indexOf("friend_requests") !== -1 &&
    migSrc.indexOf("is not distinct from p_post_id") !== -1 &&
    migSrc.indexOf("grant execute on function public.create_daily_notification") !== -1 &&
    migSrc.indexOf("authenticated") !== -1);

  // ---------- boot A: all prefs on ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = [];
  let w = await boot();
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  let calls = dailyCalls();
  check("boot A: birthday rpc called exactly once (Sakib)",
    calls.filter((c) => c.params.p_type === "birthday" && c.params.p_actor_id === SAKIB_ID && c.data === true).length === 1,
    JSON.stringify(calls));
  check("boot A: no birthday rpc for Rahim (tomorrow) or Nusrat (not a friend)",
    !calls.some((c) => c.params.p_type === "birthday" && c.params.p_actor_id !== SAKIB_ID),
    JSON.stringify(calls));
  check("boot A: memory rpc for 1y post p1y (earliest of the day)",
    calls.some((c) => c.params.p_type === "memory" && c.params.p_post_id === "p1y" && c.params.p_detail === "1y" && c.data === true),
    JSON.stringify(calls));
  check("boot A: memory rpc for 6m post p6m",
    calls.some((c) => c.params.p_type === "memory" && c.params.p_post_id === "p6m" && c.params.p_detail === "6m" && c.data === true),
    JSON.stringify(calls));
  check("boot A: no memory rpc for late/yesterday/group posts",
    !calls.some((c) => c.params.p_type === "memory" && ["p1y-late", "p1y-old", "p1y-group"].indexOf(c.params.p_post_id) !== -1),
    JSON.stringify(calls));
  check("boot A: 3 notification rows created", FAKE_NOTIFICATIONS.length === 3, "got " + FAKE_NOTIFICATIONS.length);

  // ---------- boot A2: same day again — dedupe, nothing new ----------
  RPC_CALLS = [];
  w = await boot();
  check("boot A2: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  calls = dailyCalls();
  check("boot A2: daily check re-ran (3 calls) but all returned false (dedupe)",
    calls.length === 3 && calls.every((c) => c.data === false), JSON.stringify(calls));
  check("boot A2: still 3 notification rows", FAKE_NOTIFICATIONS.length === 3, "got " + FAKE_NOTIFICATIONS.length);

  // ---------- boot B: birthday pref OFF ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = [{ user_id: ME_ID, type: "birthday", enabled: false }]; RPC_CALLS = [];
  w = await boot();
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  calls = dailyCalls();
  check("boot B: no birthday rpc at all (pref off)",
    !calls.some((c) => c.params.p_type === "birthday"), JSON.stringify(calls));
  check("boot B: memory rpcs still fire (2 rows)",
    FAKE_NOTIFICATIONS.length === 2 &&
    FAKE_NOTIFICATIONS.every((n) => n.type === "memory"), "got " + FAKE_NOTIFICATIONS.length);
  navToHash(w, "#settings");
  await sleep(600);
  const prefsList = w.document.getElementById("notifPrefsList");
  const bdayCb = prefsList && prefsList.querySelector('input[data-ntype="birthday"]');
  const memCb = prefsList && prefsList.querySelector('input[data-ntype="memory"]');
  check("boot B: settings birthday toggle OFF", !!bdayCb && bdayCb.checked === false);
  check("boot B: settings memory toggle ON", !!memCb && memCb.checked === true);
  const allToggles = prefsList ? [...prefsList.querySelectorAll('input[data-ntype]')] : [];
  check("boot B: 18 notif pref toggles", allToggles.length === 18, "got " + allToggles.length);

  // ---------- boot C: rendering + navigation ----------
  FAKE_NOTIFICATIONS = [
    { id: "n-seed-b", user_id: ME_ID, actor_id: SAKIB_ID, type: "birthday", post_id: null, detail: null, is_read: false, created_at: new Date().toISOString() },
    { id: "n-seed-m1", user_id: ME_ID, actor_id: ME_ID, type: "memory", post_id: "p1y", detail: "1y", is_read: false, created_at: new Date().toISOString() },
    { id: "n-seed-m6", user_id: ME_ID, actor_id: ME_ID, type: "memory", post_id: "p6m", detail: "6m", is_read: false, created_at: new Date().toISOString() },
  ];
  FAKE_PREFS = []; RPC_CALLS = [];
  w = await boot();
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot C: seeded rows not duplicated by the daily check", FAKE_NOTIFICATIONS.length === 3, "got " + FAKE_NOTIFICATIONS.length);
  navToHash(w, "#notifications");
  await sleep(700);
  const rows = [...w.document.querySelectorAll("#notifList .notif-row")];
  check("boot C: 3 notification rows rendered", rows.length === 3, "got " + rows.length);
  const bdayRow = rows.find((r) => r.textContent.indexOf("has a birthday today") !== -1);
  const mem1yRow = rows.find((r) => r.textContent.indexOf("posted this 1 year ago") !== -1);
  const mem6mRow = rows.find((r) => r.textContent.indexOf("posted this 6 months ago") !== -1);
  check("boot C: birthday row shows Sakib + text", !!bdayRow && bdayRow.textContent.indexOf("Sakib Hasan") !== -1);
  check("boot C: memory rows show 1y + 6m text", !!mem1yRow && !!mem6mRow);
  if (bdayRow) { bdayRow.click(); await sleep(500); }
  check("boot C: birthday click opens Sakib's profile",
    w.location.hash.indexOf("#profile/" + SAKIB_ID) !== -1, "hash=" + w.location.hash);
  navToHash(w, "#notifications");
  await sleep(700);
  const rows2 = [...w.document.querySelectorAll("#notifList .notif-row")];
  const memRow2 = rows2.find((r) => r.textContent.indexOf("posted this 1 year ago") !== -1);
  if (memRow2) { memRow2.click(); await sleep(500); }
  check("boot C: memory click opens the old post",
    w.location.hash.indexOf("#post/p1y") !== -1, "hash=" + w.location.hash);

  if (errors.length) {
    console.log("\nFAIL: " + errors.length + " error(s)");
    process.exit(1);
  }
  console.log("\nPASS: birthday-memory probe — all checks passed");
  process.exit(0); // app timers would otherwise keep the probe alive (B13)
}

main().catch((e) => { console.error("probe crashed: " + (e && e.stack ? e.stack : e)); process.exit(1); });
