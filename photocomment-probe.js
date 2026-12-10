#!/usr/bin/env node
/* DigitalSheba — Photo comments probe (batch-3 item 8, v8.15).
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v33.sql"), "utf8");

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
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("current ?v= cache-buster in index.html", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v33 content",
    migSrc.indexOf("alter table public.comments") !== -1 &&
    migSrc.indexOf("add column if not exists image_url text") !== -1);
  check("app.js has photo-comment code",
    appSrc.indexOf('uploadImageTo(photoFile, "comment-photos")') !== -1 &&
    appSrc.indexOf("comment-attach-btn") !== -1 &&
    appSrc.indexOf("comment-photo-preview") !== -1 &&
    appSrc.indexOf('class="comment-image"') !== -1 &&
    appSrc.indexOf("id, content, image_url, created_at, user_id, parent_id") !== -1 &&
    appSrc.indexOf("row.image_url = imageUrl") !== -1);
  check("i18n keys for photo comments (en+bn)",
    appSrc.indexOf('attach_photo: "Attach photo"') !== -1 &&
    appSrc.indexOf('remove_photo: "Remove photo"') !== -1 &&
    appSrc.indexOf('only_images_allowed: "Only image files are allowed"') !== -1 &&
    appSrc.indexOf('attach_photo: "ছবি যোগ করুন"') !== -1 &&
    appSrc.indexOf('remove_photo: "ছবি সরান"') !== -1 &&
    appSrc.indexOf('only_images_allowed: "শুধু ছবির ফাইল দেওয়া যায়"') !== -1);
  check("styles.css has photo-comment rules",
    css.indexOf(".comment-image") !== -1 && css.indexOf(".comment-attach-btn") !== -1 &&
    css.indexOf(".comment-photo-preview") !== -1 && css.indexOf(".comment-photo-remove") !== -1);

  // ---------- boot A: existing photo comment renders + lightbox ----------
  resetState(ME, ME);
  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  navTo(window, "#profile/" + ME.id);
  await sleep(1200);
  const p2card = cardFor(doc, "post-p2");
  check("profile A: own post loads", !!p2card);
  await openComments(doc, "post-p2");
  const photoRow = commentRowFor(doc, "Look at this");
  check("comments A: photo comment row renders", !!photoRow);
  const photoImg = photoRow && photoRow.querySelector("img.comment-image");
  check("comments A: photo comment has .comment-image thumbnail with the photo URL",
    !!photoImg && photoImg.getAttribute("src") === "https://example.com/photo1.jpg",
    photoImg ? photoImg.getAttribute("src") : "no img");
  if (photoImg) { photoImg.click(); await sleep(300); }
  check("comments A: clicking the thumbnail opens the lightbox with the photo",
    !doc.getElementById("lightbox").classList.contains("hidden") &&
    doc.getElementById("lightboxImg").getAttribute("src") === "https://example.com/photo1.jpg",
    doc.getElementById("lightboxImg").getAttribute("src") || "lightbox hidden");
  // লাইটবক্স বন্ধ করে ফর্মের পরীক্ষা চালাই
  doc.getElementById("lightboxClose").click();
  await sleep(200);

  // ---------- boot A2: attach + text + photo submit ----------
  let f = commentFormEls(doc);
  check("form A: attach button + hidden file input + preview present",
    !!f && !!f.attachBtn && !!f.fileInput && !!f.preview && !!f.sendBtn,
    f ? "missing: " + ["attachBtn", "fileInput", "preview", "sendBtn"].filter((k) => !f[k]).join(",") : "no form");
  check("form A: preview hidden before picking a file", !!f && f.preview.classList.contains("hidden"));
  setFileInput(window, f.fileInput, "shot.jpg");
  await sleep(200);
  check("form A: picking an image shows the preview with a blob URL",
    !f.preview.classList.contains("hidden") && (f.preview.querySelector("img").getAttribute("src") || "").indexOf("blob:") === 0,
    f.preview.querySelector("img").getAttribute("src") || "no src");
  f.input.value = "Nice shot!";
  f.sendBtn.click();
  await sleep(1200);
  const ins1 = INSERTS.filter((x) => x.table === "comments").pop();
  check("submit A: comment inserted with text + image_url from the upload",
    !!ins1 && ins1.row.content === "Nice shot!" && ins1.row.image_url === "https://example.com/x",
    ins1 ? JSON.stringify(ins1.row) : "no insert");
  const newRow = commentRowFor(doc, "Nice shot!");
  check("submit A: new photo comment renders in the thread with its thumbnail",
    !!newRow && !!newRow.querySelector("img.comment-image") &&
    newRow.querySelector("img.comment-image").getAttribute("src") === "https://example.com/x",
    newRow ? newRow.textContent.slice(0, 80) : "row missing");

  // ---------- boot A3: photo-only comment + preview remove ----------
  f = commentFormEls(doc);
  setFileInput(window, f.fileInput, "only-photo.jpg");
  await sleep(200);
  check("form A3: preview shows for the photo-only comment", !f.preview.classList.contains("hidden"));
  // প্রিভিউ সরিয়ে দিলে ফটো ছাড়া পাঠানো যাবে না (খালি টেক্সট + ফটো নেই)
  const rmBtn = f.preview.querySelector(".comment-photo-remove");
  check("form A3: preview remove button present", !!rmBtn);
  if (rmBtn) { rmBtn.click(); await sleep(200); }
  check("form A3: removing the preview hides it and clears the photo",
    f.preview.classList.contains("hidden"));
  const insBefore = INSERTS.filter((x) => x.table === "comments").length;
  f.input.value = "";
  f.sendBtn.click();
  await sleep(800);
  check("form A3: empty text + no photo sends nothing",
    INSERTS.filter((x) => x.table === "comments").length === insBefore);
  // এবার সত্যিই শুধু ছবি পাঠাই
  setFileInput(window, f.fileInput, "only-photo.jpg");
  await sleep(200);
  f.input.value = "";
  f.sendBtn.click();
  await sleep(1200);
  const ins2 = INSERTS.filter((x) => x.table === "comments").pop();
  check("submit A3: photo-only comment inserts with empty content + image_url",
    !!ins2 && ins2.row.content === "" && ins2.row.image_url === "https://example.com/x",
    ins2 ? JSON.stringify(ins2.row) : "no insert");

  // ---------- boot A4: reply with a photo ----------
  const c1row = commentRowFor(doc, "First comment by other");
  const replyBtn = c1row && [...c1row.querySelectorAll(".c-act-btn")].find((b) => b.textContent.trim() === "Reply");
  check("reply A: Reply button on a comment", !!replyBtn);
  if (replyBtn) { replyBtn.click(); await sleep(300); }
  f = commentFormEls(doc);
  check("reply A: reply chip shows after Reply", !!f && !f.wrap.querySelector("[data-reply-chip]").classList.contains("hidden"));
  setFileInput(window, f.fileInput, "reply-pic.jpg");
  await sleep(200);
  f.input.value = "reply with pic";
  f.sendBtn.click();
  await sleep(1200);
  const ins3 = INSERTS.filter((x) => x.table === "comments").pop();
  check("reply A: photo reply inserts parent_id + image_url",
    !!ins3 && ins3.row.parent_id === "c1" && ins3.row.image_url === "https://example.com/x" && ins3.row.content === "reply with pic",
    ins3 ? JSON.stringify(ins3.row) : "no insert");

  // ---------- boot B: text-only comment still works (regression) ----------
  const insBeforeB = INSERTS.filter((x) => x.table === "comments").length;
  f = commentFormEls(doc);
  f.input.value = "Plain text comment";
  f.sendBtn.click();
  await sleep(1200);
  const ins4 = INSERTS.filter((x) => x.table === "comments").pop();
  check("regression B: text-only comment inserts with no image_url",
    !!ins4 && ins4.row.content === "Plain text comment" && !ins4.row.image_url,
    ins4 ? JSON.stringify(ins4.row) : "no insert");
  check("regression B: plain comment renders without an image",
    !!commentRowFor(doc, "Plain text comment") && !commentRowFor(doc, "Plain text comment").querySelector("img.comment-image"));

  console.log(failures.length === 0 ? "\nPHOTO COMMENT PROBE: PASS" : "\nPHOTO COMMENT PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
