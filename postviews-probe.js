#!/usr/bin/env node
/* DigitalSheba — Post view count functional probe (batch-3 item 24, v8.31).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - rendering a post card logs ONE post_views upsert per other-author post
 *    (viewer=me, post=them, view_day=today UTC, onConflict
 *    viewer_id,post_id,view_day) — never for my own posts
 *  - my own post shows "👁 N views" in its stats row (count from the
 *    post_view_counts RPC); other people's posts show no view stat
 *  - the stats row stays visible on a zero-like/zero-comment own post
 *    purely because it has views
 *  - opening the single-post page logs another upsert for the same
 *    viewer/post/day (the DB dedupes it to one row — same as profile views)
 * Also checks the static files (migration v46, view-stat markup, CSS).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node postviews-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v46.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v46.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER];
const NOW = Date.now();
function mkPost(id, author, content, comments) {
  return {
    id, user_id: author.id, content, image_url: null, video_url: null,
    audio_url: null, audio_duration: null,
    created_at: new Date(NOW - 3600000).toISOString(), visibility: "public",
    shared_post_id: null, is_edited: false, is_pinned: false,
    status: "published", scheduled_at: null,
    tagged: [], location: null, feeling: null, bg_color: null, is_poll: false,
    group_id: null, page_id: null,
    poll_options: [], poll_votes: [], profiles: { ...author }, likes: [],
    comments: (comments || []).map((c) => ({ id: c })),
  };
}
const MY_POST = mkPost("post-mine", FAKE_PROFILE, "My post with views", []);
const SAKIB_POST = mkPost("post-sakib", OTHER, "Sakib's post", ["c1"]);
const POSTS = [SAKIB_POST, MY_POST];
// post_view_counts RPC: my post has 3 view-days, Sakib's post is never
// counted for me (the RPC only returns my own posts' counts).
const VIEW_COUNTS = [{ post_id: "post-mine", view_count: 3 }];
const UPSERTS = []; // every sb upsert: { table, row, opts }
const RPC_CALLS = []; // every sb rpc: { fn, args }

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._inserted = false; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._inserted = true; return this; }
  update() { return this; } delete() { return this; }
  upsert(row, opts) { UPSERTS.push({ table: this.table, row: row || null, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "posts") {
        data = POSTS.find((p) => p.id === this._eqs.id) || null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      // enrichPosts share-count query asks for shared_post_id in (...) — none shared
      if (this._in && this._in.col === "shared_post_id") data = [];
      else if (this._eqs.id) data = POSTS.filter((p) => p.id === this._eqs.id);
      else data = POSTS.map((p) => ({ ...p }));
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
  rpc: async (fn, args) => {
    RPC_CALLS.push({ fn, args: args || null });
    if (fn === "post_view_counts") return { data: VIEW_COUNTS.map((v) => ({ ...v })), error: null };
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

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM=(html.match(/styles\.css\?v=(\d+)/)||[])[1]; check("cache-buster in index.html", !!VM && html.indexOf("app.js?v="+VM)!==-1);
  check("app.js has post-view code", appSrc.indexOf("logPostView") !== -1 && appSrc.indexOf("post_view_counts") !== -1 &&
    appSrc.indexOf("post_views") !== -1 && appSrc.indexOf('onConflict: "viewer_id,post_id,view_day"') !== -1 &&
    appSrc.indexOf("paintViewStat") !== -1 && appSrc.indexOf('data-view-stat') !== -1);
  check("i18n keys for views (en+bn)", appSrc.indexOf('post_views: "views"') !== -1 && appSrc.indexOf('post_views: "ভিউ"') !== -1);
  check("migration-v46.sql: post_views table + per-day unique + RLS + counts RPC",
    migration.indexOf("post_views") !== -1 &&
    migration.indexOf("post_views_unique_day") !== -1 &&
    migration.indexOf("viewer_id, post_id, view_day") !== -1 &&
    migration.indexOf("post_views_select_own_or_author") !== -1 &&
    migration.indexOf("post_views_insert_own") !== -1 &&
    migration.indexOf("post_views_update_own") !== -1 &&
    migration.indexOf("enable row level security") !== -1 &&
    migration.indexOf("post_view_counts") !== -1 &&
    migration.indexOf("security definer") !== -1 &&
    migration.indexOf("on delete cascade") !== -1);
  check("CSS: .post-view-stat rule present", css.indexOf(".post-view-stat") !== -1);

  // ---------- boot + feed renders both posts ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  const cards = [...doc.querySelectorAll('[data-post-id]')];
  check("feed: 2 post cards rendered", cards.length === 2, "cards=" + cards.length);
  const myCard = doc.querySelector('[data-post-id="post-mine"]');
  const sakibCard = doc.querySelector('[data-post-id="post-sakib"]');
  check("feed: my card present", !!myCard);
  check("feed: sakib card present", !!sakibCard);

  const todayUTC = new Date().toISOString().slice(0, 10);
  const viewUpserts = UPSERTS.filter((x) => x.table === "post_views");
  check("feed: exactly one post_views upsert (Sakib's post only)", viewUpserts.length === 1,
    JSON.stringify(UPSERTS.map((x) => x.table)));
  if (viewUpserts.length === 1) {
    const row = viewUpserts[0].row;
    check("upsert: viewer is me", row.viewer_id === FAKE_USER.id, JSON.stringify(row));
    check("upsert: post is Sakib's", row.post_id === "post-sakib", JSON.stringify(row));
    check("upsert: view_day is today (UTC)", row.view_day === todayUTC, JSON.stringify(row));
    check("upsert: viewed_at is a timestamp", typeof row.viewed_at === "string" && row.viewed_at.indexOf("T") !== -1, JSON.stringify(row));
    check("upsert: onConflict is the per-day key", viewUpserts[0].opts && viewUpserts[0].opts.onConflict === "viewer_id,post_id,view_day", JSON.stringify(viewUpserts[0].opts));
  }
  const rpcCalls = RPC_CALLS.filter((x) => x.fn === "post_view_counts");
  check("feed: post_view_counts RPC called for my post", rpcCalls.length >= 1 &&
    rpcCalls[0].args && rpcCalls[0].args.p_post_ids && rpcCalls[0].args.p_post_ids.indexOf("post-mine") !== -1,
    JSON.stringify(rpcCalls));

  if (myCard) {
    const vs = myCard.querySelector("[data-view-stat]");
    check("my post: view stat element exists", !!vs);
    check("my post: view stat visible with 3 views", !!vs && !vs.classList.contains("hidden") &&
      vs.textContent.indexOf("3") !== -1 && vs.textContent.indexOf("views") !== -1,
      vs ? JSON.stringify(vs.textContent) : "no element");
    const stats = myCard.querySelector("[data-stats]");
    check("my post: stats row visible (views keep it open, 0 likes/comments)", !!stats && !stats.classList.contains("hidden"));
  }
  if (sakibCard) {
    const vs = sakibCard.querySelector("[data-view-stat]");
    check("sakib post: view stat hidden (not my post)", !!vs && vs.classList.contains("hidden"));
  }

  // ---------- single-post page: another upsert for the same viewer/post/day ----------
  w.location.hash = "#post/post-sakib";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  const singleCard = doc.querySelector('[data-post-id="post-sakib"]');
  check("single post: card rendered", !!singleCard);
  const viewUpserts2 = UPSERTS.filter((x) => x.table === "post_views");
  check("single post: second upsert for the same viewer/post/day (DB dedupes)", viewUpserts2.length === 2,
    "upserts=" + viewUpserts2.length);
  if (viewUpserts2.length === 2) {
    check("single post: second upsert is the same row", viewUpserts2[1].row.viewer_id === FAKE_USER.id &&
      viewUpserts2[1].row.post_id === "post-sakib" && viewUpserts2[1].row.view_day === todayUTC,
      JSON.stringify(viewUpserts2[1].row));
  }

  // ---------- own single post: no new upsert, view stat still shown ----------
  w.location.hash = "#post/post-mine";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  const mySingle = doc.querySelector('[data-post-id="post-mine"]');
  check("own single post: card rendered", !!mySingle);
  check("own single post: still only 2 post_views upserts (mine never logged)",
    UPSERTS.filter((x) => x.table === "post_views").length === 2,
    "upserts=" + UPSERTS.filter((x) => x.table === "post_views").length);
  if (mySingle) {
    const vs = mySingle.querySelector("[data-view-stat]");
    check("own single post: view stat visible with 3 views", !!vs && !vs.classList.contains("hidden") &&
      vs.textContent.indexOf("3") !== -1 && vs.textContent.indexOf("views") !== -1,
      vs ? JSON.stringify(vs.textContent) : "no element");
  }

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
