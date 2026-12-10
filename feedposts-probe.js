#!/usr/bin/env node
/* DigitalSheba — Feed + Posts functional probe (batch-2 item 12, v8.3).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - feed tabs Home / Friends / Following / Trending / Saved switch and each
 *    shows exactly its own posts (friends-only visibility honoured)
 *  - pagination: 10 posts per page, "Load more" appends the next page with no
 *    duplicates, button hides at the end
 *  - Trending tab reuses Explore ranking (engagement, 7-day cutoff)
 *  - Saved tab lists saved posts in save order
 *  - multi-photo composer: pick 3 photos -> 3 thumbs, remove 1 -> 2 thumbs,
 *    submit uploads all + inserts post_images rows; the new card shows a
 *    2-photo gallery; gallery click opens the lightbox with counter + nav
 *  - single-photo posts still render one .post-image (backward compat)
 *  - Edit post (already existed): menu -> modal -> save updates content +
 *    is_edited and repaints the card
 * Also checks the static files (markup, i18n en+bn, ?v=84, sw.js v84,
 * migration-v21 content, CSS).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node feedposts-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v21.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, role: "super_admin", created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const STRANGER = { id: "44444444-5555-6666-7777-888888888888", name: "Stranger Person", username: "stranger_test", email: "stranger@test.local", avatar_url: null, cover_url: null, city: "Sylhet", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM, STRANGER];
const NOW = Date.now();
const H = 3600000, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

const FAKE_FOLLOWS = [
  { follower_id: FAKE_USER.id, following_id: SAKIB.id },
  { follower_id: FAKE_USER.id, following_id: RAHIM.id },
  { follower_id: SAKIB.id, following_id: FAKE_USER.id },
];
const FAKE_FRIEND_REQUESTS = [
  { id: "fr1", sender_id: FAKE_USER.id, receiver_id: SAKIB.id, status: "accepted", created_at: iso(NOW - 30 * D) },
];
const FAKE_PAGES = [
  { id: "pg2", name: "Dhaka Food Lovers", category: "Community", about: "Food reviews", avatar_url: null, cover_url: null, created_by: SAKIB.id, created_at: iso(NOW - 8 * D) },
];
const FAKE_PAGE_FOLLOWERS = [{ id: "pf1", page_id: "pg2", user_id: FAKE_USER.id, created_at: iso(NOW - 7 * D) }];
const FAKE_PAGE_ADMINS = [{ id: "pa1", page_id: "pg2", user_id: SAKIB.id, created_at: iso(NOW - 8 * D) }];

function likes(n) { const out = []; for (let i = 0; i < n; i++) out.push({ user_id: "liker-" + i, type: "like" }); return out; }
function comments(n) { const out = []; for (let i = 0; i < n; i++) out.push({ id: "c-" + i }); return out; }
function mkPost(id, userId, content, opts) {
  opts = opts || {};
  return { id: id, user_id: userId, content: content, image_url: opts.image || null,
    video_url: null, created_at: iso(opts.at), visibility: opts.vis || "public",
    shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null,
    bg_color: null, is_poll: false, group_id: null, page_id: opts.page || null,
    poll_options: [], poll_votes: [],
    profiles: { ...(profOf(userId) || {}) },
    likes: likes(opts.likes || 0), comments: comments(opts.comments || 0) };
}
let FAKE_POSTS = [
  mkPost("p1", RAHIM.id, "Rahim post 1", { at: NOW - 1 * H, likes: 2 }),
  mkPost("p2", SAKIB.id, "Sakib post 1", { at: NOW - 2 * H, likes: 5, comments: 3 }),
  mkPost("p22", SAKIB.id, "Page post biryani", { at: NOW - 2.5 * H, page: "pg2" }),
  mkPost("p3", FAKE_USER.id, "My multi-photo post", { at: NOW - 3 * H, image: "https://example.com/m1.jpg" }),
  mkPost("p4", RAHIM.id, "Rahim post 2", { at: NOW - 4 * H }),
  mkPost("p5", SAKIB.id, "Sakib friends-only", { at: NOW - 5 * H, vis: "friends" }),
  mkPost("p6", STRANGER.id, "Stranger public", { at: NOW - 6 * H, likes: 1, comments: 4 }),
  mkPost("p7", RAHIM.id, "Rahim post 3", { at: NOW - 7 * H }),
  mkPost("p8", SAKIB.id, "Sakib five photos", { at: NOW - 8 * H, image: "https://example.com/f1.jpg" }),
  mkPost("p9", FAKE_USER.id, "My post 2", { at: NOW - 9 * H }),
  mkPost("p10", RAHIM.id, "Rahim post 4", { at: NOW - 10 * H, image: "https://example.com/single.jpg" }),
  mkPost("p11", SAKIB.id, "Sakib post 2", { at: NOW - 11 * H }),
  mkPost("p12", RAHIM.id, "Rahim post 5", { at: NOW - 12 * H }),
  mkPost("p13", STRANGER.id, "Stranger friends-only", { at: NOW - 13 * H, vis: "friends" }),
  mkPost("p14", SAKIB.id, "Sakib post 3", { at: NOW - 14 * H }),
  mkPost("p15", RAHIM.id, "Rahim post 6", { at: NOW - 15 * H }),
  mkPost("p16", FAKE_USER.id, "My post 3", { at: NOW - 16 * H }),
  mkPost("p17", SAKIB.id, "Sakib post 4", { at: NOW - 17 * H }),
  mkPost("p18", RAHIM.id, "Rahim post 7", { at: NOW - 18 * H }),
  mkPost("p19", SAKIB.id, "Sakib post 5", { at: NOW - 19 * H }),
  mkPost("p20", RAHIM.id, "Rahim post 8", { at: NOW - 20 * H }),
  mkPost("p21", SAKIB.id, "Old hot post", { at: NOW - 8 * D, likes: 20 }),
];
let FAKE_POST_IMAGES = [
  { id: "pi1", post_id: "p3", image_url: "https://example.com/m1.jpg", position: 0 },
  { id: "pi2", post_id: "p3", image_url: "https://example.com/m2.jpg", position: 1 },
  { id: "pi3", post_id: "p3", image_url: "https://example.com/m3.jpg", position: 2 },
  { id: "pi4", post_id: "p8", image_url: "https://example.com/f1.jpg", position: 0 },
  { id: "pi5", post_id: "p8", image_url: "https://example.com/f2.jpg", position: 1 },
  { id: "pi6", post_id: "p8", image_url: "https://example.com/f3.jpg", position: 2 },
  { id: "pi7", post_id: "p8", image_url: "https://example.com/f4.jpg", position: 3 },
  { id: "pi8", post_id: "p8", image_url: "https://example.com/f5.jpg", position: 4 },
];
let FAKE_SAVES = [
  { id: "sv1", user_id: FAKE_USER.id, post_id: "p6", created_at: iso(NOW - 30 * 60000) },
  { id: "sv2", user_id: FAKE_USER.id, post_id: "p1", created_at: iso(NOW - 1 * D) },
];
const FAKE_NOTIFICATIONS = [];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];

class Query {
  constructor(table) {
    this.table = table; this._single = false; this._maybe = false;
    this._op = null; this._row = null; this._filters = []; this._in = null;
    this._or = null; this._ilike = null; this._order = null; this._limit = null;
    this._gte = null; this._lt = null; this._onConflict = null;
  }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !!(opts && opts.ascending) }; return this; }
  limit(n) { this._limit = n; return this; }
  range() { return this; }
  gte(c, v) { this._gte = { col: c, val: v }; return this; }
  lte() { return this; }
  gt() { return this; }
  lt(c, v) { this._lt = { col: c, val: v }; return this; }
  like() { return this; }
  ilike(c, pat) { this._ilike = { col: c, pat: pat }; return this; }
  is() { return this; }
  not() { return this; }
  or(s) { this._or = s; return this; }
  match() { return this; }
  filter() { return this; }
  contains() { return this; }
  textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row, opts) { this._op = "upsert"; this._row = row; this._onConflict = opts && opts.onConflict; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    const eqVal = (col) => { const f = this._filters.find((x) => x[0] === col); return f ? f[1] : undefined; };
    const applyIn = (rows) => {
      if (!this._in) return rows;
      return rows.filter((r) => this._in.vals.indexOf(r[this._in.col]) !== -1);
    };
    const applyEqs = (rows) => rows.filter((r) => this._filters.every((f) => r[f[0]] === f[1]));
    const applyOrderLimit = (rows) => {
      let out = rows.slice();
      if (this._order) {
        const c = this._order.col, asc = this._order.asc;
        out.sort((a, b) => {
          const av = a[c], bv = b[c];
          if (av === bv) return 0;
          if (av === null || av === undefined) return 1;
          if (bv === null || bv === undefined) return -1;
          return (av < bv ? -1 : 1) * (asc ? 1 : -1);
        });
      }
      if (this._limit !== null && this._limit !== undefined) out = out.slice(0, this._limit);
      return out;
    };
    if (this._op === "insert") {
      const rows = Array.isArray(this._row) ? this._row : [this._row];
      rows.forEach((r) => insertedRows.push({ table: this.table, row: r, filters: this._filters }));
      if (this.table === "posts") {
        const row = { id: "p-new", created_at: new Date().toISOString(), ...rows[0],
          poll_options: [], poll_votes: [], profiles: { ...(profOf(rows[0].user_id) || {}) }, likes: [], comments: [] };
        FAKE_POSTS.push(row);
        if (this._single) { res({ data: { id: "p-new" }, error: null }); return undefined; }
      } else if (this.table === "post_images") {
        rows.forEach((r, i) => FAKE_POST_IMAGES.push({ id: "pi-new-" + i, created_at: new Date().toISOString(), ...r }));
      } else if (this.table === "saves") {
        rows.forEach((r) => FAKE_SAVES.push({ id: "sv-new", created_at: new Date().toISOString(), ...r }));
      } else if (this.table === "notifications") {
        rows.forEach((r) => FAKE_NOTIFICATIONS.push({ ...r }));
      }
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "posts") {
        const p = FAKE_POSTS.find((x) => x.id === eqVal("id"));
        if (p) Object.assign(p, this._row);
      }
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "posts") {
        if (eqVal("id") !== undefined) FAKE_POSTS = FAKE_POSTS.filter((p) => p.id !== eqVal("id"));
      } else if (this.table === "saves") {
        FAKE_SAVES = FAKE_SAVES.filter((s) => !(s.user_id === eqVal("user_id") && s.post_id === eqVal("post_id")));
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
      data = ALL_PROFILES.map((p) => ({ ...p }));
      if (this._in && this._in.col === "id") data = data.filter((p) => this._in.vals.indexOf(p.id) !== -1);
    } else if (this.table === "follows") {
      data = applyEqs(FAKE_FOLLOWS).map((r) => ({ ...r }));
    } else if (this.table === "friend_requests") {
      data = FAKE_FRIEND_REQUESTS.map((r) => ({ ...r }));
    } else if (this.table === "page_followers") {
      data = applyEqs(FAKE_PAGE_FOLLOWERS).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
    } else if (this.table === "page_admins") {
      data = applyEqs(FAKE_PAGE_ADMINS).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
    } else if (this.table === "pages") {
      data = applyIn(FAKE_PAGES.map((p) => ({ ...p })));
      data.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    } else if (this.table === "posts") {
      data = FAKE_POSTS.map((p) => ({ ...p, profiles: { ...(p.profiles || {}) }, likes: p.likes || [], comments: p.comments || [], poll_options: p.poll_options || [], poll_votes: p.poll_votes || [] }));
      data = applyIn(data);
      data = applyEqs(data);
      if (this._gte) data = data.filter((r) => (r[this._gte.col] || "") >= this._gte.val);
      if (this._lt) data = data.filter((r) => (r[this._lt.col] || "") < this._lt.val);
      data = applyOrderLimit(data);
    } else if (this.table === "post_images") {
      data = applyIn(FAKE_POST_IMAGES.map((r) => ({ ...r })));
      data = applyOrderLimit(data);
    } else if (this.table === "saves") {
      data = applyEqs(FAKE_SAVES.map((r) => ({ ...r })));
      data = applyOrderLimit(data);
    } else if (this.table === "notifications") {
      data = FAKE_NOTIFICATIONS.map((r) => ({ ...r }));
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
let uploadSeq = 0;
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
  storage: { from: () => ({ upload: async () => ({ data: { path: "up-" + (++uploadSeq) + ".jpg" }, error: null }), getPublicUrl: (p) => ({ data: { publicUrl: "https://example.com/" + p } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
  functions: { invoke: async () => ({ data: null, error: null }) },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};
const go = async (window, hash) => {
  window.location.hash = "#" + hash;
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(600);
};
const textOf = (window, id) => {
  const el = window.document.getElementById(id);
  return el ? el.textContent : "";
};
const feedCards = (window) => Array.from(window.document.querySelectorAll("#feedList > *"));
const feedText = (window) => textOf(window, "feedList");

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
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('"v' + VM + '"') !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("markup: feed tabs (5) + load more", html.indexOf('id="feedTabs"') !== -1 && (html.match(/data-ftab="/g) || []).length === 5 && html.indexOf('id="feedMoreBtn"') !== -1 && html.indexOf('id="feedMoreWrap"') !== -1);
  check("markup: composer multi-photo", html.indexOf('id="ncPhotoFile" accept="image/*" multiple') !== -1 && html.indexOf('id="ncPhotoThumbs"') !== -1);
  check("markup: lightbox gallery controls", html.indexOf('id="lightboxPrev"') !== -1 && html.indexOf('id="lightboxNext"') !== -1 && html.indexOf('id="lightboxCount"') !== -1);
  check("i18n en+bn: feed tab + load more keys", ["feed_tab_home:", "feed_tab_friends:", "feed_tab_following:", "feed_tab_trending:", "feed_tab_saved:", "load_more:", "max_photos:", "feed_empty_friends:", "feed_empty_saved:", "feed_empty_trending:"].every((k) => (appSrc.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length >= 2));
  check("app.js: feedTab state + pagination", appSrc.indexOf('localStorage.getItem("ds_feed_tab")') !== -1 && appSrc.indexOf("FEED_PAGE_SIZE = 10") !== -1 && appSrc.indexOf("function loadFeedPage(append)") !== -1 && appSrc.indexOf("function fetchFeedPage(ids, cursor, limit)") !== -1);
  check("app.js: fetchPosts before-cursor", appSrc.indexOf('if (before) q = q.lt("created_at", before);') !== -1);
  check("app.js: getTrendingPosts shared by Explore + feed", appSrc.indexOf("async function getTrendingPosts()") !== -1 && appSrc.indexOf("trendingCache = await getTrendingPosts();") !== -1);
  check("app.js: enrichPosts attaches post_images", appSrc.indexOf('sb.from("post_images").select("post_id, image_url, position")') !== -1 && appSrc.indexOf("p.images = imap[p.id]") !== -1);
  check("app.js: composer imageFiles + post_images insert", appSrc.indexOf("imageFiles: []") !== -1 && appSrc.indexOf('sb.from("post_images").insert(') !== -1 && appSrc.indexOf("NC_MAX_PHOTOS = 10") !== -1);
  check("app.js: gallery render + lightbox nav", appSrc.indexOf('el("div", "post-gallery pg-"') !== -1 && appSrc.indexOf("function lightboxStep(d)") !== -1 && appSrc.indexOf("openLightbox(gallery, i)") !== -1);
  check("migration-v21: post_images table + RLS", migSrc.indexOf("create table if not exists public.post_images") !== -1 && migSrc.indexOf("post_images_select_all") !== -1 && migSrc.indexOf("post_images_insert_own") !== -1 && migSrc.indexOf("post_images_delete_own") !== -1 && migSrc.indexOf("post_images_post_idx") !== -1 && migSrc.indexOf("on delete cascade") !== -1);
  check("CSS: gallery + thumbs + lightbox nav + feed tabs", ["post-gallery", "pg-more", "nc-photo-thumbs", "nc-thumb-x", "lightbox-nav", "lightbox-count", "feed-tabs", "feed-more-wrap"].every((c) => css.indexOf("." + c) !== -1));

  // ---------- live checks ----------
  const window = await boot();
  const doc = window.document;
  check("boot: no window errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await sleep(600);

  // Following tab (default): page 1 = 10 newest (me + followed users + pg2 post)
  check("feed: following tab active by default", doc.querySelector('#feedTabs [data-ftab="following"]').classList.contains("active"));
  check("feed: page 1 has 10 cards", feedCards(window).length === 10, "got " + feedCards(window).length);
  check("feed: page 1 newest first", feedText(window).indexOf("Rahim post 1") < feedText(window).indexOf("Sakib post 1"));
  check("feed: followed page post merged in", feedText(window).indexOf("Page post biryani") !== -1);
  check("feed: stranger public post NOT in following", feedText(window).indexOf("Stranger public") === -1);
  check("feed: load more visible after page 1", !doc.getElementById("feedMoreWrap").classList.contains("hidden"));
  // gallery: my 3-photo post renders a 3-cell gallery
  const multiCard = feedCards(window).find((c) => c.textContent.indexOf("My multi-photo post") !== -1);
  check("gallery: 3-photo post has .post-gallery with 3 cells", !!multiCard && multiCard.querySelectorAll(".post-gallery .pg-cell").length === 3, multiCard ? multiCard.querySelectorAll(".pg-cell").length + " cells" : "card missing");
  // single-photo backward compat: Rahim post 4 has one .post-image, no gallery
  const singleCard = feedCards(window).find((c) => c.textContent.indexOf("Rahim post 4") !== -1);
  check("gallery: single-photo post keeps .post-image, no gallery", !!singleCard && singleCard.querySelectorAll("img.post-image").length === 1 && !singleCard.querySelector(".post-gallery"));
  // 5-photo post: gallery shows 4 cells with +1 overlay
  const fiveCard = feedCards(window).find((c) => c.textContent.indexOf("Sakib five photos") !== -1);
  check("gallery: 5-photo post shows 4 cells + '+1'", !!fiveCard && fiveCard.querySelectorAll(".post-gallery .pg-cell").length === 4 && fiveCard.textContent.indexOf("+1") !== -1);
  // lightbox: click 2nd cell of the 3-photo gallery -> "2 / 3", Next -> "3 / 3", Prev -> "2 / 3"
  multiCard.querySelectorAll(".post-gallery .pg-cell")[1].click();
  await sleep(200);
  check("lightbox: opens on gallery cell with counter 2 / 3", !doc.getElementById("lightbox").classList.contains("hidden") && textOf(window, "lightboxCount") === "2 / 3" && doc.getElementById("lightboxImg").src.indexOf("m2.jpg") !== -1, textOf(window, "lightboxCount") + " " + doc.getElementById("lightboxImg").src);
  doc.getElementById("lightboxNext").click();
  await sleep(150);
  check("lightbox: Next -> 3 / 3 (m3)", textOf(window, "lightboxCount") === "3 / 3" && doc.getElementById("lightboxImg").src.indexOf("m3.jpg") !== -1);
  doc.getElementById("lightboxPrev").click();
  await sleep(150);
  check("lightbox: Prev -> 2 / 3 (m2)", textOf(window, "lightboxCount") === "2 / 3" && doc.getElementById("lightboxImg").src.indexOf("m2.jpg") !== -1);
  doc.getElementById("lightboxClose").click();
  await sleep(150);
  check("lightbox: closes", doc.getElementById("lightbox").classList.contains("hidden"));

  // pagination: Load more -> 20 cards, no duplicates; another click -> still 20, button hides
  doc.getElementById("feedMoreBtn").click();
  await sleep(800);
  check("feed: page 2 appends to 20 cards", feedCards(window).length === 20, "got " + feedCards(window).length);
  const ids2 = feedCards(window).map((c) => c.textContent);
  check("feed: no duplicate cards across pages", new Set(ids2).size === ids2.length);
  check("feed: page 2 reaches oldest post", feedText(window).indexOf("Old hot post") !== -1);
  doc.getElementById("feedMoreBtn").click();
  await sleep(800);
  check("feed: page 3 adds nothing, button hides", feedCards(window).length === 20 && doc.getElementById("feedMoreWrap").classList.contains("hidden"), feedCards(window).length + " cards");

  // Home tab: everyone public, friends-only of a friend visible, stranger's friends-only hidden
  doc.querySelector('#feedTabs [data-ftab="home"]').click();
  await sleep(800);
  check("feed: home tab active", doc.querySelector('#feedTabs [data-ftab="home"]').classList.contains("active"));
  check("feed: home shows stranger public post", feedText(window).indexOf("Stranger public") !== -1);
  check("feed: home shows friend's friends-only post", feedText(window).indexOf("Sakib friends-only") !== -1);
  check("feed: home page 1 has 10 cards", feedCards(window).length === 10, "got " + feedCards(window).length);
  doc.getElementById("feedMoreBtn").click();
  await sleep(800);
  check("feed: home page 2 totals 19 cards (stranger friends-only filtered)", feedCards(window).length === 19, "got " + feedCards(window).length);
  check("feed: stranger friends-only never appears", feedText(window).indexOf("Stranger friends-only") === -1);
  check("feed: home load more hides at end", doc.getElementById("feedMoreWrap").classList.contains("hidden"));

  // Friends tab: only Sakib's posts (9), incl. friends-only + page post
  doc.querySelector('#feedTabs [data-ftab="friends"]').click();
  await sleep(800);
  check("feed: friends tab has 9 cards", feedCards(window).length === 9, "got " + feedCards(window).length);
  check("feed: friends shows only Sakib", feedText(window).indexOf("Rahim post") === -1 && feedText(window).indexOf("Stranger") === -1 && feedText(window).indexOf("Sakib friends-only") !== -1);
  check("feed: friends load more hidden (single page)", doc.getElementById("feedMoreWrap").classList.contains("hidden"));

  // Trending tab: ranked by engagement, 8-day-old excluded
  doc.querySelector('#feedTabs [data-ftab="trending"]').click();
  await sleep(800);
  check("feed: trending ranks engagement first", feedText(window).indexOf("Sakib post 1") < feedText(window).indexOf("Stranger public") && feedText(window).indexOf("Stranger public") < feedText(window).indexOf("Rahim post 1"));
  check("feed: trending excludes 8-day-old hot post", feedText(window).indexOf("Old hot post") === -1);
  check("feed: trending excludes friends-only", feedText(window).indexOf("Sakib friends-only") === -1);
  check("feed: trending page 1 has 10 cards", feedCards(window).length === 10, "got " + feedCards(window).length);
  doc.getElementById("feedMoreBtn").click();
  await sleep(800);
  check("feed: trending page 2 totals 19 cards", feedCards(window).length === 19, "got " + feedCards(window).length);
  check("feed: trending load more hides at end", doc.getElementById("feedMoreWrap").classList.contains("hidden"));

  // Saved tab: saved posts in save order (newest save first)
  doc.querySelector('#feedTabs [data-ftab="saved"]').click();
  await sleep(800);
  check("feed: saved tab has 2 cards in save order", feedCards(window).length === 2 && feedText(window).indexOf("Stranger public") < feedText(window).indexOf("Rahim post 1"), "got " + feedCards(window).length);
  check("feed: saved load more hidden", doc.getElementById("feedMoreWrap").classList.contains("hidden"));

  // Edit post (existing feature): menu -> modal -> save updates + is_edited
  doc.querySelector('#feedTabs [data-ftab="following"]').click();
  await sleep(800);
  const editCard = feedCards(window).find((c) => c.textContent.indexOf("My post 2") !== -1);
  check("edit: my post card found on following page 1", !!editCard);
  editCard.querySelector(".post-menu-btn").click();
  await sleep(200);
  const editItem = Array.from(editCard.querySelectorAll(".post-menu-list button")).find((b) => b.textContent.indexOf("Edit post") !== -1);
  check("edit: menu has Edit post", !!editItem);
  editItem.click();
  await sleep(200);
  check("edit: modal opens with current text", !doc.getElementById("editPostModal").classList.contains("hidden") && doc.getElementById("editPostText").value === "My post 2");
  doc.getElementById("editPostText").value = "My post 2 (edited)";
  doc.getElementById("editPostForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(600);
  check("edit: posts update recorded with is_edited", updatedRows.some((r) => r.table === "posts" && r.row.content === "My post 2 (edited)" && r.row.is_edited === true));
  check("edit: modal closed + card repainted", doc.getElementById("editPostModal").classList.contains("hidden") && feedText(window).indexOf("My post 2 (edited)") !== -1);

  // Multi-photo composer: 3 files -> 3 thumbs, remove 1 -> 2 thumbs, submit
  doc.getElementById("composerPill").click();
  await sleep(400);
  check("composer: opens", !doc.getElementById("page-composer").classList.contains("hidden"));
  const f1 = new window.File(["a"], "a.png", { type: "image/png" });
  const f2 = new window.File(["b"], "b.png", { type: "image/png" });
  const f3 = new window.File(["c"], "c.png", { type: "image/png" });
  Object.defineProperty(doc.getElementById("ncPhotoFile"), "files", { value: [f1, f2, f3] });
  doc.getElementById("ncPhotoFile").dispatchEvent(new window.Event("change", { bubbles: true }));
  await sleep(300);
  check("composer: 3 photos -> 3 thumbs", doc.querySelectorAll("#ncPhotoThumbs .nc-thumb").length === 3, doc.querySelectorAll("#ncPhotoThumbs .nc-thumb").length + " thumbs");
  doc.querySelector("#ncPhotoThumbs .nc-thumb .nc-thumb-x").click();
  await sleep(200);
  check("composer: remove one thumb -> 2 thumbs", doc.querySelectorAll("#ncPhotoThumbs .nc-thumb").length === 2);
  doc.getElementById("ncText").value = "Probe gallery post";
  doc.getElementById("ncText").dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  doc.getElementById("composerPostBtn").click();
  await sleep(1200);
  const postIns = insertedRows.find((r) => r.table === "posts" && r.row.content === "Probe gallery post");
  check("composer: post insert carries first image_url", !!postIns && typeof postIns.row.image_url === "string" && postIns.row.image_url.indexOf("https://example.com/") === 0, postIns ? String(postIns.row.image_url) : "no insert");
  const imgIns = insertedRows.filter((r) => r.table === "post_images");
  check("composer: post_images insert has 2 rows (positions 0,1) for the new post", imgIns.length === 2 && imgIns[0].row.post_id === "p-new" && imgIns[0].row.position === 0 && imgIns[1].row.position === 1, imgIns.length + " inserts");
  check("composer: back on feed after post", !doc.getElementById("page-feed").classList.contains("hidden"));
  await sleep(600);
  const newCard = feedCards(window).find((c) => c.textContent.indexOf("Probe gallery post") !== -1);
  check("composer: new post is first in feed with 2-photo gallery", !!newCard && feedCards(window)[0] === newCard && newCard.querySelectorAll(".post-gallery .pg-cell").length === 2, newCard ? newCard.querySelectorAll(".pg-cell").length + " cells" : "card missing");

  check("no window errors at end", errors.length === 0, errors.slice(0, 2).join(" | "));
  console.log("\n" + (errors.length ? "RESULT: FAIL (" + errors.length + " errors)" : "RESULT: PASS"));
  process.exit(errors.length ? 1 : 0);
}

main().catch((e) => { console.error("probe crashed: " + (e && e.stack ? e.stack : e)); process.exit(1); });
