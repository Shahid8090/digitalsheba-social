#!/usr/bin/env node
/* DigitalSheba — Photo albums probe (batch-3 item 21, v8.28).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - profile Photos tab: album grid above the "All photos" grid; own
 *    profile shows my albums (public + only_me) + a "New album" button;
 *    a private account I follow shows their public + friends albums but
 *    NOT their only_me album; a public non-friend shows public only;
 *    a private stranger shows the locked card, no albums
 *  - viewer: opens on card click (title + count + photos), photo click
 *    opens the lightbox with the album's photos; owner sees Add / Edit /
 *    Delete actions + per-photo cover (★) and remove (×) buttons;
 *    a non-owner sees no owner controls
 *  - cover: setting the 2nd photo as cover updates albums.cover_url;
 *    removing the cover photo moves the cover to the next item
 *  - add photos: picker lists my post photos (first image + post_images,
 *    deduped by URL); photos already in the album are disabled; adding
 *    inserts album_items rows (with post_id); adding nothing inserts
 *    nothing; the upload input exists (upload path is the shared
 *    uploadImageTo "albums" route, proven by item 1's probe)
 *  - edit: title + privacy update the albums row and repaint the viewer
 *  - delete: confirm -> albums row deleted, viewer closes, grid updates
 *  - create: empty title inserts nothing; a valid create inserts the
 *    album (cover = first picked photo) + one item per picked photo
 * The stub simulates the migration-v44 RLS only loosely (visibility is
 * enforced client-side by canViewAlbum, as in the real app); the unique
 * (album_id, image_url) constraint is enforced by the app's dedupe.
 * Also checks the static files (migration v44, markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node album-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v44.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v44.sql"), "utf8") : "";

const errors = [];
const jsErrors = []; // শুধু jsdom/window এরর — স্ট্যাটিক চেকের ব্যর্থতা এখানে নয়
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => { const m = "jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e)); errors.push(m); jsErrors.push(m); });
virtualConsole.on("error", (...a) => { const m = "console.error: " + a.map(String).join(" "); errors.push(m); jsErrors.push(m); });

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const NUSRAT = { id: "44444444-5555-6666-7777-888888888888", name: "Nusrat Jahan", username: "nusrat_test", email: "nusrat@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
let ALL_PROFILES = [ME, SAKIB, RAHIM, NUSRAT];
const FAKE_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
const NOW = Date.now();
const H = 3600 * 1000;
function post(id, user, img, hoursAgo) {
  return { id: id, user_id: user.id, content: "Post " + id, image_url: img, video_url: null, audio_url: null, audio_duration: null, created_at: new Date(NOW - hoursAgo * H).toISOString(), visibility: "public", shared_post_id: null, is_edited: false, is_pinned: false, status: "published", scheduled_at: null, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, poll_options: [], poll_votes: [], likes: [], comments: [], profiles: { id: user.id, name: user.name, username: user.username, avatar_url: user.avatar_url, verified: false, is_private: user.is_private } };
}
let FAKE_POSTS = [
  post("p1", ME, "https://example.com/p1a.jpg", 5),
  post("p2", ME, "https://example.com/p2a.jpg", 4),
];
let FAKE_POST_IMAGES = [
  { post_id: "p1", image_url: "https://example.com/p1b.jpg", position: 1 },
  { post_id: "p1", image_url: "https://example.com/p1c.jpg", position: 2 },
];
function album(id, user, title, privacy, cover, hoursAgo) {
  return { id: id, user_id: user.id, title: title, description: "", privacy: privacy, cover_url: cover, created_at: new Date(NOW - hoursAgo * H).toISOString() };
}
let FAKE_ALBUMS = [
  album("al-mine", ME, "Dhaka Trip", "public", "https://example.com/p1a.jpg", 4),
  album("al-mine-only", ME, "Family", "only_me", "https://example.com/p2a.jpg", 3),
  album("al-sakib", SAKIB, "Food", "public", "https://example.com/s1.jpg", 3),
  album("al-sakib-fr", SAKIB, "Close Friends", "friends", "https://example.com/s2.jpg", 2),
  album("al-sakib-only", SAKIB, "Secret", "only_me", "https://example.com/s3.jpg", 2),
  album("al-rahim", RAHIM, "Hidden", "public", "https://example.com/r1.jpg", 2),
  album("al-nusrat", NUSRAT, "Travel", "public", "https://example.com/n1.jpg", 2),
  album("al-nusrat-fr", NUSRAT, "Friends Only", "friends", "https://example.com/n2.jpg", 2),
];
function alItem(id, albumId, postId, url, hoursAgo) {
  return { id: id, album_id: albumId, post_id: postId, image_url: url, position: 0, created_at: new Date(NOW - hoursAgo * H).toISOString() };
}
let FAKE_ALBUM_ITEMS = [
  alItem("ai-1", "al-mine", "p1", "https://example.com/p1a.jpg", 4),
  alItem("ai-2", "al-mine", "p1", "https://example.com/p1b.jpg", 4),
  alItem("ai-3", "al-mine", "p2", "https://example.com/p2a.jpg", 4),
  alItem("ai-4", "al-mine-only", "p2", "https://example.com/p2a.jpg", 3),
  alItem("ai-5", "al-sakib", null, "https://example.com/s1.jpg", 3),
  alItem("ai-6", "al-sakib", null, "https://example.com/s1b.jpg", 3),
  alItem("ai-7", "al-sakib-fr", null, "https://example.com/s2.jpg", 2),
  alItem("ai-8", "al-sakib-only", null, "https://example.com/s3.jpg", 2),
  alItem("ai-9", "al-rahim", null, "https://example.com/r1.jpg", 2),
  alItem("ai-10", "al-nusrat", null, "https://example.com/n1.jpg", 2),
  alItem("ai-11", "al-nusrat-fr", null, "https://example.com/n2.jpg", 2),
];
let AL_SEQ = 100, AI_SEQ = 100;
const INSERTS = [];
const UPDATES = [];
const DELETES = [];
const CHANNELS = [];

function resetState() {
  ALL_PROFILES = [ME, SAKIB, RAHIM, NUSRAT].map((p) => ({ ...p }));
  FAKE_POSTS = [
    post("p1", ME, "https://example.com/p1a.jpg", 5),
    post("p2", ME, "https://example.com/p2a.jpg", 4),
  ];
  FAKE_POST_IMAGES = [
    { post_id: "p1", image_url: "https://example.com/p1b.jpg", position: 1 },
    { post_id: "p1", image_url: "https://example.com/p1c.jpg", position: 2 },
  ];
  FAKE_ALBUMS = [
    album("al-mine", ME, "Dhaka Trip", "public", "https://example.com/p1a.jpg", 4),
    album("al-mine-only", ME, "Family", "only_me", "https://example.com/p2a.jpg", 3),
    album("al-sakib", SAKIB, "Food", "public", "https://example.com/s1.jpg", 3),
    album("al-sakib-fr", SAKIB, "Close Friends", "friends", "https://example.com/s2.jpg", 2),
    album("al-sakib-only", SAKIB, "Secret", "only_me", "https://example.com/s3.jpg", 2),
    album("al-rahim", RAHIM, "Hidden", "public", "https://example.com/r1.jpg", 2),
    album("al-nusrat", NUSRAT, "Travel", "public", "https://example.com/n1.jpg", 2),
    album("al-nusrat-fr", NUSRAT, "Friends Only", "friends", "https://example.com/n2.jpg", 2),
  ];
  FAKE_ALBUM_ITEMS = [
    alItem("ai-1", "al-mine", "p1", "https://example.com/p1a.jpg", 4),
    alItem("ai-2", "al-mine", "p1", "https://example.com/p1b.jpg", 4),
    alItem("ai-3", "al-mine", "p2", "https://example.com/p2a.jpg", 4),
    alItem("ai-4", "al-mine-only", "p2", "https://example.com/p2a.jpg", 3),
    alItem("ai-5", "al-sakib", null, "https://example.com/s1.jpg", 3),
    alItem("ai-6", "al-sakib", null, "https://example.com/s1b.jpg", 3),
    alItem("ai-7", "al-sakib-fr", null, "https://example.com/s2.jpg", 2),
    alItem("ai-8", "al-sakib-only", null, "https://example.com/s3.jpg", 2),
    alItem("ai-9", "al-rahim", null, "https://example.com/r1.jpg", 2),
    alItem("ai-10", "al-nusrat", null, "https://example.com/n1.jpg", 2),
    alItem("ai-11", "al-nusrat-fr", null, "https://example.com/n2.jpg", 2),
  ];
  AL_SEQ = 100; AI_SEQ = 100;
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._order = null; this._deleted = false; this._insertedRow = null; this._updateRow = null; }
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
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    const r = Object.assign({}, row || {});
    if (this.table === "albums") { r.id = r.id || ("al-new-" + (AL_SEQ++)); r.created_at = r.created_at || new Date().toISOString(); FAKE_ALBUMS.push(r); this._insertedRow = r; }
    else if (this.table === "album_items") { r.id = r.id || ("ai-new-" + (AI_SEQ++)); r.created_at = r.created_at || new Date().toISOString(); FAKE_ALBUM_ITEMS.push(r); this._insertedRow = r; }
    INSERTS.push({ table: this.table, row: r });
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
    if (this._updateRow) {
      this._wasUpdate = true;
      UPDATES.push({ table: this.table, row: this._updateRow, eqs: Object.assign({}, this._eqs) });
      if (this.table === "albums") {
        FAKE_ALBUMS.forEach((a) => { if (!this._eqs.id || a.id === this._eqs.id) Object.assign(a, this._updateRow); });
      }
      this._updateRow = null;
    }
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
      if (this.table === "album_items") {
        for (let i = FAKE_ALBUM_ITEMS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_ALBUM_ITEMS[i].id === this._eqs.id) FAKE_ALBUM_ITEMS.splice(i, 1);
        }
      } else if (this.table === "albums") {
        for (let i = FAKE_ALBUMS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_ALBUMS[i].id === this._eqs.id) FAKE_ALBUMS.splice(i, 1);
        }
        for (let i = FAKE_ALBUM_ITEMS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_ALBUM_ITEMS[i].album_id === this._eqs.id) FAKE_ALBUM_ITEMS.splice(i, 1);
        }
      }
    }
    if (this._single && this._insertedRow) { res({ data: this._insertedRow, error: null }); return undefined; }
    if (this._deleted || this._wasUpdate) { res({ data: [{ id: this._eqs.id || "x" }], error: null }); return undefined; }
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
    } else if (this.table === "albums") {
      data = applyOrder(applyEqs(FAKE_ALBUMS.map((a) => ({ ...a }))));
    } else if (this.table === "album_items") {
      data = FAKE_ALBUM_ITEMS.map((x) => ({ ...x }));
      data = applyEqs(data);
      if (this._in) data = data.filter((x) => this._in.vals.indexOf(x[this._in.col]) !== -1);
      data = applyOrder(data);
    } else if (this.table === "friend_requests") {
      data = [{ id: "fr-1", sender_id: ME.id, receiver_id: SAKIB.id, status: "accepted", created_at: new Date(NOW - 30 * 24 * H).toISOString() }];
    } else if (this.table === "follows") {
      data = applyEqs([{ follower_id: ME.id, following_id: SAKIB.id }]);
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
function albumCards(doc) { return [...doc.querySelectorAll("#profileAlbums .album-card")]; }
function albumCardByName(doc, name) { return albumCards(doc).find((b) => b.textContent.indexOf(name) !== -1); }
function viewTiles(doc) { return [...doc.querySelectorAll("#albumViewGrid .album-view-item")]; }
function viewBtn(doc, label) { return [...doc.querySelectorAll("#albumViewActions .btn")].find((b) => b.textContent.indexOf(label) !== -1); }
async function openPhotosTab(doc) {
  const tab = [...doc.querySelectorAll("#profTabs .ptab")].find((b) => b.getAttribute("data-ptab-view") === "photos");
  tab.click();
  await sleep(300);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("profile albums section markup",
    html.indexOf('id="profileAlbumsWrap"') !== -1 && html.indexOf('id="profileAlbums"') !== -1 &&
    html.indexOf('id="albumNewBtn"') !== -1 && html.indexOf('id="profileAlbumsEmpty"') !== -1 &&
    html.indexOf('data-i18n="all_photos"') !== -1);
  check("album create modal markup",
    html.indexOf('id="albumCreateModal"') !== -1 && html.indexOf('id="albumCreateForm"') !== -1 &&
    html.indexOf('id="albumCreateTitle"') !== -1 && html.indexOf('id="albumCreateDesc"') !== -1 &&
    html.indexOf('id="albumCreatePrivacy"') !== -1 && html.indexOf('id="albumCreatePhotos"') !== -1 &&
    html.indexOf('id="albumCreateUpload"') !== -1 && html.indexOf('id="albumCreateUploadBtn"') !== -1 &&
    html.indexOf('id="albumCreateSubmit"') !== -1);
  check("album viewer modal markup",
    html.indexOf('id="albumModal"') !== -1 && html.indexOf('id="albumViewTitle"') !== -1 &&
    html.indexOf('id="albumViewMeta"') !== -1 && html.indexOf('id="albumViewGrid"') !== -1 &&
    html.indexOf('id="albumViewActions"') !== -1 && html.indexOf('id="albumViewAddBtn"') !== -1 &&
    html.indexOf('id="albumViewEditBtn"') !== -1 && html.indexOf('id="albumViewDeleteBtn"') !== -1);
  check("album add + edit modal markup",
    html.indexOf('id="albumAddModal"') !== -1 && html.indexOf('id="albumAddForm"') !== -1 &&
    html.indexOf('id="albumAddPhotos"') !== -1 && html.indexOf('id="albumAddUpload"') !== -1 &&
    html.indexOf('id="albumAddSubmit"') !== -1 &&
    html.indexOf('id="albumEditModal"') !== -1 && html.indexOf('id="albumEditForm"') !== -1 &&
    html.indexOf('id="albumEditTitle"') !== -1 && html.indexOf('id="albumEditPrivacy"') !== -1 &&
    html.indexOf('id="albumEditSubmit"') !== -1);
  check("app.js has albums code",
    appSrc.indexOf("canViewAlbumsOf") !== -1 && appSrc.indexOf("canViewAlbum") !== -1 &&
    appSrc.indexOf("fetchAlbums") !== -1 && appSrc.indexOf("loadAlbums") !== -1 &&
    appSrc.indexOf("renderAlbumsSection") !== -1 && appSrc.indexOf("openAlbumViewer") !== -1 &&
    appSrc.indexOf("paintAlbumViewer") !== -1 && appSrc.indexOf("removeAlbumItem") !== -1 &&
    appSrc.indexOf("setAlbumCover") !== -1 && appSrc.indexOf("deleteAlbum") !== -1 &&
    appSrc.indexOf("fetchMyPhotos") !== -1 && appSrc.indexOf("paintAlbumPicker") !== -1 &&
    appSrc.indexOf("submitAlbumCreate") !== -1 && appSrc.indexOf("submitAlbumAdd") !== -1 &&
    appSrc.indexOf("submitAlbumEdit") !== -1 && appSrc.indexOf("album_items") !== -1 &&
    appSrc.indexOf("loadAlbums(userId, p)") !== -1 &&
    appSrc.indexOf('uploadImageTo(files[i], "albums")') !== -1 &&
    appSrc.indexOf('"chat", "albums"') !== -1);
  check("i18n album keys (en+bn)",
    appSrc.indexOf('albums: "Albums"') !== -1 && appSrc.indexOf('albums: "অ্যালবাম"') !== -1 &&
    appSrc.indexOf('create_album: "Create album"') !== -1 && appSrc.indexOf('create_album: "অ্যালবাম তৈরি করুন"') !== -1 &&
    appSrc.indexOf('album_created: "Album created"') !== -1 &&
    appSrc.indexOf('album_deleted: "Album deleted"') !== -1 &&
    appSrc.indexOf('already_in_album: "That photo is already in this album"') !== -1 &&
    appSrc.indexOf('set_as_cover: "Set as cover"') !== -1 &&
    appSrc.indexOf('confirm_delete_album: "Delete this album? The photos themselves will stay."') !== -1 &&
    appSrc.indexOf('photos_count: "{n} photos"') !== -1);
  check("CSS: album grid/card/cover/meta/viewer/picker",
    css.indexOf(".album-grid") !== -1 && css.indexOf(".album-card") !== -1 && css.indexOf(".album-cover") !== -1 &&
    css.indexOf(".album-meta") !== -1 && css.indexOf(".album-title") !== -1 && css.indexOf(".album-sub") !== -1 &&
    css.indexOf(".album-view-grid") !== -1 && css.indexOf(".album-view-item") !== -1 &&
    css.indexOf(".album-item-btn") !== -1 && css.indexOf(".album-picker-list") !== -1 &&
    css.indexOf(".album-pick-row") !== -1 && css.indexOf(".album-pick-thumb") !== -1 &&
    css.indexOf(".album-upload-row") !== -1 && css.indexOf(".albums-head") !== -1);
  check("migration-v44.sql: tables + unique + RLS + privacy",
    migration.indexOf("create table if not exists public.albums") !== -1 &&
    migration.indexOf("create table if not exists public.album_items") !== -1 &&
    migration.indexOf("album_items_one_photo") !== -1 &&
    migration.indexOf("check (char_length(title) between 1 and 60)") !== -1 &&
    migration.indexOf("on delete set null") !== -1 &&
    migration.indexOf("albums_select_visible") !== -1 &&
    migration.indexOf("albums_insert_own") !== -1 &&
    migration.indexOf("albums_update_own") !== -1 &&
    migration.indexOf("albums_delete_own_or_admin") !== -1 &&
    migration.indexOf("album_items_select_visible") !== -1 &&
    migration.indexOf("album_items_insert_own") !== -1 &&
    migration.indexOf("album_items_delete_own") !== -1 &&
    migration.indexOf("privacy = 'friends'") !== -1 &&
    migration.indexOf("policyname") !== -1);

  // ---------- boot A: own profile ----------
  resetState();
  const w = await boot();
  const doc = w.document;
  check("boot A: no window errors", jsErrors.length === 0, jsErrors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  await gotoProfile(w, ME.id);
  await openPhotosTab(doc);
  check("own profile: albums wrap visible with 2 album cards + New button",
    !doc.getElementById("profileAlbumsWrap").classList.contains("hidden") && albumCards(doc).length === 2 &&
    !doc.getElementById("albumNewBtn").classList.contains("hidden"),
    "cards=" + albumCards(doc).length + " text=" + albumCards(doc).map((b) => b.textContent.trim()).join("|"));
  check("own profile: Dhaka Trip + Family cards present",
    !!albumCardByName(doc, "Dhaka Trip") && !!albumCardByName(doc, "Family"));
  check("own profile: All photos grid shows my 3 post photos (multi-image flattened, B10)",
    doc.querySelectorAll("#profilePhotos .gallery-item").length === 3,
    "items=" + doc.querySelectorAll("#profilePhotos .gallery-item").length);

  // ---------- viewer: Dhaka Trip, 3 photos ----------
  albumCardByName(doc, "Dhaka Trip").click();
  await sleep(700);
  const viewer = doc.getElementById("albumModal");
  check("album viewer opens", !viewer.classList.contains("hidden"));
  check("viewer title + meta (3 photos)",
    doc.getElementById("albumViewTitle").textContent === "Dhaka Trip" &&
    doc.getElementById("albumViewMeta").textContent.indexOf("3 photos") !== -1,
    JSON.stringify(doc.getElementById("albumViewMeta").textContent));
  check("viewer shows 3 photo tiles", viewTiles(doc).length === 3, "tiles=" + viewTiles(doc).length);
  check("owner actions visible (Add / Edit / Delete)",
    !doc.getElementById("albumViewActions").classList.contains("hidden") &&
    !!viewBtn(doc, "Add photos") && !!viewBtn(doc, "Edit album") && !!viewBtn(doc, "Delete album"));
  check("owner tile buttons present (cover + remove)",
    doc.querySelectorAll("#albumViewGrid .album-item-cover").length === 3 &&
    doc.querySelectorAll("#albumViewGrid .album-item-remove").length === 3);

  // photo click -> lightbox
  viewTiles(doc)[0].querySelector("img").click();
  await sleep(500);
  check("photo click opens lightbox with the photo",
    !doc.getElementById("lightbox").classList.contains("hidden") &&
    doc.getElementById("lightboxImg").getAttribute("src") === "https://example.com/p1a.jpg",
    doc.getElementById("lightboxImg").getAttribute("src"));
  doc.getElementById("lightbox").click();
  await sleep(400);

  // set cover: 2nd photo (p1b) becomes the cover
  const updBefore = UPDATES.filter((x) => x.table === "albums").length;
  viewTiles(doc)[1].querySelector(".album-item-cover").click();
  await sleep(700);
  const myUpds = UPDATES.filter((x) => x.table === "albums");
  check("set cover updates albums.cover_url to p1b",
    myUpds.length === updBefore + 1 && myUpds[myUpds.length - 1].row.cover_url === "https://example.com/p1b.jpg",
    JSON.stringify(myUpds[myUpds.length - 1]));

  // remove a non-cover photo (p1a, ai-1) -> cover stays p1b
  const delBefore = DELETES.filter((x) => x.table === "album_items").length;
  viewTiles(doc)[0].querySelector(".album-item-remove").click();
  await sleep(700);
  const myDels = DELETES.filter((x) => x.table === "album_items");
  check("remove deletes the first item (ai-1)",
    myDels.length === delBefore + 1 && myDels[myDels.length - 1].eqs.id === "ai-1",
    JSON.stringify(myDels[myDels.length - 1]));
  check("viewer now shows 2 tiles, cover still p1b (no extra cover update)",
    viewTiles(doc).length === 2 &&
    UPDATES.filter((x) => x.table === "albums").length === updBefore + 1,
    "tiles=" + viewTiles(doc).length);

  // remove the cover photo (p1b) -> cover moves to next item (p2a)
  viewTiles(doc)[0].querySelector(".album-item-remove").click();
  await sleep(700);
  const myUpds2 = UPDATES.filter((x) => x.table === "albums");
  check("removing the cover moves it to the next photo (p2a)",
    myUpds2.length === updBefore + 2 && myUpds2[myUpds2.length - 1].row.cover_url === "https://example.com/p2a.jpg",
    JSON.stringify(myUpds2[myUpds2.length - 1]));
  check("viewer now shows 1 tile", viewTiles(doc).length === 1, "tiles=" + viewTiles(doc).length);

  // ---------- add photos: picker lists my 4 photos, 2 already in ----------
  viewBtn(doc, "Add photos").click();
  await sleep(900);
  const addModal = doc.getElementById("albumAddModal");
  check("add-photos modal opens", !addModal.classList.contains("hidden"));
  const pickRows = [...doc.querySelectorAll("#albumAddPhotos .album-pick-row")];
  check("picker lists my 4 photos (p1a/p2a/p1b/p1c)",
    pickRows.length === 4, "rows=" + pickRows.length);
  const disabledRows = pickRows.filter((r) => r.querySelector("input").disabled);
  check("photo already in the album (p2a) is disabled+checked",
    disabledRows.length === 1 && disabledRows[0].querySelector("input").value === "https://example.com/p2a.jpg",
    "disabled=" + disabledRows.length);
  // add p1a back (it was removed above)
  pickRows.find((r) => r.querySelector("input").value === "https://example.com/p1a.jpg").querySelector("input").checked = true;
  const aiBefore = INSERTS.filter((x) => x.table === "album_items").length;
  doc.getElementById("albumAddForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1000);
  const aiIns = INSERTS.filter((x) => x.table === "album_items");
  check("add inserts one album_items row (p1a, post p1)",
    aiIns.length === aiBefore + 1 && aiIns[aiIns.length - 1].row.image_url === "https://example.com/p1a.jpg" &&
    aiIns[aiIns.length - 1].row.post_id === "p1" && aiIns[aiIns.length - 1].row.album_id === "al-mine",
    JSON.stringify(aiIns[aiIns.length - 1]));
  check("add modal closes after submit", addModal.classList.contains("hidden"));
  check("viewer now shows 2 tiles again", viewTiles(doc).length === 2, "tiles=" + viewTiles(doc).length);

  // add again with nothing new checked -> no insert
  viewBtn(doc, "Add photos").click();
  await sleep(900);
  const aiBefore2 = INSERTS.filter((x) => x.table === "album_items").length;
  doc.getElementById("albumAddForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  check("add with nothing new inserts nothing",
    INSERTS.filter((x) => x.table === "album_items").length === aiBefore2);
  doc.getElementById("albumAddClose").click();
  await sleep(400);
  check("add modal closes via close button", addModal.classList.contains("hidden"));

  // ---------- edit: title + privacy ----------
  viewBtn(doc, "Edit album").click();
  await sleep(500);
  const editModal = doc.getElementById("albumEditModal");
  check("edit modal opens with current title", !editModal.classList.contains("hidden") &&
    doc.getElementById("albumEditTitle").value === "Dhaka Trip");
  doc.getElementById("albumEditTitle").value = "Dhaka Trip 2";
  doc.getElementById("albumEditPrivacy").value = "friends";
  const updBefore2 = UPDATES.filter((x) => x.table === "albums").length;
  doc.getElementById("albumEditForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  const myUpds3 = UPDATES.filter((x) => x.table === "albums");
  check("edit updates title + privacy",
    myUpds3.length === updBefore2 + 1 && myUpds3[myUpds3.length - 1].row.title === "Dhaka Trip 2" &&
    myUpds3[myUpds3.length - 1].row.privacy === "friends",
    JSON.stringify(myUpds3[myUpds3.length - 1]));
  check("edit modal closes + viewer title updated",
    editModal.classList.contains("hidden") && doc.getElementById("albumViewTitle").textContent === "Dhaka Trip 2");

  // ---------- delete album ----------
  const alDelBefore = DELETES.filter((x) => x.table === "albums").length;
  viewBtn(doc, "Delete album").click();
  await sleep(900);
  const alDels = DELETES.filter((x) => x.table === "albums");
  check("delete removes the album row",
    alDels.length === alDelBefore + 1 && alDels[alDels.length - 1].eqs.id === "al-mine",
    JSON.stringify(alDels[alDels.length - 1]));
  check("viewer closes after delete", viewer.classList.contains("hidden"));
  check("grid now shows only the Family album",
    albumCards(doc).length === 1 && !!albumCardByName(doc, "Family"),
    "cards=" + albumCards(doc).length);

  // ---------- create: empty title inserts nothing, valid create works ----------
  doc.getElementById("albumNewBtn").click();
  await sleep(900);
  const createModal = doc.getElementById("albumCreateModal");
  check("create modal opens", !createModal.classList.contains("hidden"));
  const createRows = [...doc.querySelectorAll("#albumCreatePhotos .album-pick-row")];
  check("create picker lists my 4 photos", createRows.length === 4, "rows=" + createRows.length);
  const alBefore = INSERTS.filter((x) => x.table === "albums").length;
  doc.getElementById("albumCreateForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  check("empty title inserts no album",
    INSERTS.filter((x) => x.table === "albums").length === alBefore);
  check("create modal stays open on empty title", !createModal.classList.contains("hidden"));
  doc.getElementById("albumCreateTitle").value = "New Album";
  createRows.find((r) => r.querySelector("input").value === "https://example.com/p2a.jpg").querySelector("input").checked = true;
  createRows.find((r) => r.querySelector("input").value === "https://example.com/p1c.jpg").querySelector("input").checked = true;
  const aiBefore3 = INSERTS.filter((x) => x.table === "album_items").length;
  doc.getElementById("albumCreateForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1000);
  const alIns = INSERTS.filter((x) => x.table === "albums");
  const aiIns2 = INSERTS.filter((x) => x.table === "album_items");
  check("create inserts one album (cover = first picked photo p2a)",
    alIns.length === alBefore + 1 && alIns[alIns.length - 1].row.title === "New Album" &&
    alIns[alIns.length - 1].row.cover_url === "https://example.com/p2a.jpg" &&
    alIns[alIns.length - 1].row.user_id === ME.id,
    JSON.stringify(alIns[alIns.length - 1]));
  check("create inserts one item per picked photo (2)",
    aiIns2.length === aiBefore3 + 2 &&
    aiIns2[aiIns2.length - 2].row.image_url === "https://example.com/p2a.jpg" &&
    aiIns2[aiIns2.length - 1].row.image_url === "https://example.com/p1c.jpg" &&
    aiIns2[aiIns2.length - 1].row.post_id === "p1",
    JSON.stringify(aiIns2.slice(-2)));
  check("create modal closes after submit", createModal.classList.contains("hidden"));
  check("grid now shows Family + New Album",
    albumCards(doc).length === 2 && !!albumCardByName(doc, "New Album"),
    "cards=" + albumCards(doc).length);

  // ---------- boot B: Sakib's profile (private, I follow + friend) ----------
  await gotoProfile(w, SAKIB.id);
  check("Sakib profile: not locked (I follow)", doc.getElementById("profLocked").classList.contains("hidden"));
  await openPhotosTab(doc);
  check("Sakib profile: public + friends albums shown, only_me hidden",
    albumCards(doc).length === 2 && !!albumCardByName(doc, "Food") &&
    !!albumCardByName(doc, "Close Friends") && !albumCardByName(doc, "Secret"),
    "cards=" + albumCards(doc).map((b) => b.textContent.trim()).join("|"));
  check("Sakib profile: no New album button",
    doc.getElementById("albumNewBtn").classList.contains("hidden"));
  albumCardByName(doc, "Food").click();
  await sleep(700);
  check("Sakib viewer: 2 photos, no owner actions, no tile buttons",
    !viewer.classList.contains("hidden") && viewTiles(doc).length === 2 &&
    doc.getElementById("albumViewActions").classList.contains("hidden") &&
    doc.querySelectorAll("#albumViewGrid .album-item-cover").length === 0 &&
    doc.querySelectorAll("#albumViewGrid .album-item-remove").length === 0,
    "tiles=" + viewTiles(doc).length);
  doc.getElementById("albumViewClose").click();
  await sleep(400);
  check("viewer closes via close button", viewer.classList.contains("hidden"));

  // ---------- boot C: Nusrat's profile (public, not a friend) ----------
  await gotoProfile(w, NUSRAT.id);
  await openPhotosTab(doc);
  check("Nusrat profile: public album shown, friends album hidden",
    albumCards(doc).length === 1 && !!albumCardByName(doc, "Travel") && !albumCardByName(doc, "Friends Only"),
    "cards=" + albumCards(doc).map((b) => b.textContent.trim()).join("|"));

  // ---------- boot D: Rahim's profile (private, stranger) ----------
  await gotoProfile(w, RAHIM.id);
  check("Rahim profile: locked card shown",
    !doc.getElementById("profLocked").classList.contains("hidden"));
  check("Rahim profile: albums wrap hidden",
    doc.getElementById("profileAlbumsWrap").classList.contains("hidden"));

  // ---------- report ----------
  console.log("=== ALBUM PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
