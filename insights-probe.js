#!/usr/bin/env node
/* DigitalSheba — Page insights probe (batch-3 item 27, v8.34).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots:
 *  - boot A (Smoke, admin of pg1): Insights tab visible; clicking it loads
 *    real rows only — followers 8 (3 new this week), views 17, likes 4;
 *    the followers SVG has 8 bars with values [0,0,0,1,0,1,2,3] (the 60-day
 *    follower falls outside the 8-week window); top posts list p1 (12 views,
 *    3 likes) then p2 (5 views, 1 like — authored by the OTHER admin Sakib,
 *    so the count must come from page_post_view_counts, not the own-only
 *    post_view_counts) then p3 (0/0); page_post_view_counts called once
 *    with p_page_id pg1; clicking the first top-post row opens #post/p1
 *  - boot B (Smoke, pg2 where Sakib is the admin): Insights tab hidden and
 *    page_post_view_counts never called for pg2
 *  - boot C (Smoke, admin of empty pg3): totals 0, both empty states shown,
 *    no chart bars
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=115, sw.js v115,
 * migration-v49 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node insights-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v49.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

let FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
let FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, role: "super_admin", created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
// follower-only profiles (never log in, just follow pg1)
const EXTRA = ["Tania Test", "Uma Test", "Xenia Test", "Vera Test", "Wendy Test", "Yusuf Test", "Zara Test", "Omar Test"].map((n, i) => ({
  id: "44444444-5555-6666-7777-88888888888" + i, name: n, username: n.toLowerCase().split(" ")[0] + "_test",
  email: n.toLowerCase().split(" ")[0] + "@test.local", avatar_url: null, cover_url: null, city: "Dhaka",
  bio: "", verified: false, show_active: true, created_at: new Date().toISOString(),
}));
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD, ...EXTRA];
const NOW = Date.now();
const H = 3600000, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

let FAKE_PAGES = [
  { id: "pg1", name: "Shahid Online Service", category: "Business", about: "Stationery and online services", avatar_url: null, cover_url: null, created_by: FAKE_USER.id, created_at: iso(NOW - 10 * D) },
  { id: "pg2", name: "Dhaka Food Lovers", category: "Community", about: "Food reviews around Dhaka", avatar_url: null, cover_url: null, created_by: OTHER.id, created_at: iso(NOW - 8 * D) },
  { id: "pg3", name: "Empty Page", category: "Music", about: "Nothing here yet", avatar_url: null, cover_url: null, created_by: FAKE_USER.id, created_at: iso(NOW - 5 * D) },
];
let FAKE_PAGE_ADMINS = [
  { id: "pa1", page_id: "pg1", user_id: FAKE_USER.id, created_at: iso(NOW - 10 * D) },
  { id: "pa4", page_id: "pg1", user_id: OTHER.id, created_at: iso(NOW - 9 * D) }, // Sakib: second admin of pg1
  { id: "pa2", page_id: "pg2", user_id: OTHER.id, created_at: iso(NOW - 8 * D) },
  { id: "pa3", page_id: "pg3", user_id: FAKE_USER.id, created_at: iso(NOW - 5 * D) },
];
let FAKE_PAGE_FOLLOWERS = [
  // pg1: 8 followers — 3 in the current 7-day bucket, 2 in the previous,
  // 1 two weeks back, 1 four weeks back, 1 sixty days back (outside window)
  { id: "pf1", page_id: "pg1", user_id: EXTRA[0].id, created_at: iso(NOW - 1 * H) },
  { id: "pf2", page_id: "pg1", user_id: EXTRA[1].id, created_at: iso(NOW - 2 * D) },
  { id: "pf3", page_id: "pg1", user_id: EXTRA[2].id, created_at: iso(NOW - 6 * D) },
  { id: "pf4", page_id: "pg1", user_id: EXTRA[3].id, created_at: iso(NOW - 8 * D) },
  { id: "pf5", page_id: "pg1", user_id: EXTRA[4].id, created_at: iso(NOW - 10 * D) },
  { id: "pf6", page_id: "pg1", user_id: EXTRA[5].id, created_at: iso(NOW - 15 * D) },
  { id: "pf7", page_id: "pg1", user_id: EXTRA[6].id, created_at: iso(NOW - 29 * D) },
  { id: "pf8", page_id: "pg1", user_id: EXTRA[7].id, created_at: iso(NOW - 60 * D) },
  { id: "pf9", page_id: "pg2", user_id: FAKE_USER.id, created_at: iso(NOW - 7 * D) },
];
function mkPost(id, userId, pageId, content, imageUrl, createdMs, likes) {
  return { id: id, user_id: userId, content: content, image_url: imageUrl || null, video_url: null,
    audio_url: null, audio_duration: null, created_at: iso(createdMs), visibility: "public",
    shared_post_id: null, is_edited: false, is_pinned: false, status: "published", scheduled_at: null,
    tagged: [], location: null, feeling: null, bg_color: null, is_poll: false,
    group_id: null, page_id: pageId || null,
    poll_options: [], poll_votes: [], anon_questions: null,
    profiles: { ...(profOf(userId) || {}) }, likes: likes || [], comments: [] };
}
function likeRow(uid) { return { user_id: uid, type: "like" }; }
let FAKE_POSTS = [
  mkPost("p1", FAKE_USER.id, "pg1", "Welcome to our shop!", null, NOW - 1 * H,
    [likeRow(OTHER.id), likeRow(THIRD.id), likeRow(EXTRA[0].id)]),
  mkPost("p2", OTHER.id, "pg1", "New notebooks just arrived", "https://example.com/photo1.jpg", NOW - 2 * H,
    [likeRow(FAKE_USER.id)]),
  mkPost("p3", FAKE_USER.id, "pg1", "Closed for Eid — see you soon", null, NOW - 3 * H, []),
];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];
const rpcCalls = [];
// view counts the page RPC returns (p3 has none → 0)
const PAGE_VIEW_COUNTS = [
  { post_id: "p1", view_count: 12 },
  { post_id: "p2", view_count: 5 },
];

function ilikeTerms(orStr) {
  if (!orStr) return [];
  const out = [];
  orStr.split(",").forEach((part) => {
    const m = part.match(/ilike\.%([^%]*)%/);
    if (m) out.push(m[1].toLowerCase());
  });
  return out;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._or = null; this._ilike = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; }
  ilike(c, pat) { this._ilike = { col: c, pat: pat }; return this; }
  is() { return this; } not() { return this; }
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
    const applyIn = (rows) => {
      if (!this._in) return rows;
      return rows.filter((r) => this._in.vals.indexOf(r[this._in.col]) !== -1);
    };
    const applyEqs = (rows) => rows.filter((r) => this._filters.every((f) => r[f[0]] === f[1]));
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "pages") data = FAKE_PAGES.find((p) => p.id === eqVal("id")) ? { ...FAKE_PAGES.find((p) => p.id === eqVal("id")) } : null;
      else if (this.table === "posts") data = FAKE_POSTS.find((p) => p.id === eqVal("id")) ? { ...FAKE_POSTS.find((p) => p.id === eqVal("id")) } : null;
      else data = null;
    } else if (this.table === "profiles") {
      data = ALL_PROFILES.map((p) => ({ ...p }));
      if (this._in && this._in.col === "id") data = data.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      if (this._or) {
        const terms = ilikeTerms(this._or);
        data = data.filter((p) => terms.some((t) => (p.name || "").toLowerCase().indexOf(t) !== -1 || (p.username || "").toLowerCase().indexOf(t) !== -1));
      }
    } else if (this.table === "pages") {
      data = applyIn(FAKE_PAGES.map((p) => ({ ...p })));
      data.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    } else if (this.table === "page_admins") {
      data = applyEqs(applyIn(FAKE_PAGE_ADMINS)).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
    } else if (this.table === "page_followers") {
      data = applyEqs(applyIn(FAKE_PAGE_FOLLOWERS)).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
    } else if (this.table === "likes") {
      data = [];
      FAKE_POSTS.forEach((p) => (p.likes || []).forEach((l) => data.push({ post_id: p.id, user_id: l.user_id })));
      data = applyIn(data);
    } else if (this.table === "posts") {
      data = FAKE_POSTS.map((p) => ({ ...p, profiles: { ...(p.profiles || {}) }, likes: p.likes || [], comments: p.comments || [], poll_options: p.poll_options || [], poll_votes: p.poll_votes || [] }));
      data = applyIn(data);
      data = applyEqs(data);
      if (this._ilike && this._ilike.col === "content") {
        const needle = this._ilike.pat.replace(/%/g, "").toLowerCase();
        data = data.filter((p) => (p.content || "").toLowerCase().indexOf(needle) !== -1);
      }
      data.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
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
async function rpcStub(fn, args) {
  rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
  if (fn === "page_post_view_counts") return { data: (args && args.p_page_id === "pg1") ? PAGE_VIEW_COUNTS.map((r) => ({ ...r })) : [], error: null };
  if (fn === "post_view_counts") return { data: [{ post_id: "p1", view_count: 12 }], error: null };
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
  const V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("?v= cache-buster in index.html", !!V && html.indexOf("styles.css?v=" + V) !== -1);
  check("sw.js CACHE_VERSION matches", swSrc.indexOf('"v' + V + '"') !== -1 && swSrc.indexOf("app.js?v=" + V) !== -1 && swSrc.indexOf("styles.css?v=" + V) !== -1);
  check("markup: Insights tab button + insights view ids",
    ["pageInsightsTabBtn", "pageViewInsights", "pgInsLoading", "pgInsBody", "pgInsFollowers",
     "pgInsNewWeek", "pgInsViews", "pgInsLikes", "pgInsFollowersChart", "pgInsFollowersEmpty",
     "pgInsTopPosts", "pgInsTopEmpty"].every((id) => html.indexOf('id="' + id + '"') !== -1) &&
    html.indexOf('data-ptab-view="insights"') !== -1);
  check("app.js has insights code",
    appSrc.indexOf("loadPageInsights") !== -1 && appSrc.indexOf("page_post_view_counts") !== -1 &&
    appSrc.indexOf("insightsWeekBuckets") !== -1 && appSrc.indexOf("insightsFollowersSvg") !== -1 &&
    appSrc.indexOf("insightsTopPostRow") !== -1 && appSrc.indexOf("postInsightsSnippet") !== -1 &&
    appSrc.indexOf("INSIGHTS_WEEKS") !== -1 && appSrc.indexOf("pageInsightsTabBtn") !== -1);
  check("i18n keys for insights (en+bn)",
    ["insights:", "page_insights:", "insights_total_followers:", "insights_new_this_week:",
     "insights_total_views:", "insights_total_likes:", "insights_followers_week:",
     "insights_top_posts:", "insights_no_followers:", "insights_no_posts:",
     "insights_loading:", "insights_failed:", "insights_likes_label:"].every(
      (k) => (appSrc.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length >= 2));
  check("CSS: insights rules (stats, chart, bars, rows)",
    css.indexOf(".ins-stats") !== -1 && css.indexOf(".ins-stat-num") !== -1 &&
    css.indexOf(".ins-svg") !== -1 && css.indexOf(".ins-bar") !== -1 &&
    css.indexOf(".ins-bar-likes") !== -1 && css.indexOf(".ins-post-row") !== -1 &&
    css.indexOf(".ins-chart-num") !== -1 && css.indexOf(".ins-chart-label") !== -1);
  check("migration-v49: page_post_view_counts RPC + admin gate",
    migSrc.indexOf("create or replace function public.page_post_view_counts(p_page_id uuid)") !== -1 &&
    migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("public.is_page_admin(p_page_id, auth.uid())") !== -1 &&
    migSrc.indexOf("public.is_admin(auth.uid())") !== -1 &&
    migSrc.indexOf("revoke all on function public.page_post_view_counts(uuid) from public;") !== -1 &&
    migSrc.indexOf("grant execute on function public.page_post_view_counts(uuid) to authenticated;") !== -1 &&
    migSrc.indexOf("p.page_id = p_page_id") !== -1);

  // ---------- boot A: Smoke, admin of pg1 ----------
  let window = await boot();
  let doc = window.document;
  rpcCalls.length = 0;
  await go(window, "page/pg1");
  check("A: page loads (name + counts)", textOf(window, "pageName").indexOf("Shahid Online Service") !== -1);
  check("A: Insights tab visible to admin", !doc.getElementById("pageInsightsTabBtn").classList.contains("hidden"));
  check("A: insights view hidden before opening the tab", doc.getElementById("pageViewInsights").classList.contains("hidden"));
  doc.querySelector('#pageTabs [data-ptab-view="insights"]').click();
  await sleep(700);
  check("A: insights view opens, loading done", !doc.getElementById("pageViewInsights").classList.contains("hidden") &&
    doc.getElementById("pgInsLoading").classList.contains("hidden") &&
    !doc.getElementById("pgInsBody").classList.contains("hidden"));
  check("A: summary totals from real rows (8 followers, 3 new, 17 views, 4 likes)",
    textOf(window, "pgInsFollowers").trim() === "8" &&
    textOf(window, "pgInsNewWeek").trim() === "3" &&
    textOf(window, "pgInsViews").trim() === "17" &&
    textOf(window, "pgInsLikes").trim() === "4");
  const chartNums = Array.from(doc.querySelectorAll("#pgInsFollowersChart .ins-chart-num")).map((el) => el.textContent.trim());
  check("A: followers chart has 8 weekly bars with values [0,0,0,1,0,1,2,3]",
    doc.querySelectorAll("#pgInsFollowersChart rect.ins-bar").length === 8 &&
    JSON.stringify(chartNums) === JSON.stringify(["0", "0", "0", "1", "0", "1", "2", "3"]),
    "got [" + chartNums.join(",") + "]");
  check("A: no followers-empty state when followers exist",
    doc.getElementById("pgInsFollowersEmpty").classList.contains("hidden"));
  check("A: page_post_view_counts called once for pg1",
    rpcCalls.filter((c) => c.fn === "page_post_view_counts" && c.args && c.args.p_page_id === "pg1").length === 1,
    "rpcCalls: " + JSON.stringify(rpcCalls));
  const rows = Array.from(doc.querySelectorAll("#pgInsTopPosts .ins-post-row"));
  check("A: top posts lists 3 rows", rows.length === 3);
  check("A: top post #1 is p1 (12 views, 3 likes)",
    rows[0] && rows[0].textContent.indexOf("Welcome to our shop!") !== -1 &&
    rows[0].textContent.indexOf("12") !== -1 && rows[0].textContent.indexOf("3") !== -1);
  check("A: top post #2 is p2 by the OTHER admin (5 views via page RPC, 1 like)",
    rows[1] && rows[1].textContent.indexOf("New notebooks just arrived") !== -1 &&
    rows[1].textContent.indexOf("5") !== -1 && rows[1].textContent.indexOf("1") !== -1);
  check("A: top post #3 is p3 (0 views, 0 likes)",
    rows[2] && rows[2].textContent.indexOf("Closed for Eid") !== -1 &&
    rows[2].textContent.indexOf("0") !== -1);
  check("A: top-post rows carry view + like SVG bars",
    rows.every((r) => r.querySelectorAll("svg.ins-post-bars rect.ins-bar").length === 1 &&
      r.querySelectorAll("svg.ins-post-bars rect.ins-bar-likes").length === 1));
  check("A: no top-posts empty state when posts exist",
    doc.getElementById("pgInsTopEmpty").classList.contains("hidden"));
  rows[0].click();
  await sleep(600);
  check("A: clicking a top post opens it", window.location.hash === "#post/p1", "hash=" + window.location.hash);

  // ---------- boot B: Smoke, pg2 (Sakib's page — not an admin) ----------
  window = await boot();
  doc = window.document;
  rpcCalls.length = 0;
  await go(window, "page/pg2");
  check("B: page loads (Sakib's page)", textOf(window, "pageName").indexOf("Dhaka Food Lovers") !== -1);
  check("B: Insights tab hidden for non-admin", doc.getElementById("pageInsightsTabBtn").classList.contains("hidden"));
  check("B: insights view stays hidden for non-admin", doc.getElementById("pageViewInsights").classList.contains("hidden"));
  check("B: page_post_view_counts never called for pg2",
    rpcCalls.filter((c) => c.fn === "page_post_view_counts").length === 0,
    "rpcCalls: " + JSON.stringify(rpcCalls));

  // ---------- boot C: Smoke, admin of empty pg3 ----------
  window = await boot();
  doc = window.document;
  await go(window, "page/pg3");
  check("C: Insights tab visible to admin of empty page", !doc.getElementById("pageInsightsTabBtn").classList.contains("hidden"));
  doc.querySelector('#pageTabs [data-ptab-view="insights"]').click();
  await sleep(700);
  check("C: empty page totals are 0",
    textOf(window, "pgInsFollowers").trim() === "0" &&
    textOf(window, "pgInsNewWeek").trim() === "0" &&
    textOf(window, "pgInsViews").trim() === "0" &&
    textOf(window, "pgInsLikes").trim() === "0");
  check("C: followers empty state shown, no chart bars",
    !doc.getElementById("pgInsFollowersEmpty").classList.contains("hidden") &&
    doc.querySelectorAll("#pgInsFollowersChart rect.ins-bar").length === 0);
  check("C: top-posts empty state shown, no rows",
    !doc.getElementById("pgInsTopEmpty").classList.contains("hidden") &&
    doc.querySelectorAll("#pgInsTopPosts .ins-post-row").length === 0);

  // ---------- finish ----------
  if (errors.length) {
    console.log("FAIL: " + errors.length + " error(s)");
    errors.slice(0, 20).forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("PASS: insights-probe all checks passed");
  process.exit(0);
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
