#!/usr/bin/env node
/* DigitalSheba — Pin post + pin comment probe (batch-3 item 4, v8.11).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. As the owner on their own profile: the pinned post sorts first with a
 *     "Pinned" label; pinning a newer post moves it to the top and unpins
 *     the old one (one pinned post per user, enforced by the RPC stub);
 *     unpinning restores newest-first order with no pinned label.
 *  B. As the owner on their own post: pinning a comment moves it to the top
 *     of the thread with a "Pinned" label; pinning another unpins the first;
 *     replies have no pin item.
 *  C. On someone else's post: no "Pin post" in the post menu and no
 *     "Pin comment" in any comment menu.
 * Static checks cover migration-v29 (is_pinned columns + both RPCs + grants
 * + partial indexes + personal-post guard), markup/code, i18n (en+bn),
 * the pushpin icon, the .pinned-label CSS rule and ?v=92.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node pin-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v29.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const OTHER = { id: "33333333-4444-5555-6666-777777777777", name: "Other User", username: "other_user", email: "other@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const ADMIN = { id: "99999999-2222-3333-4444-555555555555", name: "Shahid Hossen", username: "shahid_official", email: "shahid@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, is_private: false, role: "super_admin", created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_POSTS, FAKE_COMMENTS, FAKE_NOTIFS, FAKE_PREFS;
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}
function fakePost(id, userId, content, createdAt, pinned) {
  return { id, user_id: userId, content, image_url: null, video_url: null, created_at: createdAt, visibility: "public", shared_post_id: null, is_edited: false, is_pinned: !!pinned, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null };
}
function fakeComment(id, postId, userId, content, createdAt, parentId) {
  return { id, post_id: postId, user_id: userId, content, created_at: createdAt, parent_id: parentId || null, is_edited: false, is_pinned: false };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._neq = []; this._order = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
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
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      return true;
    });
    const applyOrder = (rows) => {
      if (!this._order) return rows;
      const { col, asc } = this._order;
      return rows.slice().sort((a, b) => {
        const av = a[col], bv = b[col];
        if (av === bv) return 0;
        return (av < bv ? -1 : 1) * (asc ? 1 : -1);
      });
    };
    let singleRow = null;
    if (this._op === "insert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "notifications") {
        FAKE_NOTIFS.push({ id: "n-" + Date.now(), created_at: new Date().toISOString(), is_read: false, ...this._row });
      }
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "profiles") {
        const target = ALL_PROFILES.find((p) => p.id === eqVal("id"));
        if (target) Object.assign(target, this._row);
        if (CURRENT_PROFILE && CURRENT_PROFILE.id === eqVal("id")) Object.assign(CURRENT_PROFILE, this._row);
        singleRow = target ? { ...target } : null;
      }
    }
    if (this._op === "delete") {
      DELETES.push({ table: this.table, filters: this._filters });
    }
    if (this._op === "upsert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
    }
    let data = [];
    if (this._single) {
      if (singleRow) data = singleRow;
      else if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...CURRENT_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = applyFilters(ALL_PROFILES).map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      data = applyOrder(applyFilters(FAKE_POSTS)).map((p) => {
        const author = ALL_PROFILES.find((x) => x.id === p.user_id) || { name: "User" };
        return { ...p, profiles: profileEmbed(author), likes: [], comments: [], poll_options: [], poll_votes: [] };
      });
    } else if (this.table === "comments") {
      data = applyOrder(applyFilters(FAKE_COMMENTS)).map((c) => {
        const author = ALL_PROFILES.find((x) => x.id === c.user_id) || { name: "User" };
        return { ...c, profiles: profileEmbed(author) };
      });
    } else if (this.table === "notifications") {
      data = applyFilters(FAKE_NOTIFS).map((n) => ({ ...n, profiles: ALL_PROFILES.find((p) => p.id === n.actor_id) ? profileEmbed(ALL_PROFILES.find((p) => p.id === n.actor_id)) : { name: "Someone" } }));
    } else if (this.table === "notification_preferences") {
      data = FAKE_PREFS.map((r) => ({ ...r }));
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
function makeStubClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: CURRENT_USER, access_token: "fake" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: CURRENT_USER, session: { user: CURRENT_USER } }, error: null }),
      signUp: async () => ({ data: { user: CURRENT_USER }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
      getUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
    },
    from: (table) => new Query(table),
    rpc: async (fn, args) => {
      RPC_CALLS.push({ fn, args });
      if (fn === "notif_type_enabled") return { data: true, error: null };
      if (fn === "set_pinned_post") {
        const post = FAKE_POSTS.find((p) => p.id === args.p_post_id);
        if (!post) return { data: null, error: { message: "post not found" } };
        if (post.user_id !== CURRENT_USER.id) return { data: null, error: { message: "only the post owner can pin" } };
        if (post.page_id || post.group_id) return { data: null, error: { message: "only personal posts can be pinned" } };
        if (args.p_pin) FAKE_POSTS.forEach((p) => { if (p.user_id === post.user_id && p.id !== post.id) p.is_pinned = false; });
        post.is_pinned = !!args.p_pin;
        return { data: null, error: null };
      }
      if (fn === "set_pinned_comment") {
        const c = FAKE_COMMENTS.find((x) => x.id === args.p_comment_id);
        if (!c) return { data: null, error: { message: "comment not found" } };
        const post = FAKE_POSTS.find((p) => p.id === c.post_id);
        if (!post || post.user_id !== CURRENT_USER.id) return { data: null, error: { message: "only the post owner can pin a comment" } };
        if (args.p_pin) FAKE_COMMENTS.forEach((x) => { if (x.post_id === c.post_id && x.id !== c.id) x.is_pinned = false; });
        c.is_pinned = !!args.p_pin;
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
    channel: () => channelStub(),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
function check(name, ok, detail) {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? " — " + detail : ""));
  if (!ok) failures.push(name);
}
function navTo(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event("hashchange"));
}

async function boot() {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => makeStubClient() };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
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
  window.HTMLCanvasElement.prototype.getContext = function () { return { drawImage() {}, canvas: this }; };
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

function resetState(user, profile) {
  CURRENT_USER = { id: user.id, email: user.email, user_metadata: { name: user.name, username: user.username } };
  CURRENT_PROFILE = { ...profile };
  ALL_PROFILES = [{ ...ME }, { ...OTHER }, { ...ADMIN }];
  const idx = ALL_PROFILES.findIndex((p) => p.id === user.id);
  if (idx !== -1) ALL_PROFILES[idx] = { ...profile };
  FAKE_POSTS = [
    fakePost("post-p1", ME.id, "Old pinned post", "2026-12-01T10:00:00.000Z", true),
    fakePost("post-p2", ME.id, "Middle post", "2026-12-06T10:00:00.000Z", false),
    fakePost("post-p3", ME.id, "Newest post", "2026-12-07T10:00:00.000Z", false),
    fakePost("post-p4", OTHER.id, "Other user post", "2026-12-07T11:00:00.000Z", false),
  ];
  FAKE_COMMENTS = [
    fakeComment("c1", "post-p2", OTHER.id, "First comment by other", "2026-12-06T11:00:00.000Z"),
    fakeComment("c2", "post-p2", ME.id, "My own comment", "2026-12-06T12:00:00.000Z"),
    fakeComment("c3", "post-p2", OTHER.id, "Second comment by other", "2026-12-06T13:00:00.000Z"),
    fakeComment("c4", "post-p2", OTHER.id, "A reply to c1", "2026-12-06T14:00:00.000Z", "c1"),
    fakeComment("c5", "post-p4", ME.id, "My comment on other post", "2026-12-07T12:00:00.000Z"),
  ];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
}

function profilePostOrder(doc) {
  return [...doc.querySelectorAll("#profilePosts .post-card")].map((c) => c.getAttribute("data-post-id"));
}
function cardFor(doc, postId) {
  return doc.querySelector('#profilePosts .post-card[data-post-id="' + postId + '"]') ||
    doc.querySelector('#feedList .post-card[data-post-id="' + postId + '"]');
}
function menuItem(doc, card, label) {
  return [...card.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf(label) !== -1);
}
async function clickMenuItem(doc, card, label) {
  const btn = card.querySelector(".post-menu-btn");
  if (btn) { btn.click(); await sleep(200); }
  const item = menuItem(doc, card, label);
  if (item) { item.click(); await sleep(900); return true; }
  return false;
}
function commentRows(doc) {
  return [...doc.querySelectorAll(".comment-row")];
}
function commentRowFor(doc, text) {
  return commentRows(doc).find((r) => r.textContent.indexOf(text) !== -1);
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  check("?v=92 cache-buster in index.html", html.indexOf("styles.css?v=92") !== -1 && html.indexOf("app.js?v=92") !== -1);
  check("sw.js CACHE_VERSION v92", swSrc.indexOf('CACHE_VERSION = "v92"') !== -1 && swSrc.indexOf("styles.css?v=92") !== -1 && swSrc.indexOf("app.js?v=92") !== -1);
  check("migration-v29 content",
    migSrc.indexOf("alter table public.posts    add column if not exists is_pinned") !== -1 &&
    migSrc.indexOf("alter table public.comments add column if not exists is_pinned") !== -1 &&
    migSrc.indexOf("create or replace function public.set_pinned_post") !== -1 &&
    migSrc.indexOf("create or replace function public.set_pinned_comment") !== -1 &&
    migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("only the post owner can pin") !== -1 &&
    migSrc.indexOf("only personal posts can be pinned") !== -1 &&
    migSrc.indexOf("only the post owner can pin a comment") !== -1 &&
    migSrc.indexOf("grant execute on function public.set_pinned_post") !== -1 &&
    migSrc.indexOf("grant execute on function public.set_pinned_comment") !== -1 &&
    migSrc.indexOf("idx_posts_pinned") !== -1 && migSrc.indexOf("idx_comments_pinned") !== -1);
  check("app.js has pin code",
    appSrc.indexOf("togglePinPost") !== -1 && appSrc.indexOf("togglePinComment") !== -1 &&
    appSrc.indexOf('sb.rpc("set_pinned_post"') !== -1 && appSrc.indexOf('sb.rpc("set_pinned_comment"') !== -1 &&
    appSrc.indexOf("is_pinned, ") !== -1 && appSrc.indexOf("is_pinned: !!p.is_pinned") !== -1 &&
    appSrc.indexOf("data-pinned-label") !== -1 && appSrc.indexOf('icon("pushpin"') !== -1);
  check("pushpin icon defined", appSrc.indexOf("pushpin: '<path") !== -1);
  check("i18n keys for pin (en+bn)",
    appSrc.indexOf('pinned: "Pinned"') !== -1 &&
    appSrc.indexOf('pin_post: "Pin post"') !== -1 && appSrc.indexOf('unpin_post: "Unpin post"') !== -1 &&
    appSrc.indexOf('pin_comment: "Pin comment"') !== -1 && appSrc.indexOf('unpin_comment: "Unpin comment"') !== -1 &&
    appSrc.indexOf('post_pinned: "Post pinned to your profile"') !== -1 &&
    appSrc.indexOf('comment_pinned: "Comment pinned"') !== -1 &&
    appSrc.indexOf('pinned: "পিন করা"') !== -1 &&
    appSrc.indexOf('pin_post: "পোস্ট পিন করুন"') !== -1 &&
    appSrc.indexOf('pin_comment: "মন্তব্য পিন করুন"') !== -1 &&
    appSrc.indexOf('post_pinned: "পোস্ট আপনার প্রোফাইলে পিন করা হয়েছে"') !== -1);
  check("styles.css has .pinned-label rule", css.indexOf(".pinned-label") !== -1);

  // ---------- boot A: owner pins/unpins own post ----------
  resetState(ME, ME);
  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));

  const feedOrder = [...doc.querySelectorAll("#feedList .post-card")].map((c) => c.getAttribute("data-post-id"));
  // ডিফল্ট Following ট্যাবে শুধু ফলো করা/নিজের পোস্ট আসে — OTHER-এর পোস্ট
  // আসে না; পিন করা p1 ফিডে সবার শেষে (নতুন-থেকে-পুরনো, পিন অগ্রাহ্য)
  check("feed A: main feed stays newest-first (pin affects profile only)",
    JSON.stringify(feedOrder) === JSON.stringify(["post-p3", "post-p2", "post-p1"]),
    feedOrder.join(","));

  navTo(window, "#profile/" + ME.id);
  await sleep(1200);
  check("profile A: pinned post sorts first, then newest",
    JSON.stringify(profilePostOrder(doc)) === JSON.stringify(["post-p1", "post-p3", "post-p2"]),
    profilePostOrder(doc).join(","));
  const p1card = cardFor(doc, "post-p1");
  check("profile A: pinned post shows Pinned label",
    !!p1card && !!p1card.querySelector("[data-pinned-label]") && p1card.querySelector("[data-pinned-label]").textContent.indexOf("Pinned") !== -1,
    p1card ? p1card.textContent.slice(0, 120) : "no card");
  const p3card = cardFor(doc, "post-p3");
  check("profile A: unpinned post has no Pinned label", !!p3card && !p3card.querySelector("[data-pinned-label]"));

  // Pin the newest post — it must jump to the top and unpin the old one
  const pinned = await clickMenuItem(doc, p3card, "Pin post");
  check("pin A: Pin post menu item exists + clicked", pinned);
  const pinRpc = RPC_CALLS.find((r) => r.fn === "set_pinned_post" && r.args.p_post_id === "post-p3" && r.args.p_pin === true);
  check("pin A: set_pinned_post rpc called (post-p3, true)", !!pinRpc, JSON.stringify(RPC_CALLS));
  await sleep(600);
  check("pin A: newly pinned post now first",
    JSON.stringify(profilePostOrder(doc)) === JSON.stringify(["post-p3", "post-p2", "post-p1"]),
    profilePostOrder(doc).join(","));
  const p3after = cardFor(doc, "post-p3");
  const p1after = cardFor(doc, "post-p1");
  check("pin A: new pinned post shows label, old one lost it",
    !!p3after && !!p3after.querySelector("[data-pinned-label]") &&
    !!p1after && !p1after.querySelector("[data-pinned-label]"));
  check("pin A: only one pinned post in data",
    FAKE_POSTS.filter((p) => p.is_pinned).length === 1 && FAKE_POSTS.find((p) => p.is_pinned).id === "post-p3",
    JSON.stringify(FAKE_POSTS.map((p) => p.id + ":" + p.is_pinned)));

  // Unpin it — newest-first order returns, no labels
  const unpinned = await clickMenuItem(doc, p3after, "Unpin post");
  check("unpin A: Unpin post menu item exists + clicked", unpinned);
  check("unpin A: set_pinned_post rpc called (post-p3, false)",
    RPC_CALLS.some((r) => r.fn === "set_pinned_post" && r.args.p_post_id === "post-p3" && r.args.p_pin === false));
  await sleep(600);
  check("unpin A: newest-first order restored, no pinned labels",
    JSON.stringify(profilePostOrder(doc)) === JSON.stringify(["post-p3", "post-p2", "post-p1"]) &&
    !doc.querySelector("#profilePosts [data-pinned-label]"),
    profilePostOrder(doc).join(","));

  // ---------- boot A2: pin/unpin comments on own post ----------
  const p2card = cardFor(doc, "post-p2");
  const cmtBtn = p2card.querySelector('[data-act-label="comment"]');
  check("comments A: comment button on own post", !!cmtBtn);
  if (cmtBtn) { cmtBtn.click(); await sleep(900); }
  const rows0 = commentRows(doc).map((r) => r.textContent);
  check("comments A: comments load oldest-first (c1, c2, c3 + reply)",
    rows0.some((t) => t.indexOf("First comment by other") !== -1) &&
    rows0.some((t) => t.indexOf("My own comment") !== -1) &&
    rows0.some((t) => t.indexOf("Second comment by other") !== -1),
    rows0.map((t) => t.slice(0, 40)).join(" | "));
  const c1row = commentRowFor(doc, "First comment by other");
  const c1menuBtn = c1row && c1row.querySelector(".comment-menu-btn");
  check("comments A: comment menu button present", !!c1menuBtn);
  if (c1menuBtn) { c1menuBtn.click(); await sleep(200); }
  const c1pinItem = c1row && [...c1row.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Pin comment") !== -1);
  check("comments A: Pin comment item in post-owner menu", !!c1pinItem);
  if (c1pinItem) { c1pinItem.click(); await sleep(900); }
  check("comments A: set_pinned_comment rpc called (c1, true)",
    RPC_CALLS.some((r) => r.fn === "set_pinned_comment" && r.args.p_comment_id === "c1" && r.args.p_pin === true),
    JSON.stringify(RPC_CALLS));
  const rows1 = commentRows(doc);
  const firstRowText = rows1.length ? rows1[0].textContent : "";
  check("comments A: pinned comment jumps to top with label",
    firstRowText.indexOf("First comment by other") !== -1 && firstRowText.indexOf("Pinned") !== -1,
    firstRowText.slice(0, 120));
  check("comments A: only one pinned comment in data",
    FAKE_COMMENTS.filter((c) => c.is_pinned).length === 1 && FAKE_COMMENTS.find((c) => c.is_pinned).id === "c1");
  // Pin a different comment — the first one unpins
  const c3row = commentRowFor(doc, "Second comment by other");
  const c3menuBtn = c3row && c3row.querySelector(".comment-menu-btn");
  if (c3menuBtn) { c3menuBtn.click(); await sleep(200); }
  const c3pinItem = c3row && [...c3row.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Pin comment") !== -1);
  if (c3pinItem) { c3pinItem.click(); await sleep(900); }
  check("comments A: pinning c3 unpins c1, c3 now first with label",
    commentRows(doc)[0].textContent.indexOf("Second comment by other") !== -1 &&
    commentRows(doc)[0].textContent.indexOf("Pinned") !== -1 &&
    FAKE_COMMENTS.find((c) => c.id === "c1").is_pinned === false,
    commentRows(doc)[0].textContent.slice(0, 120));
  // Unpin c3
  const c3row2 = commentRowFor(doc, "Second comment by other");
  const c3menuBtn2 = c3row2 && c3row2.querySelector(".comment-menu-btn");
  if (c3menuBtn2) { c3menuBtn2.click(); await sleep(200); }
  const c3unpinItem = c3row2 && [...c3row2.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Unpin comment") !== -1);
  check("comments A: Unpin comment item appears on pinned comment", !!c3unpinItem);
  if (c3unpinItem) { c3unpinItem.click(); await sleep(900); }
  check("comments A: after unpin, no pinned label in thread",
    !doc.querySelector(".comment-row .pinned-label") && FAKE_COMMENTS.every((c) => !c.is_pinned));
  // Replies have no pin item
  const replyRow = commentRowFor(doc, "A reply to c1");
  const replyMenuBtn = replyRow && replyRow.querySelector(".comment-menu-btn");
  if (replyMenuBtn) { replyMenuBtn.click(); await sleep(200); }
  const replyPinItem = replyRow && [...replyRow.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Pin comment") !== -1);
  check("comments A: reply has NO pin item (top-level only)", !replyPinItem);

  // ---------- boot B: someone else's post — no pin controls ----------
  resetState(ME, ME);
  window = await boot();
  doc = window.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#profile/" + OTHER.id);
  await sleep(1200);
  const p4card = cardFor(doc, "post-p4");
  check("profile B: other user's post loads", !!p4card);
  if (p4card) {
    const btn = p4card.querySelector(".post-menu-btn");
    if (btn) { btn.click(); await sleep(200); }
    const pinItemB = [...p4card.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Pin post") !== -1);
    check("profile B: NO Pin post item on someone else's post", !pinItemB);
    const cmtBtnB = p4card.querySelector('[data-act-label="comment"]');
    if (cmtBtnB) { cmtBtnB.click(); await sleep(900); }
    const c5row = commentRowFor(doc, "My comment on other post");
    const c5menuBtn = c5row && c5row.querySelector(".comment-menu-btn");
    if (c5menuBtn) { c5menuBtn.click(); await sleep(200); }
    const c5pinItem = c5row && [...c5row.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Pin comment") !== -1);
    check("comments B: NO Pin comment item on someone else's post", !c5pinItem);
  }

  console.log(failures.length === 0 ? "\nPIN PROBE: PASS" : "\nPIN PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
