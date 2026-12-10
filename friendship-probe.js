#!/usr/bin/env node
/* DigitalSheba — Friendship page probe (batch-3 item 22, v8.29).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - a friend's profile shows a "See friendship" button (strangers and my
 *    own profile do not); clicking it opens #friendship/<id>
 *  - the page shows: friends-since date (from friend_requests.accepted_at,
 *    migration v45), mutual friends (count + list), posts by either user
 *    that tag/mention the other, shared groups (with member count +
 *    privacy), shared events (Going/Interested only, with both RSVPs)
 *  - a scheduled post tagging the friend is NOT listed (not due yet)
 *  - a non-friend / own id opening #friendship/<id> directly sees the
 *    "not friends" state and no data is fetched for them
 *  - Back returns to the friend's profile
 * The stub parses the .or() pair filter for friend_requests (single-row
 * lookup by pair, list by party) so the accepted_at date is per-pair.
 * Also checks the static files (migration v45, markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node friendship-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v45.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v45.sql"), "utf8") : "";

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

function resetState() {
  ALL_PROFILES = [ME, SAKIB, RAHIM, NUSRAT, TANIA].map((p) => ({ ...p }));
  FAKE_FRIEND_REQS = [
    fr("fr-1", ME, SAKIB, 40, 30),
    fr("fr-2", RAHIM, ME, 12, 10),
    fr("fr-3", ME, TANIA, 25, 20),
    fr("fr-4", SAKIB, TANIA, 28, 25),
    fr("fr-5", SAKIB, RAHIM, 18, 15),
  ];
  FAKE_FOLLOWS = [];
  [[ME, SAKIB], [ME, RAHIM], [ME, TANIA], [SAKIB, TANIA], [SAKIB, RAHIM]].forEach(function (pair) {
    FAKE_FOLLOWS.push({ follower_id: pair[0].id, following_id: pair[1].id });
    FAKE_FOLLOWS.push({ follower_id: pair[1].id, following_id: pair[0].id });
  });
  FAKE_POSTS = [
    post("p-t1", ME, "With @sakib_test at the lake", [SAKIB.id], 5),
    post("p-t2", SAKIB, "Thanks @smoke_test for the help", [], 4),
    post("p-t3", ME, "Just a solo post", [], 3),
    post("p-t4", SAKIB, "Solo too", [], 2),
    post("p-t5", RAHIM, "Great day with @smoke_test", [ME.id], 6),
    post("p-sched", ME, "Scheduled with @sakib_test", [SAKIB.id], 1, { status: "scheduled", scheduled_at: new Date(NOW + 2 * D).toISOString(), created_at: new Date(NOW + 2 * D).toISOString() }),
  ];
  FAKE_POST_IMAGES = [];
  FAKE_GROUPS = [
    { id: "g1", name: "Dhaka Adda", description: "", privacy: "public", created_by: ME.id, created_at: new Date(NOW - 50 * D).toISOString() },
    { id: "g2", name: "Book Club", description: "", privacy: "private", created_by: ME.id, created_at: new Date(NOW - 40 * D).toISOString() },
    { id: "g3", name: "Foodies", description: "", privacy: "public", created_by: SAKIB.id, created_at: new Date(NOW - 30 * D).toISOString() },
  ];
  FAKE_GROUP_MEMBERS = [
    { group_id: "g1", user_id: ME.id }, { group_id: "g1", user_id: SAKIB.id }, { group_id: "g1", user_id: TANIA.id },
    { group_id: "g2", user_id: ME.id }, { group_id: "g2", user_id: RAHIM.id },
    { group_id: "g3", user_id: SAKIB.id },
  ];
  FAKE_EVENTS = [
    { id: "e1", title: "Adda Night", description: "", location: "Dhaka", starts_at: new Date(NOW + 1 * D).toISOString(), ends_at: null, cover_url: null, created_by: ME.id, created_at: new Date(NOW - 5 * D).toISOString() },
    { id: "e2", title: "Book Fair", description: "", location: "Dhaka", starts_at: new Date(NOW + 3 * D).toISOString(), ends_at: null, cover_url: null, created_by: SAKIB.id, created_at: new Date(NOW - 4 * D).toISOString() },
    { id: "e3", title: "Picnic", description: "", location: "Park", starts_at: new Date(NOW - 1 * D).toISOString(), ends_at: null, cover_url: null, created_by: ME.id, created_at: new Date(NOW - 6 * D).toISOString() },
  ];
  FAKE_RSVPS = [
    { event_id: "e1", user_id: ME.id, status: "going" },
    { event_id: "e2", user_id: ME.id, status: "interested" },
    { event_id: "e3", user_id: ME.id, status: "not_going" },
    { event_id: "e1", user_id: SAKIB.id, status: "going" },
    { event_id: "e2", user_id: SAKIB.id, status: "going" },
    { event_id: "e3", user_id: SAKIB.id, status: "interested" },
    { event_id: "e1", user_id: RAHIM.id, status: "going" },
  ];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; QUERIES.length = 0;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._order = null; this._deleted = false; this._insertedRow = null; this._updateRow = null; this._or = null; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte(col, val) { this._gt = { col, val, op: "gte" }; return this; }
  lte() { return this; }
  gt(col, val) { this._gt = { col, val, op: "gt" }; return this; }
  lt() { return this; }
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
async function gotoFriendship(window, id) {
  navTo(window, "#feed");
  await sleep(300);
  navTo(window, "#friendship/" + id);
  await sleep(1600);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("friendship page markup",
    html.indexOf('id="page-friendship"') !== -1 && html.indexOf('id="fsBackBtn"') !== -1 &&
    html.indexOf('id="fsLoading"') !== -1 && html.indexOf('id="fsNotFriends"') !== -1 &&
    html.indexOf('id="fsHead"') !== -1 && html.indexOf('id="fsAvatarMe"') !== -1 &&
    html.indexOf('id="fsAvatarOther"') !== -1 && html.indexOf('id="fsNames"') !== -1 &&
    html.indexOf('id="fsSince"') !== -1 && html.indexOf('id="fsBody"') !== -1 &&
    html.indexOf('id="fsMutualList"') !== -1 && html.indexOf('id="fsPostsList"') !== -1 &&
    html.indexOf('id="fsGroupsList"') !== -1 && html.indexOf('id="fsEventsList"') !== -1);
  check("friendship button in profile actions",
    html.indexOf('id="friendshipBtn"') !== -1 && html.indexOf('data-i18n="see_friendship"') !== -1);
  check("app.js has friendship code",
    appSrc.indexOf("loadFriendshipPage") !== -1 && appSrc.indexOf("friendshipMentions") !== -1 &&
    appSrc.indexOf("friendshipRow") !== -1 && appSrc.indexOf('"friendship"') !== -1 &&
    appSrc.indexOf("friendship/" + '"') !== -1 && appSrc.indexOf("accepted_at") !== -1 &&
    appSrc.indexOf("fetchProfileFriendIds") !== -1 && appSrc.indexOf("isFriend(userId)") !== -1);
  check("i18n friendship keys (en+bn)",
    appSrc.indexOf('see_friendship: "See friendship"') !== -1 && appSrc.indexOf('see_friendship: "বন্ধুত্ব দেখুন"') !== -1 &&
    appSrc.indexOf('friends_since: "Friends since {date}"') !== -1 && appSrc.indexOf('friends_since: "{date} থেকে বন্ধু"') !== -1 &&
    appSrc.indexOf('mutual_friends: "Mutual friends"') !== -1 && appSrc.indexOf('posts_together: "Posts together"') !== -1 &&
    appSrc.indexOf('shared_groups: "Groups in common"') !== -1 && appSrc.indexOf('shared_events: "Events in common"') !== -1 &&
    appSrc.indexOf('friendship_not_friends: "Not friends yet"') !== -1);
  check("CSS: friendship head/avatars/rows",
    css.indexOf(".fs-head") !== -1 && css.indexOf(".fs-avatars") !== -1 && css.indexOf(".fs-names") !== -1 &&
    css.indexOf(".fs-since") !== -1 && css.indexOf(".fs-row") !== -1);
  check("migration-v45.sql: accepted_at + trigger + backfill",
    migration.indexOf("add column if not exists accepted_at timestamptz") !== -1 &&
    migration.indexOf("friend_requests_set_accepted_at") !== -1 &&
    migration.indexOf("friend_requests_accepted_at_trg") !== -1 &&
    migration.indexOf("before update of status on public.friend_requests") !== -1 &&
    migration.indexOf("set accepted_at = created_at") !== -1 &&
    migration.indexOf("where status = 'accepted' and accepted_at is null") !== -1);

  // ---------- boot A: Sakib's friendship page (friend, private) ----------
  resetState();
  const w = await boot();
  const doc = w.document;
  check("boot A: no window errors", jsErrors.length === 0, jsErrors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  await gotoProfile(w, SAKIB.id);
  check("Sakib profile: See friendship button visible",
    !doc.getElementById("friendshipBtn").classList.contains("hidden"));
  doc.getElementById("friendshipBtn").click();
  await sleep(1600);
  check("friendship page opens (hash #friendship/<id>)",
    !doc.getElementById("page-friendship").classList.contains("hidden") &&
    w.location.hash.indexOf("#friendship/" + SAKIB.id) !== -1,
    w.location.hash);
  check("header: both names shown",
    doc.getElementById("fsNames").textContent.indexOf("Smoke Test") !== -1 &&
    doc.getElementById("fsNames").textContent.indexOf("Sakib Hasan") !== -1,
    doc.getElementById("fsNames").textContent);
  const since30 = fmtDate(new Date(NOW - 30 * D));
  check("friends since: accepted_at date (30 days ago)",
    doc.getElementById("fsSince").textContent.indexOf("Friends since") !== -1 &&
    doc.getElementById("fsSince").textContent.indexOf(since30) !== -1,
    JSON.stringify(doc.getElementById("fsSince").textContent) + " want " + since30);
  check("mutual friends title (2)",
    doc.getElementById("fsMutualTitle").textContent.indexOf("(2)") !== -1,
    doc.getElementById("fsMutualTitle").textContent);
  const mutualText = doc.getElementById("fsMutualList").textContent;
  check("mutual friends list: Tania + Rahim, not Nusrat",
    mutualText.indexOf("Tania Akter") !== -1 && mutualText.indexOf("Rahim Uddin") !== -1 &&
    mutualText.indexOf("Nusrat Jahan") === -1, mutualText.slice(0, 200));
  check("posts together title (2)",
    doc.getElementById("fsPostsTitle").textContent.indexOf("(2)") !== -1,
    doc.getElementById("fsPostsTitle").textContent);
  const postCards = [...doc.querySelectorAll("#fsPostsList .post-card")];
  check("posts together: tag post + mention post, not solo posts",
    postCards.length === 2 &&
    postCards.some((c) => c.textContent.indexOf("at the lake") !== -1) &&
    postCards.some((c) => c.textContent.indexOf("Thanks") !== -1) &&
    !postCards.some((c) => c.textContent.indexOf("solo post") !== -1),
    "cards=" + postCards.length);
  check("scheduled post tagging Sakib is NOT listed",
    ![...doc.querySelectorAll("#fsPostsList")].some((l) => l.textContent.indexOf("Scheduled with") !== -1));
  check("shared groups title (1)",
    doc.getElementById("fsGroupsTitle").textContent.indexOf("(1)") !== -1,
    doc.getElementById("fsGroupsTitle").textContent);
  const groupText = doc.getElementById("fsGroupsList").textContent;
  check("shared groups: Dhaka Adda only, 3 members, Public",
    groupText.indexOf("Dhaka Adda") !== -1 && groupText.indexOf("Book Club") === -1 &&
    groupText.indexOf("Foodies") === -1 && groupText.indexOf("3 members") !== -1 &&
    groupText.indexOf("Public") !== -1, groupText.slice(0, 200));
  check("shared events title (2)",
    doc.getElementById("fsEventsTitle").textContent.indexOf("(2)") !== -1,
    doc.getElementById("fsEventsTitle").textContent);
  const eventText = doc.getElementById("fsEventsList").textContent;
  check("shared events: Adda Night + Book Fair, not Picnic (I said not going)",
    eventText.indexOf("Adda Night") !== -1 && eventText.indexOf("Book Fair") !== -1 &&
    eventText.indexOf("Picnic") === -1, eventText.slice(0, 300));
  check("event rows show both RSVPs (Smoke: Going + Interested, Sakib: Going)",
    eventText.indexOf("Smoke: Going") !== -1 && eventText.indexOf("Sakib: Going") !== -1 &&
    eventText.indexOf("Smoke: Interested") !== -1, eventText.slice(0, 300));
  // group row click -> group page
  const groupRow = doc.querySelector("#fsGroupsList .fs-row");
  groupRow.click();
  await sleep(900);
  check("group row click opens the group page",
    !doc.getElementById("page-group").classList.contains("hidden"),
    w.location.hash);
  // back to friendship, then Back button -> Sakib's profile
  await gotoFriendship(w, SAKIB.id);
  check("friendship page re-opens via deep link",
    !doc.getElementById("page-friendship").classList.contains("hidden"));
  doc.getElementById("fsBackBtn").click();
  await sleep(1200);
  check("Back returns to Sakib's profile",
    !doc.getElementById("page-profile").classList.contains("hidden") &&
    w.location.hash.indexOf("#profile/" + SAKIB.id) !== -1,
    w.location.hash);

  // ---------- boot B: Rahim's friendship page ----------
  await gotoFriendship(w, RAHIM.id);
  const since10 = fmtDate(new Date(NOW - 10 * D));
  check("Rahim: friends since 10 days ago",
    doc.getElementById("fsSince").textContent.indexOf(since10) !== -1,
    JSON.stringify(doc.getElementById("fsSince").textContent) + " want " + since10);
  check("Rahim: 1 mutual friend (Sakib)",
    doc.getElementById("fsMutualTitle").textContent.indexOf("(1)") !== -1 &&
    doc.getElementById("fsMutualList").textContent.indexOf("Sakib Hasan") !== -1,
    doc.getElementById("fsMutualTitle").textContent);
  check("Rahim: 1 post together (his tag of me)",
    doc.getElementById("fsPostsTitle").textContent.indexOf("(1)") !== -1 &&
    doc.querySelectorAll("#fsPostsList .post-card").length === 1,
    doc.getElementById("fsPostsTitle").textContent);
  check("Rahim: 1 shared group (Book Club, private, 2 members)",
    doc.getElementById("fsGroupsTitle").textContent.indexOf("(1)") !== -1 &&
    doc.getElementById("fsGroupsList").textContent.indexOf("Book Club") !== -1 &&
    doc.getElementById("fsGroupsList").textContent.indexOf("Private") !== -1 &&
    doc.getElementById("fsGroupsList").textContent.indexOf("2 members") !== -1,
    doc.getElementById("fsGroupsList").textContent.slice(0, 200));
  check("Rahim: 1 shared event (Adda Night only)",
    doc.getElementById("fsEventsTitle").textContent.indexOf("(1)") !== -1 &&
    doc.getElementById("fsEventsList").textContent.indexOf("Adda Night") !== -1 &&
    doc.getElementById("fsEventsList").textContent.indexOf("Book Fair") === -1,
    doc.getElementById("fsEventsList").textContent.slice(0, 200));

  // ---------- boot C: Nusrat (stranger) — no button, no data ----------
  await gotoProfile(w, NUSRAT.id);
  check("Nusrat profile: See friendship button hidden",
    doc.getElementById("friendshipBtn").classList.contains("hidden"));
  const qBefore = QUERIES.length;
  await gotoFriendship(w, NUSRAT.id);
  check("Nusrat friendship page: not-friends state shown, body hidden",
    !doc.getElementById("fsNotFriends").classList.contains("hidden") &&
    doc.getElementById("fsBody").classList.contains("hidden"));
  const qAfter = QUERIES.filter((q, i) => i >= qBefore);
  check("Nusrat friendship page: no friendship data queries fired",
    !qAfter.some((q) => q.table === "group_members" || q.table === "event_rsvps" || q.table === "groups" || q.table === "events"),
    JSON.stringify(qAfter.map((q) => q.table)));

  // ---------- boot D: own id — same not-friends state ----------
  await gotoFriendship(w, ME.id);
  check("own id: not-friends state shown",
    !doc.getElementById("fsNotFriends").classList.contains("hidden") &&
    doc.getElementById("fsBody").classList.contains("hidden"));

  // ---------- report ----------
  console.log("=== FRIENDSHIP PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
