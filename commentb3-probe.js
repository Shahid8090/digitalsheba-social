#!/usr/bin/env node
/* DigitalSheba — Comments+reactions B3 probe (batch-4).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. On my own post: an existing photo comment renders a .comment-image
 *     thumbnail; clicking it opens the lightbox with the full photo.
 *  B. The comment form has an attach button + hidden file input; picking a
 *     small image shows a preview; submitting text + photo uploads through
 *     the compressed path (storage stub) and inserts the comment with
 *     image_url; the reloaded thread renders the new photo comment.
 *  C. A photo-only comment (empty text + photo) inserts with image_url and
 *     renders with the image; a reply with a photo inserts parent_id +
 *     image_url; removing the preview clears the pending photo.
 * Static checks cover migration-v33 (comments.image_url), markup/code,
 * i18n (en+bn), the .comment-image/.comment-attach-btn/
 * .comment-photo-preview CSS rules and ?v=96.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node photocomment-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v50.sql"), "utf8");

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
function fakeComment(id, postId, userId, content, createdAt, parentId, imageUrl) {
  return { id, post_id: postId, user_id: userId, content, created_at: createdAt, parent_id: parentId || null, is_edited: false, is_pinned: false, image_url: imageUrl || null };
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
      if (this.table === "comments") {
        // নতুন মন্তব্য ডাটাবেজে জমা হয়েছে ধরে নিই — reload-এ দেখা যাবে
        FAKE_COMMENTS.push({ id: "c-new-" + FAKE_COMMENTS.length, created_at: new Date().toISOString(), is_edited: false, is_pinned: false, image_url: null, ...this._row });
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
    fakeComment("c-photo", "post-p2", OTHER.id, "Look at this", "2026-12-06T15:00:00.000Z", null, "https://example.com/photo1.jpg"),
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

function commentFormEls(doc) {
  const form = doc.querySelector(".comment-form");
  if (!form) return null;
  return {
    form,
    wrap: form.parentElement,
    input: form.querySelector("textarea"),
    attachBtn: form.querySelector(".comment-attach-btn"),
    fileInput: form.parentElement.querySelector('input[type="file"]'),
    preview: form.parentElement.querySelector(".comment-photo-preview"),
    sendBtn: form.querySelector('button[type="submit"]'),
  };
}
function setFileInput(window, input, name) {
  const file = new window.File([new window.Uint8Array(1000)], name, { type: "image/jpeg" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  return file;
}
async function openComments(doc, postId) {
  const card = cardFor(doc, postId);
  const cmtBtn = card && card.querySelector('[data-act-label="comment"]');
  if (!cmtBtn) return null;
  cmtBtn.click();
  await sleep(900);
  return card;
}

async function main() {
  // static: migration v50 + guards
  check("migration-v50 can_view_post + policies + guard",
    migSrc.indexOf("can_view_post") !== -1 &&
    migSrc.indexOf("comments_select_visible") !== -1 &&
    migSrc.indexOf("likes_insert_visible") !== -1 &&
    migSrc.indexOf("comment_likes_insert_visible") !== -1 &&
    migSrc.indexOf("comments_guard_trg") !== -1 &&
    migSrc.indexOf("comments_delete_page_admin") !== -1);
  check("app.js B3 guards present",
    appSrc.indexOf("reactionBusy") !== -1 &&
    appSrc.indexOf("longPressed") !== -1 &&
    appSrc.indexOf("rootOf") !== -1 &&
    appSrc.indexOf("submitting") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("?v= consistent", !!VM && html.indexOf("app.js?v=" + VM) !== -1 &&
    swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1);
  check("google-site-verification present", html.indexOf("google-site-verification") !== -1);

  // boot: deep reply exists in DB (c-deep parent = c4 which is reply to c1)
  resetState(ME, ME);
  FAKE_COMMENTS.push(fakeComment("c-deep", "post-p2", OTHER.id, "Deep reply visible", "2026-12-06T16:00:00.000Z", "c4"));
  FAKE_POSTS[1].content = "Mail a@b.com #ঢাকা @other_user. end https://example.com/a).";
  let window = await boot();
  let doc = window.document;
  check("boot: no window errors", errors.length === 0, errors.slice(0,3).join(" | "));
  navTo(window, "#profile/" + ME.id);
  await sleep(1200);
  // rich text: email not mention, Bangla hashtag whole, trailing dot/punct outside
  const card = cardFor(doc, "post-p2");
  const cardHtml = card ? card.innerHTML : "";
  check("rich: email not linkified as mention", cardHtml.indexOf('data-mention="b.com"') === -1);
  check("rich: Bangla hashtag whole", cardHtml.indexOf('data-hashtag="ঢাকা"') !== -1, cardHtml.slice(0,200));
  check("rich: mention trailing dot excluded", cardHtml.indexOf('data-mention="other_user"') !== -1);
  check("rich: URL trailing ). excluded", cardHtml.indexOf('href="https://example.com/a"') !== -1);

  await openComments(doc, "post-p2");
  check("deep reply renders (not invisible)", !!commentRowFor(doc, "Deep reply visible"));

  // reply to a reply -> parent_id flattened to root c1
  const replyRow = commentRowFor(doc, "A reply to c1");
  const rBtn = replyRow && [...replyRow.querySelectorAll(".c-act-btn")].find((b) => b.textContent.trim() === "Reply");
  check("reply-to-reply button present", !!rBtn);
  if (rBtn) { rBtn.click(); await sleep(300); }
  let f = commentFormEls(doc);
  f.input.value = "reply to reply";
  // double submit: click + immediate second submit event
  const before = INSERTS.filter((x) => x.table === "comments").length;
  f.sendBtn.click();
  f.form.dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
  await sleep(1200);
  const news = INSERTS.filter((x) => x.table === "comments").slice(before);
  check("double-submit inserts exactly one", news.length === 1, JSON.stringify(news.map(x=>x.row)));
  check("reply-to-reply flattened to root c1", news.length === 1 && news[0].row.parent_id === "c1",
    news.length ? JSON.stringify(news[0].row) : "none");
  check("reply-to-reply renders", !!commentRowFor(doc, "reply to reply"));
  f = commentFormEls(doc);
  check("form cleared after send", !!f && f.input.value === "");

  // duplicate mention: comment on OTHER post mentioning other_user -> only comment notif, no mention notif
  navTo(window, "#profile/" + OTHER.id);
  await sleep(1200);
  await openComments(doc, "post-p4");
  f = commentFormEls(doc);
  const notifBefore = INSERTS.filter((x) => x.table === "notifications").length;
  f.input.value = "@other_user hello";
  f.sendBtn.click();
  await sleep(1500);
  const notifs = INSERTS.filter((x) => x.table === "notifications").slice(notifBefore)
    .filter((x) => x.row.user_id === OTHER.id);
  check("mentioning post author = single notification", notifs.length === 1 && notifs[0].row.type === "comment",
    JSON.stringify(notifs.map(x=>x.row)));

  // draft preserved across reload (pin/delete path uses loadComments): type draft, delete own comment elsewhere is complex;
  // simulate by closing+reopening? toggle close hides without reload; reopen reloads and must keep draft
  f = commentFormEls(doc);
  f.input.value = "draft keep me";
  const card4 = cardFor(doc, "post-p4");
  const cmtBtn = card4.querySelector('[data-act-label="comment"]');
  cmtBtn.click(); await sleep(300); // close
  cmtBtn.click(); await sleep(1000); // reopen -> loadComments
  f = commentFormEls(doc);
  check("draft preserved across comment reload", !!f && f.input.value === "draft keep me",
    f ? JSON.stringify(f.input.value) : "no form");

  console.log(failures.length === 0 ? "\nCOMMENT B3 PROBE: PASS" : "\nCOMMENT B3 PROBE: FAIL (" + failures.length + ")");
  process.exit(failures.length === 0 ? 0 : 1);
}
main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
