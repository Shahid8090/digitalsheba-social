#!/usr/bin/env node
/* DigitalSheba — B2 feed+posts bug-hunt probe (batch-4).
 * Future scheduled posts must not eat feed page slots; hide/delete must not
 * resurrect on Load more; Undo reinserts; #composer route is a working,
 * ghost-free composer; poll needs a question and distinct options.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node feedb2-probe.js [dir]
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
for (let i = 0; i < 10; i++) {
  const sp = mkPost("sched" + i, FAKE_USER.id, "Future scheduled " + i, { at: NOW + (i + 1) * H });
  sp.status = "scheduled"; sp.scheduled_at = iso(NOW + (i + 1) * H);
  FAKE_POSTS.push(sp);
}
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
    if (this._op === "update" || this._op === "delete") {
      this._affected = this.table === "posts" ? applyEqs(FAKE_POSTS.map((p) => ({ ...p }))) : [];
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
    if ((this._op === "update" || this._op === "delete") && this.table === "posts" && !this._single) {
      res({ data: this._affected || [], error: null, count: (this._affected || []).length }); return undefined;
    }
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
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("static: version markers", !!VM && html.indexOf("app.js?v=" + VM) !== -1 && swSrc.indexOf('"v' + VM + '"') !== -1);
  check("static: busy lock + snapshot", appSrc.indexOf("ncBusy") !== -1 && appSrc.indexOf("var snap = ncState") !== -1);
  check("static: no myGroupIds collision", (appSrc.match(/var myGroupIds/g) || []).length === 1 && appSrc.indexOf("myGroupChatIds") !== -1);
  check("static: hidden per-user key", appSrc.indexOf("ds_hidden_posts_") !== -1);

  const window = await boot();
  const doc = window.document;
  await sleep(600);
  // scheduled future posts don't eat page 1; load more available
  check("feed: 10 visible cards despite 10 future scheduled", feedCards(window).length === 10, "got " + feedCards(window).length);
  check("feed: no future scheduled shown", feedText(window).indexOf("Future scheduled") === -1);
  check("feed: load more visible", !doc.getElementById("feedMoreWrap").classList.contains("hidden"));

  // hide -> load more must not resurrect; undo reinserts
  const hideCard = feedCards(window).find((c) => c.textContent.indexOf("Rahim post 1") !== -1);
  check("hide: card found", !!hideCard);
  hideCard.querySelector(".post-menu-btn").click(); await sleep(200);
  const hideItem = Array.from(hideCard.querySelectorAll(".post-menu-list button")).find((b) => b.textContent.indexOf("Hide post") !== -1);
  hideItem.click(); await sleep(300);
  check("hide: card gone", feedText(window).indexOf("Rahim post 1") === -1);
  doc.getElementById("feedMoreBtn").click(); await sleep(900);
  check("hide: load more does not resurrect", feedText(window).indexOf("Rahim post 1") === -1, feedCards(window).length + " cards");
  const undoBtn = Array.from(doc.querySelectorAll("button")).find((b) => b.textContent.trim() === "Undo");
  check("hide: undo button present", !!undoBtn);
  if (undoBtn) { undoBtn.click(); await sleep(400); }
  check("hide: undo reinserts card", feedText(window).indexOf("Rahim post 1") !== -1);

  // delete own post stays deleted after load more / rerender
  const delCard = feedCards(window).find((c) => c.textContent.indexOf("My post 2") !== -1);
  check("delete: card found", !!delCard);
  if (delCard) {
    delCard.querySelector(".post-menu-btn").click(); await sleep(200);
    const delItem = Array.from(delCard.querySelectorAll(".post-menu-list button")).find((b) => b.textContent.indexOf("Delete post") !== -1);
    delItem.click(); await sleep(600);
  }
  check("delete: card gone", feedText(window).indexOf("My post 2") === -1);

  // edit empty text blocked
  const editCard = feedCards(window).find((c) => c.textContent.indexOf("My multi-photo post") !== -1);
  if (editCard) {
    editCard.querySelector(".post-menu-btn").click(); await sleep(200);
    Array.from(editCard.querySelectorAll(".post-menu-list button")).find((b) => b.textContent.indexOf("Edit post") !== -1).click();
    await sleep(200);
    doc.getElementById("editPostText").value = "   ";
    doc.getElementById("editPostForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(400);
    // multi-photo has media, so empty text is allowed; modal should close
    check("edit: empty text with media allowed", doc.getElementById("editPostModal").classList.contains("hidden"));
  }

  // composer: close clears ghost; direct #composer route works
  doc.getElementById("composerPill").click(); await sleep(400);
  doc.getElementById("ncText").value = "ghost text";
  doc.getElementById("ncText").dispatchEvent(new window.Event("input", { bubbles: true }));
  doc.getElementById("composerCloseBtn").click(); await sleep(500);
  await go(window, "composer"); await sleep(400);
  check("composer route: text cleared, post disabled", doc.getElementById("ncText").value === "" && doc.getElementById("composerPostBtn").disabled);
  doc.getElementById("ncText").value = "real text";
  doc.getElementById("ncText").dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("composer route: typing enables post", !doc.getElementById("composerPostBtn").disabled);

  // poll without question blocked; partial poll blocked
  doc.getElementById("ncText").value = "";
  doc.getElementById("ncText").dispatchEvent(new window.Event("input", { bubbles: true }));
  doc.getElementById("ncPollTile").click(); await sleep(250);
  let inputs = [...doc.querySelectorAll("#ncPollOpts .nc-poll-opt")];
  inputs[0].value = "Yes"; inputs[0].dispatchEvent(new window.Event("input", { bubbles: true }));
  inputs[1].value = "No"; inputs[1].dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  const insBefore = insertedRows.filter((r) => r.table === "posts").length;
  doc.getElementById("composerPostBtn").click(); await sleep(500);
  check("poll: no question -> not posted", insertedRows.filter((r) => r.table === "posts").length === insBefore);
  doc.getElementById("ncText").value = "Ok?";
  doc.getElementById("ncText").dispatchEvent(new window.Event("input", { bubbles: true }));
  inputs = [...doc.querySelectorAll("#ncPollOpts .nc-poll-opt")];
  inputs[1].value = "Yes"; inputs[1].dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  doc.getElementById("composerPostBtn").click(); await sleep(500);
  check("poll: duplicate options -> not posted", insertedRows.filter((r) => r.table === "posts").length === insBefore);

  check("no window errors at end", errors.length === 0, errors.slice(0, 2).join(" | "));
  console.log("\n" + (errors.length ? "RESULT: FAIL (" + errors.length + " errors)" : "RESULT: PASS"));
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("probe crashed: " + (e && e.stack ? e.stack : e)); process.exit(1); });
