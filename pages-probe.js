#!/usr/bin/env node
/* DigitalSheba — Pages functional probe (batch-2 item 11, v8.2).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - #pages lists Your pages / Pages you follow / Discover pages separately
 *  - followed pages' posts appear in the feed (author shown as the page)
 *  - global search (People page) shows a Pages section for matching pages
 *  - create page (with avatar via the shared uploadImage helper) makes the
 *    creator an admin and opens the new page
 *  - post as the page: composer chip, insert carries page_id + public
 *    visibility, the card shows the page as author with a "Page" marker
 *  - follow/unfollow a page (insert/delete + 'follow' notification to the
 *    page admins with detail 'page'); counts follow
 *  - edit page (name) as admin; add/remove page admin (creator only)
 *  - delete page by its creator (FK-safe: posts, followers, admins, page)
 *  - Admin Panel Pages tab lists pages and deletes any page
 * Also checks the static files (markup, i18n en+bn, ?v=83, sw.js v83,
 * migration-v20 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node pages-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v20.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, role: "super_admin", created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const H = 3600000, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

let FAKE_PAGES = [
  { id: "pg1", name: "Shahid Online Service", category: "Business", about: "Stationery and online services", avatar_url: null, cover_url: null, created_by: FAKE_USER.id, created_at: iso(NOW - 10 * D) },
  { id: "pg2", name: "Dhaka Food Lovers", category: "Community", about: "Food reviews around Dhaka", avatar_url: null, cover_url: null, created_by: OTHER.id, created_at: iso(NOW - 8 * D) },
  { id: "pg3", name: "Music Vibes", category: "Music", about: "Lofi and chill", avatar_url: null, cover_url: null, created_by: THIRD.id, created_at: iso(NOW - 5 * D) },
];
let FAKE_PAGE_ADMINS = [
  { id: "pa1", page_id: "pg1", user_id: FAKE_USER.id, created_at: iso(NOW - 10 * D) },
  { id: "pa2", page_id: "pg2", user_id: OTHER.id, created_at: iso(NOW - 8 * D) },
  { id: "pa3", page_id: "pg3", user_id: THIRD.id, created_at: iso(NOW - 5 * D) },
];
let FAKE_PAGE_FOLLOWERS = [
  { id: "pf1", page_id: "pg1", user_id: OTHER.id, created_at: iso(NOW - 9 * D) },
  { id: "pf2", page_id: "pg1", user_id: THIRD.id, created_at: iso(NOW - 9 * D) },
  { id: "pf3", page_id: "pg2", user_id: FAKE_USER.id, created_at: iso(NOW - 7 * D) },
];
function mkPost(id, userId, pageId, content, imageUrl, createdMs) {
  return { id: id, user_id: userId, content: content, image_url: imageUrl || null, video_url: null,
    created_at: iso(createdMs), visibility: "public", shared_post_id: null, is_edited: false,
    tagged: [], location: null, feeling: null, bg_color: null, is_poll: false,
    group_id: null, page_id: pageId || null,
    poll_options: [], poll_votes: [],
    profiles: { ...(profOf(userId) || {}) }, likes: [], comments: [] };
}
let FAKE_POSTS = [
  mkPost("p1", FAKE_USER.id, "pg1", "Welcome to our shop!", null, NOW - 1 * H),
  mkPost("p2", FAKE_USER.id, "pg1", "New notebooks just arrived", "https://example.com/photo1.jpg", NOW - 2 * H),
  mkPost("p3", OTHER.id, "pg2", "Best biryani in town", null, NOW - 3 * H),
  mkPost("p4", OTHER.id, null, "Just a personal post", null, NOW - 4 * H),
];
const FAKE_NOTIFICATIONS = [];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];

function ilikeTerms(orStr) {
  // "name.ilike.%Food%,category.ilike.%Food%" -> ["food"]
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
      if (this.table === "pages") {
        const row = { id: "pg-new", created_at: new Date().toISOString(), ...this._row };
        FAKE_PAGES.push(row);
        if (this._single) { res({ data: { id: "pg-new" }, error: null }); return undefined; }
      } else if (this.table === "page_admins") {
        FAKE_PAGE_ADMINS.push({ id: "pa-new-" + Date.now(), created_at: new Date().toISOString(), ...this._row });
      } else if (this.table === "page_followers") {
        FAKE_PAGE_FOLLOWERS.push({ id: "pf-new-" + Date.now(), created_at: new Date().toISOString(), ...this._row });
      } else if (this.table === "posts") {
        const row = { id: "p-new", created_at: new Date().toISOString(), ...this._row,
          poll_options: [], poll_votes: [], profiles: { ...(profOf(this._row.user_id) || {}) }, likes: [], comments: [] };
        FAKE_POSTS.push(row);
        if (this._single) { res({ data: { id: "p-new" }, error: null }); return undefined; }
      } else if (this.table === "notifications") {
        FAKE_NOTIFICATIONS.push({ ...this._row });
      }
    }
    if (this._op === "update" && this.table === "pages") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      const pg = FAKE_PAGES.find((p) => p.id === eqVal("id"));
      if (pg) Object.assign(pg, this._row);
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "page_followers") {
        FAKE_PAGE_FOLLOWERS = FAKE_PAGE_FOLLOWERS.filter((r) => !(r.page_id === eqVal("page_id") && r.user_id === eqVal("user_id")));
      } else if (this.table === "page_admins") {
        FAKE_PAGE_ADMINS = FAKE_PAGE_ADMINS.filter((r) => !(r.page_id === eqVal("page_id") && r.user_id === eqVal("user_id")));
      } else if (this.table === "pages") {
        const pid = eqVal("id");
        FAKE_PAGES = FAKE_PAGES.filter((p) => p.id !== pid);
        FAKE_PAGE_FOLLOWERS = FAKE_PAGE_FOLLOWERS.filter((r) => r.page_id !== pid);
        FAKE_PAGE_ADMINS = FAKE_PAGE_ADMINS.filter((r) => r.page_id !== pid);
        FAKE_POSTS = FAKE_POSTS.filter((p) => p.page_id !== pid);
      } else if (this.table === "posts") {
        if (eqVal("page_id") !== undefined) FAKE_POSTS = FAKE_POSTS.filter((p) => p.page_id !== eqVal("page_id"));
        else if (eqVal("id") !== undefined) FAKE_POSTS = FAKE_POSTS.filter((p) => p.id !== eqVal("id"));
      }
    }
    let data = [];
    if (this._op === "delete" || this._op === "update") data = [{ id: "affected" }];
    else if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "pages") data = FAKE_PAGES.find((p) => p.id === eqVal("id")) ? { ...FAKE_PAGES.find((p) => p.id === eqVal("id")) } : null;
      else data = null;
    } else if (this.table === "profiles") {
      data = ALL_PROFILES.map((p) => ({ ...p }));
      if (this._in && this._in.col === "id") data = data.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      if (this._or) {
        const terms = ilikeTerms(this._or);
        data = data.filter((p) => terms.some((t) => (p.name || "").toLowerCase().indexOf(t) !== -1 || (p.username || "").toLowerCase().indexOf(t) !== -1));
      }
    } else if (this.table === "pages") {
      data = FAKE_PAGES.map((p) => ({ ...p }));
      data = applyIn(data);
      if (this._or) {
        const terms = ilikeTerms(this._or);
        data = data.filter((p) => terms.some((t) => (p.name || "").toLowerCase().indexOf(t) !== -1 || (p.category || "").toLowerCase().indexOf(t) !== -1));
      }
      data.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    } else if (this.table === "page_admins") {
      data = applyEqs(applyIn(FAKE_PAGE_ADMINS)).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
    } else if (this.table === "page_followers") {
      data = applyEqs(applyIn(FAKE_PAGE_FOLLOWERS)).map((r) => ({ ...r, profiles: { ...(profOf(r.user_id) || {}) } }));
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
    if (fn === "admin_delete_page") {
      deletedRows.push({ table: "pages", filters: [["id", args.p_page]] });
      return { data: true, error: null };
    }
    if (fn === "admin_dashboard_counts") return { data: { users: 3, posts: 0, comments: 0, groups: 0, stories: 0, reports: 0, open_reports: 0, messages: 0, pages: 2, pending_verifications: 0 }, error: null };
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
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('"v' + VM + '"') !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("markup: page-pages + page-page sections", html.indexOf('id="page-pages"') !== -1 && html.indexOf('id="page-page"') !== -1);
  check("markup: create form + lists + empties", ["createPageBtn", "pageCreateForm", "pageNameInput", "pageCategoryInput", "pageAboutInput", "pageAvatarInput", "pageCoverInput", "myPagesList", "followedPagesList", "allPagesList", "myPagesEmpty", "followedPagesEmpty", "allPagesEmpty"].every((id) => html.indexOf('id="' + id + '"') !== -1));
  check("markup: page view ids", ["pageCover", "pageAvatar", "pageName", "pageCategory", "pageCounts", "pageFollowBtn", "pageEditBtn", "pageDeleteBtn", "pageComposerCard", "pageComposerPill", "pagePostList", "pagePostEmpty", "pagePhotos", "pagePhotosEmpty", "pageAboutText", "pageAdminList", "pageAddAdminWrap", "pageAddAdminSelect", "pageAddAdminBtn", "pageEditForm"].every((id) => html.indexOf('id="' + id + '"') !== -1));
  check("markup: nav entries (sidebar + menu)", (html.match(/data-nav="pages"/g) || []).length >= 2);
  check("markup: admin Pages tab + view", html.indexOf('data-atab="pages"') !== -1 && html.indexOf('id="adminViewPages"') !== -1 && html.indexOf('id="adminPageList"') !== -1);
  check("i18n en+bn: page keys", ["pages:", "create_page:", "page_name_required:", "page_created:", "page_updated:", "page_deleted:", "page_not_found:", "page_followed:", "page_unfollowed:", "page_admins:", "add_admin:", "remove_admin:", "admin_added:", "admin_removed:", "edit_page:", "delete_page:", "open_page:", "delete_page_confirm:", "total_pages:"].every((k) => (appSrc.match(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length >= 2));
  check("app.js: PAGES + routeFor page", appSrc.indexOf('"pages", "page"') !== -1 && appSrc.indexOf('if (page === "page") return param ? "page/" + param : "pages";') !== -1);
  check("app.js: POST_SELECT + normalizePost carry page_id", appSrc.indexOf("group_id, page_id,") !== -1 && appSrc.indexOf("page_id: p.page_id || null,") !== -1);
  check("app.js: enrichPosts fetches pages", appSrc.indexOf('sb.from("pages").select("id, name, category, avatar_url")') !== -1);
  check("app.js: composer pageId + chip + forced public", appSrc.indexOf("pageId: null, pageName:") !== -1 && appSrc.indexOf('(snap.pageId || snap.groupId) ? "public"') !== -1);
  check("app.js: feed merges followed pages", appSrc.indexOf('["page_id", Array.from(state.myPageIds)]') !== -1);
  check("app.js: refreshMyPages at boot", appSrc.indexOf("await refreshMyPages();") !== -1);
  check("app.js: admin Pages tab loader", appSrc.indexOf("function loadAdminPages(") !== -1 && appSrc.indexOf('tab === "pages"') !== -1);
  check("migration-v20: tables + FK", migSrc.indexOf("create table if not exists public.pages") !== -1 && migSrc.indexOf("create table if not exists public.page_admins") !== -1 && migSrc.indexOf("create table if not exists public.page_followers") !== -1 && migSrc.indexOf("add column if not exists page_id") !== -1);
  check("migration-v20: is_page_admin + policies", migSrc.indexOf("create or replace function public.is_page_admin") !== -1 && migSrc.indexOf("pages_update_page_admin") !== -1 && migSrc.indexOf("pages_delete_admin") !== -1 && migSrc.indexOf("page_followers_one_per_user") !== -1);
  check("migration-v20: posts insert tightened + page-admin delete", migSrc.indexOf("posts_delete_page_admin") !== -1 && migSrc.indexOf("public.is_page_admin(page_id, auth.uid())") !== -1);

  // ---------- live checks ----------
  const window = await boot();
  const doc = window.document;
  check("boot: no window errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // feed: followed page pg2's post appears, authored by the page
  await sleep(400);
  const feedText = doc.getElementById("feedList") ? doc.getElementById("feedList").textContent : doc.getElementById("page-feed").textContent;
  check("feed: followed page post present", feedText.indexOf("Best biryani in town") !== -1);
  check("feed: page post shows page as author", feedText.indexOf("Dhaka Food Lovers") !== -1);

  // pages list: three sections
  await go(window, "pages");
  check("pages list opens", !doc.getElementById("page-pages").classList.contains("hidden"));
  check("pages list: my page in Your pages", textOf(window, "myPagesList").indexOf("Shahid Online Service") !== -1);
  check("pages list: followed page listed", textOf(window, "followedPagesList").indexOf("Dhaka Food Lovers") !== -1);
  check("pages list: discover shows Music Vibes", textOf(window, "allPagesList").indexOf("Music Vibes") !== -1);
  check("pages list: follower counts", textOf(window, "myPagesList").indexOf("2 followers") !== -1 && textOf(window, "followedPagesList").indexOf("1 follower") !== -1);

  // global search: Pages section
  const ps = doc.getElementById("peopleSearch");
  ps.value = "Food";
  ps.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(1200);
  const peopleText = textOf(window, "peopleList");
  check("search: Pages section appears", peopleText.indexOf("Pages") !== -1 && peopleText.indexOf("Dhaka Food Lovers") !== -1, peopleText.slice(0, 200));

  // create a page (avatar via uploadImage path)
  await go(window, "pages");
  doc.getElementById("createPageBtn").click();
  await sleep(150);
  check("create form opens", !doc.getElementById("pageCreateForm").classList.contains("hidden"));
  doc.getElementById("pageNameInput").value = "My Test Page";
  doc.getElementById("pageCategoryInput").value = "Testing";
  doc.getElementById("pageAboutInput").value = "A page made by the probe";
  const avatarFile = new window.File(["x"], "avatar.png", { type: "image/png" });
  Object.defineProperty(doc.getElementById("pageAvatarInput"), "files", { value: [avatarFile] });
  doc.getElementById("pageCreateSubmit").click();
  await sleep(700);
  check("create: pages insert recorded", insertedRows.some((r) => r.table === "pages" && r.row.name === "My Test Page" && r.row.category === "Testing"));
  check("create: creator admin insert recorded", insertedRows.some((r) => r.table === "page_admins" && r.row.page_id === "pg-new" && r.row.user_id === FAKE_USER.id));
  check("create: avatar uploaded via uploadImage", insertedRows.some((r) => r.table === "pages" && r.row.avatar_url === "https://example.com/x"));
  check("create: opens the new page", !doc.getElementById("page-page").classList.contains("hidden") && textOf(window, "pageName") === "My Test Page");
  check("create: counts 0 followers · 0 posts", textOf(window, "pageCounts").indexOf("0 followers") !== -1 && textOf(window, "pageCounts").indexOf("0 posts") !== -1);
  check("create: composer card visible to admin", !doc.getElementById("pageComposerCard").classList.contains("hidden"));
  check("create: edit button visible to admin", !doc.getElementById("pageEditBtn").classList.contains("hidden"));
  check("create: delete button visible to creator", !doc.getElementById("pageDeleteBtn").classList.contains("hidden"));
  check("create: follow button says Follow", textOf(window, "pageFollowBtn").indexOf("Follow") !== -1);

  // tabs: photos empty, about shows text + admin
  doc.querySelector('#pageTabs [data-ptab-view="photos"]').click();
  await sleep(150);
  check("tabs: photos view opens with empty state", !doc.getElementById("pageViewPhotos").classList.contains("hidden") && !doc.getElementById("pagePhotosEmpty").classList.contains("hidden"));
  doc.querySelector('#pageTabs [data-ptab-view="about"]').click();
  await sleep(150);
  check("tabs: about shows description", textOf(window, "pageAboutText").indexOf("A page made by the probe") !== -1);
  check("tabs: about lists creator as admin", textOf(window, "pageAdminList").indexOf("Smoke Test") !== -1);
  check("tabs: add-admin empty note (no followers yet)", !doc.getElementById("pageAddAdminEmpty").classList.contains("hidden"));
  doc.querySelector('#pageTabs [data-ptab-view="posts"]').click();
  await sleep(150);

  // post as the page
  doc.getElementById("pageComposerPill").click();
  await sleep(300);
  check("composer: page chip shows the page name", textOf(window, "ncChips").indexOf("My Test Page") !== -1);
  const ncText = doc.getElementById("ncText");
  ncText.value = "Hello from my page";
  ncText.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  doc.getElementById("composerPostBtn").click();
  await sleep(800);
  const postIns = insertedRows.find((r) => r.table === "posts" && r.row.content === "Hello from my page");
  check("post-as-page: insert carries page_id", !!postIns && postIns.row.page_id === "pg-new");
  check("post-as-page: visibility forced public", !!postIns && postIns.row.visibility === "public");
  check("post-as-page: card shows page as author", textOf(window, "pagePostList").indexOf("My Test Page") !== -1 && textOf(window, "pagePostList").indexOf("Hello from my page") !== -1);
  check("post-as-page: counts now 0 followers · 1 post", textOf(window, "pageCounts").indexOf("1 post") !== -1);

  // follow pg3, then unfollow
  await go(window, "page/pg3");
  check("page pg3 opens", textOf(window, "pageName") === "Music Vibes");
  check("page pg3: composer hidden for non-admin", doc.getElementById("pageComposerCard").classList.contains("hidden"));
  check("page pg3: edit hidden for non-admin", doc.getElementById("pageEditBtn").classList.contains("hidden"));
  check("page pg3: delete visible to super_admin (site-admin delete path)", !doc.getElementById("pageDeleteBtn").classList.contains("hidden"));
  const notifBefore = FAKE_NOTIFICATIONS.length;
  doc.getElementById("pageFollowBtn").click();
  await sleep(700);
  check("follow: page_followers insert recorded", insertedRows.some((r) => r.table === "page_followers" && r.row.page_id === "pg3" && r.row.user_id === FAKE_USER.id));
  check("follow: admin notified (detail page)", FAKE_NOTIFICATIONS.length > notifBefore && FAKE_NOTIFICATIONS.some((n) => n.type === "follow" && n.detail.indexOf("page:") === 0 && n.user_id === THIRD.id));
  check("follow: button becomes Following", textOf(window, "pageFollowBtn").indexOf("Following") !== -1);
  check("follow: counts 1 follower", textOf(window, "pageCounts").indexOf("1 follower") !== -1);
  doc.getElementById("pageFollowBtn").click();
  await sleep(700);
  check("unfollow: page_followers delete recorded", deletedRows.some((r) => r.table === "page_followers" && r.filters.some((f) => f[0] === "page_id" && f[1] === "pg3")));
  check("unfollow: button back to Follow", textOf(window, "pageFollowBtn").indexOf("Following") === -1);

  // edit page pg-new
  await go(window, "page/pg-new");
  doc.getElementById("pageEditBtn").click();
  await sleep(150);
  check("edit form opens prefilled", !doc.getElementById("pageEditForm").classList.contains("hidden") && doc.getElementById("pageEditNameInput").value === "My Test Page");
  doc.getElementById("pageEditNameInput").value = "My Renamed Page";
  doc.getElementById("pageEditSubmit").click();
  await sleep(700);
  check("edit: pages update recorded", updatedRows.some((r) => r.table === "pages" && r.row.name === "My Renamed Page"));
  check("edit: header repainted", textOf(window, "pageName") === "My Renamed Page");

  // add + remove admin on pg1 (has followers OTHER/THIRD)
  await go(window, "page/pg1");
  doc.querySelector('#pageTabs [data-ptab-view="about"]').click();
  await sleep(200);
  const sel = doc.getElementById("pageAddAdminSelect");
  check("add-admin: followers offered", sel.options.length === 2, "options=" + sel.options.length);
  sel.value = OTHER.id;
  doc.getElementById("pageAddAdminBtn").click();
  await sleep(500);
  check("add-admin: page_admins insert recorded", insertedRows.some((r) => r.table === "page_admins" && r.row.page_id === "pg1" && r.row.user_id === OTHER.id));
  check("add-admin: Sakib appears in admin list", textOf(window, "pageAdminList").indexOf("Sakib Hasan") !== -1);
  const rmBtns = [...doc.querySelectorAll("#pageAdminList button")].filter((b) => b.textContent.indexOf("Remove admin") !== -1);
  check("add-admin: remove button present for new admin", rmBtns.length >= 1);
  if (rmBtns.length) { rmBtns[rmBtns.length - 1].click(); await sleep(500); }
  check("remove-admin: page_admins delete recorded", deletedRows.some((r) => r.table === "page_admins" && r.filters.some((f) => f[0] === "user_id" && f[1] === OTHER.id)));
  check("remove-admin: Sakib gone from admin list", textOf(window, "pageAdminList").indexOf("Sakib Hasan") === -1);

  // delete pg-new by its creator
  await go(window, "page/pg-new");
  doc.getElementById("pageDeleteBtn").click();
  await sleep(800);
  check("delete: pages delete recorded", deletedRows.some((r) => r.table === "pages" && r.filters.some((f) => f[0] === "id" && f[1] === "pg-new")));
  check("delete: FK-safe deletes recorded", deletedRows.some((r) => r.table === "posts") && deletedRows.some((r) => r.table === "page_admins"));
  check("delete: back on pages list", !doc.getElementById("page-pages").classList.contains("hidden"));
  check("delete: page gone from Your pages", textOf(window, "myPagesList").indexOf("My Renamed Page") === -1);

  // admin panel: Pages tab lists pages, admin can delete any page
  await go(window, "admin");
  await sleep(400);
  check("admin: panel opens for super_admin", !doc.getElementById("page-admin").classList.contains("hidden"));
  const tabBtn = doc.querySelector('[data-atab="pages"]');
  check("admin: Pages tab button present", !!tabBtn);
  tabBtn.click();
  await sleep(600);
  check("admin: pages listed", textOf(window, "adminPageList").indexOf("Music Vibes") !== -1 && textOf(window, "adminPageList").indexOf("Dhaka Food Lovers") !== -1);
  const adminRows = [...doc.querySelectorAll("#adminPageList .person-row")];
  const mvRow = adminRows.find((r) => r.textContent.indexOf("Music Vibes") !== -1);
  check("admin: Music Vibes row found", !!mvRow);
  if (mvRow) {
    const delBtn = [...mvRow.querySelectorAll("button")].find((b) => b.textContent.indexOf("Delete page") !== -1);
    check("admin: delete button on row", !!delBtn);
    if (delBtn) { delBtn.click(); await sleep(600); }
  }
  check("admin: pages delete recorded", deletedRows.some((r) => r.table === "pages" && r.filters.some((f) => f[0] === "id" && f[1] === "pg3")));
  check("admin: row removed", textOf(window, "adminPageList").indexOf("Music Vibes") === -1);

  // ---------- report ----------
  console.log("=== PAGES PROBE ===");
  console.log(errors.length ? "RESULT: FAIL (" + errors.length + " errors)" : "RESULT: PASS");
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
