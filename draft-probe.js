#!/usr/bin/env node
/* DigitalSheba — Drafts + scheduled posts probe (batch-3 item 5, v8.12).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. As the owner: a not-yet-due scheduled post stays out of the feed and
 *     the profile; a due scheduled post appears (query-time visibility) and
 *     the boot-time publishDueScheduled flips it to 'published'.
 *  B. As the owner: save a draft from the composer (post_drafts insert),
 *     see it in the Drafts modal, resume it (composer text restored, draft
 *     row kept), re-save (update, not a second insert), delete it.
 *  C. As the owner: schedule a post from the composer (posts insert with
 *     status 'scheduled', scheduled_at, created_at = scheduled_at); it stays
 *     out of the feed until due; the Scheduled list shows it; edit its time
 *     (update), Post now (update to published) makes it appear in the feed;
 *     Cancel deletes it. A past time is rejected with an error.
 *  D. As another user: the owner's not-yet-due scheduled post is invisible
 *     in feed/profile (RLS simulated in the stub); a due scheduled post is
 *     visible.
 * Static checks cover migration-v30 (status/scheduled_at columns + check,
 * post_drafts table + 4 owner-only policies, posts_select_all rewrite with
 * the scheduled guard), markup/code, i18n (en+bn), the new CSS rules and
 * ?v=93.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node draft-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v30.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const OTHER = { id: "33333333-4444-5555-6666-777777777777", name: "Other User", username: "other_user", email: "other@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const ADMIN = { id: "99999999-2222-3333-4444-555555555555", name: "Shahid Hossen", username: "shahid_official", email: "shahid@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, is_private: false, role: "super_admin", created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_POSTS, FAKE_COMMENTS, FAKE_NOTIFS, FAKE_PREFS, FAKE_DRAFTS;
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];
let newIdSeq = 0;

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}
function fakePost(id, userId, content, createdAt, pinned, status, scheduledAt) {
  return { id, user_id: userId, content, image_url: null, video_url: null, created_at: createdAt, visibility: "public", shared_post_id: null, is_edited: false, is_pinned: !!pinned, status: status || "published", scheduled_at: scheduledAt || null, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._neq = []; this._order = null; this._onConflict = null; this._lte = []; this._gte = []; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte(c, v) { this._gte.push([c, v]); return this; }
  lte(c, v) { this._lte.push([c, v]); return this; }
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
      for (const [c, v] of this._lte) if (r[c] == null || r[c] > v) return false;
      for (const [c, v] of this._gte) if (r[c] == null || r[c] < v) return false;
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
    if (this._op === "update" || this._op === "delete") {
      const src = this.table === "posts" ? FAKE_POSTS : (this.table === "post_drafts" ? FAKE_DRAFTS : []);
      this._affected = applyFilters(src).map((r) => ({ ...r }));
    }
    if (this._op === "insert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "notifications") {
        FAKE_NOTIFS.push({ id: "n-" + Date.now(), created_at: new Date().toISOString(), is_read: false, ...this._row });
      } else if (this.table === "posts") {
        newIdSeq += 1;
        const row = { id: "post-new-" + newIdSeq, is_pinned: false, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, shared_post_id: null, image_url: null, video_url: null, ...this._row };
        FAKE_POSTS.push(row);
        singleRow = { id: row.id };
      } else if (this.table === "post_drafts") {
        newIdSeq += 1;
        const row = { id: "draft-new-" + newIdSeq, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...this._row };
        FAKE_DRAFTS.push(row);
        singleRow = { id: row.id };
      }
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, row: this._row, filters: this._filters, lte: this._lte, gte: this._gte });
      if (this.table === "posts") {
        applyFilters(FAKE_POSTS).forEach((r) => Object.assign(r, this._row));
      } else if (this.table === "post_drafts") {
        applyFilters(FAKE_DRAFTS).forEach((r) => Object.assign(r, this._row));
      } else if (this.table === "profiles") {
        const target = ALL_PROFILES.find((p) => p.id === eqVal("id"));
        if (target) Object.assign(target, this._row);
        if (CURRENT_PROFILE && CURRENT_PROFILE.id === eqVal("id")) Object.assign(CURRENT_PROFILE, this._row);
        singleRow = target ? { ...target } : null;
      }
    }
    if (this._op === "delete") {
      DELETES.push({ table: this.table, filters: this._filters });
      if (this.table === "posts") {
        const keep = FAKE_POSTS.filter((r) => !applyFilters([r]).length);
        FAKE_POSTS.length = 0; keep.forEach((r) => FAKE_POSTS.push(r));
      } else if (this.table === "post_drafts") {
        const keep = FAKE_DRAFTS.filter((r) => !applyFilters([r]).length);
        FAKE_DRAFTS.length = 0; keep.forEach((r) => FAKE_DRAFTS.push(r));
      }
    }
    if (this._op === "upsert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
    }
    let data = [];
    if ((this._op === "update" || this._op === "delete") && !this._single && this._affected) {
      res({ data: this._affected, error: null, count: this._affected.length }); return undefined;
    }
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
      // RLS simulation for the v30 policy: a not-yet-due scheduled post is
      // visible only to its author (or an admin).
      const now = new Date();
      const visible = FAKE_POSTS.filter((p) => {
        if (p.status === "scheduled" && p.scheduled_at && new Date(p.scheduled_at) > now &&
            p.user_id !== CURRENT_USER.id && !(CURRENT_PROFILE && CURRENT_PROFILE.role === "super_admin")) return false;
        return true;
      });
      data = applyOrder(applyFilters(visible)).map((p) => {
        const author = ALL_PROFILES.find((x) => x.id === p.user_id) || { name: "User" };
        return { ...p, profiles: profileEmbed(author), likes: [], comments: [], poll_options: [], poll_votes: [] };
      });
    } else if (this.table === "post_drafts") {
      data = applyOrder(applyFilters(FAKE_DRAFTS)).map((d) => ({ ...d }));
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
function localInput(d) {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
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
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  FAKE_POSTS = [
    fakePost("post-p1", ME.id, "Old post", "2026-12-01T10:00:00.000Z", false),
    fakePost("post-p2", ME.id, "Middle post", "2026-12-06T10:00:00.000Z", false),
    fakePost("post-p3", ME.id, "Newest post", "2026-12-07T10:00:00.000Z", false),
    fakePost("post-p4", OTHER.id, "Other user post", "2026-12-07T11:00:00.000Z", false),
    // সময় না আসা নির্ধারিত পোস্ট (লেখক: ME) — ফিড/প্রোফাইলে আসবে না
    fakePost("post-s1", ME.id, "Scheduled for later", iso(now + 2 * 3600 * 1000), false, "scheduled", iso(now + 2 * 3600 * 1000)),
    // সময় পার হওয়া নির্ধারিত পোস্ট — দেখা যাবে + বুটে published-এ ফ্লিপ হবে
    fakePost("post-s2", ME.id, "Scheduled but due", iso(now - 3600 * 1000), false, "scheduled", iso(now - 3600 * 1000)),
  ];
  FAKE_COMMENTS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  FAKE_DRAFTS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
  newIdSeq = 0;
}

function feedOrder(doc) {
  return [...doc.querySelectorAll("#feedList .post-card")].map((c) => c.getAttribute("data-post-id"));
}
function profilePostOrder(doc) {
  return [...doc.querySelectorAll("#profilePosts .post-card")].map((c) => c.getAttribute("data-post-id"));
}
function cardFor(doc, postId) {
  return doc.querySelector('#profilePosts .post-card[data-post-id="' + postId + '"]') ||
    doc.querySelector('#feedList .post-card[data-post-id="' + postId + '"]');
}
async function openComposer(doc) {
  doc.getElementById("composerPill").click();
  await sleep(300);
}
async function typeComposerText(doc, text) {
  const ta = doc.getElementById("ncText");
  ta.value = text;
  ta.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  await sleep(150);
}
function draftRows(doc) { return [...doc.querySelectorAll("#draftsList .draft-row")]; }
function schedRows(doc) { return [...doc.querySelectorAll("#schedList .draft-row")]; }
function rowButton(row, label) {
  return [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
}
function rowWithText(rows, text) {
  return rows.find((r) => r.textContent.indexOf(text) !== -1);
}
async function openDraftsModal(doc) {
  doc.getElementById("ncDraftsBtn").click();
  await sleep(900);
}
// #feed-এ hash আগে থেকেই #feed হলে hashchange ফায়ার হয় না — তাই ফিড
// আবার লোড করতে প্রোফাইলে গিয়ে ফিরে আসি
async function reloadFeed(window, doc) {
  navTo(window, "#profile/" + CURRENT_PROFILE.id);
  await sleep(900);
  navTo(window, "#feed");
  await sleep(1200);
}
async function submitSchedForm(doc, when) {
  const input = doc.getElementById("schedInput");
  input.value = localInput(when);
  doc.getElementById("schedForm").dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v30 content",
    migSrc.indexOf("add column if not exists status text not null default 'published'") !== -1 &&
    migSrc.indexOf("check (status in ('published', 'scheduled'))") !== -1 &&
    migSrc.indexOf("add column if not exists scheduled_at timestamptz") !== -1 &&
    migSrc.indexOf("create table if not exists public.post_drafts") !== -1 &&
    migSrc.indexOf('create policy "post_drafts_select_own"') !== -1 &&
    migSrc.indexOf('create policy "post_drafts_insert_own"') !== -1 &&
    migSrc.indexOf('create policy "post_drafts_update_own"') !== -1 &&
    migSrc.indexOf('create policy "post_drafts_delete_own"') !== -1 &&
    migSrc.indexOf("idx_posts_scheduled") !== -1 &&
    migSrc.indexOf("scheduled_at <= now()") !== -1 &&
    migSrc.indexOf('create policy "posts_select_all"') !== -1);
  check("app.js has draft/schedule code",
    appSrc.indexOf("isDuePost") !== -1 && appSrc.indexOf("publishDueScheduled") !== -1 &&
    appSrc.indexOf("saveDraftFromComposer") !== -1 && appSrc.indexOf("openDraftsModal") !== -1 &&
    appSrc.indexOf("resumeDraft") !== -1 && appSrc.indexOf('from("post_drafts")') !== -1 &&
    appSrc.indexOf('status: "scheduled"') !== -1 && appSrc.indexOf("scheduled_at: at.toISOString()") !== -1 &&
    appSrc.indexOf("created_at: at.toISOString()") !== -1 &&
    appSrc.indexOf("status, scheduled_at") !== -1 && appSrc.indexOf("status: p.status") !== -1);
  check("markup has composer buttons + modals + menu item",
    html.indexOf('id="ncSaveDraftBtn"') !== -1 && html.indexOf('id="ncScheduleBtn"') !== -1 &&
    html.indexOf('id="ncDraftsBtn"') !== -1 && html.indexOf('id="scheduleModal"') !== -1 &&
    html.indexOf('id="schedInput"') !== -1 && html.indexOf('id="schedForm"') !== -1 &&
    html.indexOf('id="draftsModal"') !== -1 && html.indexOf('id="draftsList"') !== -1 &&
    html.indexOf('id="schedList"') !== -1 && html.indexOf('id="draftsMenuBtn"') !== -1);
  check("i18n keys for drafts/schedule (en+bn)",
    appSrc.indexOf('save_draft: "Save draft"') !== -1 &&
    appSrc.indexOf('draft_saved: "Draft saved"') !== -1 &&
    appSrc.indexOf('schedule_post: "Schedule"') !== -1 &&
    appSrc.indexOf('post_scheduled: "Post scheduled"') !== -1 &&
    appSrc.indexOf('drafts_scheduled: "Drafts & scheduled"') !== -1 &&
    appSrc.indexOf('post_now: "Post now"') !== -1 &&
    appSrc.indexOf('save_draft: "ড্রাফট সংরক্ষণ করুন"') !== -1 &&
    appSrc.indexOf('post_scheduled: "পোস্ট নির্ধারণ করা হয়েছে"') !== -1 &&
    appSrc.indexOf('drafts_scheduled: "ড্রাফট ও নির্ধারিত পোস্ট"') !== -1 &&
    appSrc.indexOf('post_now: "এখনই পোস্ট করুন"') !== -1);
  check("styles.css has draft/schedule rules",
    css.indexOf(".nc-actions") !== -1 && css.indexOf(".draft-row") !== -1 &&
    css.indexOf(".draft-meta") !== -1 && css.indexOf(".draft-time") !== -1 &&
    css.indexOf(".modal-section") !== -1 && css.indexOf(".sched-edit-input") !== -1 &&
    css.indexOf('input[type="datetime-local"]') !== -1);

  // ---------- boot A: owner — scheduled visibility + due flip ----------
  resetState(ME, ME);
  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  // ডিফল্ট Following ট্যাবে নিজের পোস্ট আসে; সময় না আসা s1 আসবে না,
  // সময় পার হওয়া s2 আসবে (query-time) — s2-এর created_at অতীতের বলে
  // সাজানোয় সবার শেষে থাকবে
  const fo = feedOrder(doc);
  check("feed A: not-yet-due scheduled post hidden, due one visible",
    fo.indexOf("post-s1") === -1 && fo.indexOf("post-s2") !== -1 &&
    fo.indexOf("post-p3") !== -1 && fo.indexOf("post-p2") !== -1,
    fo.join(","));
  check("boot A: publishDueScheduled flipped the due post to published",
    UPDATES.some((u) => u.table === "posts" && u.row && u.row.status === "published" &&
      u.filters.some((f) => f[0] === "user_id" && f[1] === ME.id) &&
      u.filters.some((f) => f[0] === "status" && f[1] === "scheduled")) &&
    FAKE_POSTS.find((p) => p.id === "post-s2").status === "published",
    JSON.stringify(UPDATES.map((u) => u.table + ":" + JSON.stringify(u.row))));
  navTo(window, "#profile/" + ME.id);
  await sleep(1200);
  const po = profilePostOrder(doc);
  check("profile A: not-yet-due scheduled post hidden from own profile",
    po.indexOf("post-s1") === -1 && po.indexOf("post-s2") !== -1, po.join(","));

  // ---------- boot A2: draft save / resume / re-save / delete ----------
  await openComposer(doc);
  await typeComposerText(doc, "My draft text for later");
  doc.getElementById("ncSaveDraftBtn").click();
  await sleep(900);
  const draftIns = INSERTS.find((x) => x.table === "post_drafts");
  check("draft A: Save draft inserts a post_drafts row",
    !!draftIns && draftIns.row.content === "My draft text for later" &&
    draftIns.row.user_id === ME.id,
    JSON.stringify(INSERTS.map((x) => x.table)));
  check("draft A: draft row exists in data", FAKE_DRAFTS.length === 1 && FAKE_DRAFTS[0].content === "My draft text for later");
  await openDraftsModal(doc);
  check("draft A: Drafts modal lists the draft",
    draftRows(doc).length === 1 && draftRows(doc)[0].textContent.indexOf("My draft text for later") !== -1,
    draftRows(doc).map((r) => r.textContent.slice(0, 60)).join(" | "));
  check("draft A: no scheduled posts yet except the fixture's own one",
    schedRows(doc).length === 1 && schedRows(doc)[0].textContent.indexOf("Scheduled for later") !== -1,
    schedRows(doc).map((r) => r.textContent.slice(0, 60)).join(" | "));
  const resumeBtn = rowButton(draftRows(doc)[0], "Resume");
  check("draft A: Resume button present", !!resumeBtn);
  if (resumeBtn) { resumeBtn.click(); await sleep(900); }
  check("draft A: resume restores composer text",
    doc.getElementById("ncText").value === "My draft text for later",
    doc.getElementById("ncText").value);
  check("draft A: resume does NOT delete the draft row (kept until publish)",
    FAKE_DRAFTS.length === 1);
  // আবার সংরক্ষণ — নতুন সারি নয়, update হবে
  doc.getElementById("ncSaveDraftBtn").click();
  await sleep(900);
  check("draft A: re-saving a resumed draft updates (no second insert)",
    INSERTS.filter((x) => x.table === "post_drafts").length === 1 &&
    UPDATES.some((u) => u.table === "post_drafts" && u.filters.some((f) => f[0] === "id" && f[1] === "draft-new-1")),
    "inserts=" + INSERTS.filter((x) => x.table === "post_drafts").length + " updates=" + JSON.stringify(UPDATES.filter((u) => u.table === "post_drafts")));
  await openDraftsModal(doc);
  const delBtn = rowButton(draftRows(doc)[0], "Delete");
  check("draft A: Delete button present", !!delBtn);
  if (delBtn) { delBtn.click(); await sleep(900); }
  check("draft A: delete removes the draft",
    FAKE_DRAFTS.length === 0 && DELETES.some((x) => x.table === "post_drafts"),
    "drafts=" + FAKE_DRAFTS.length);

  // ---------- boot A3: schedule / edit time / post now / cancel ----------
  await openComposer(doc);
  await typeComposerText(doc, "Scheduled hello post");
  doc.getElementById("ncScheduleBtn").click();
  await sleep(300);
  check("schedule A: Schedule button opens the schedule modal",
    !doc.getElementById("scheduleModal").classList.contains("hidden"));
  await submitSchedForm(doc, new Date(Date.now() + 3 * 3600 * 1000));
  const schedIns = INSERTS.find((x) => x.table === "posts" && x.row && x.row.status === "scheduled");
  check("schedule A: submit inserts a scheduled post",
    !!schedIns && schedIns.row.content === "Scheduled hello post" &&
    !!schedIns.row.scheduled_at && schedIns.row.created_at === schedIns.row.scheduled_at,
    JSON.stringify(schedIns && schedIns.row));
  const schedId = schedIns ? FAKE_POSTS.find((p) => p.content === "Scheduled hello post").id : null;
  await reloadFeed(window, doc);
  check("schedule A: scheduled post NOT in feed before its time",
    feedOrder(doc).indexOf(schedId) === -1, feedOrder(doc).join(","));
  await openDraftsModal(doc);
  const srows = schedRows(doc);
  const helloRow = rowWithText(srows, "Scheduled hello post");
  check("schedule A: Scheduled list shows the post",
    srows.length === 2 && !!helloRow,
    srows.map((r) => r.textContent.slice(0, 80)).join(" | "));
  // সময় বদলান: +5 ঘণ্টা
  const timeInput = helloRow && helloRow.querySelector(".sched-edit-input");
  check("schedule A: edit-time input present with current time", !!timeInput && !!timeInput.value);
  if (timeInput) {
    timeInput.value = localInput(new Date(Date.now() + 5 * 3600 * 1000));
    const saveBtn = rowButton(helloRow, "Save");
    if (saveBtn) { saveBtn.click(); await sleep(900); }
  }
  const schedRow = FAKE_POSTS.find((p) => p.id === schedId);
  check("schedule A: edit time updates scheduled_at (+5h)",
    !!schedRow && new Date(schedRow.scheduled_at).getTime() > Date.now() + 4 * 3600 * 1000,
    schedRow ? schedRow.scheduled_at : "missing");
  // এখনই পোস্ট করুন
  await openDraftsModal(doc);
  const srows2 = schedRows(doc);
  const helloRow2 = rowWithText(srows2, "Scheduled hello post");
  const nowBtn = helloRow2 ? rowButton(helloRow2, "Post now") : null;
  check("schedule A: Post now button present", !!nowBtn);
  if (nowBtn) { nowBtn.click(); await sleep(900); }
  check("schedule A: Post now flips the post to published",
    schedRow.status === "published" && schedRow.scheduled_at === null,
    JSON.stringify({ status: schedRow.status, scheduled_at: schedRow.scheduled_at }));
  await reloadFeed(window, doc);
  check("schedule A: posted-now post appears in feed",
    feedOrder(doc).indexOf(schedId) !== -1, feedOrder(doc).join(","));
  // আরেকটি নির্ধারণ করে বাতিল করি
  await openComposer(doc);
  await typeComposerText(doc, "To be cancelled");
  doc.getElementById("ncScheduleBtn").click();
  await sleep(300);
  await submitSchedForm(doc, new Date(Date.now() + 4 * 3600 * 1000));
  const cancelId = FAKE_POSTS.find((p) => p.content === "To be cancelled").id;
  await openDraftsModal(doc);
  const srows3 = schedRows(doc);
  const cancelRow = rowWithText(srows3, "To be cancelled");
  const cancelBtn = cancelRow ? rowButton(cancelRow, "Cancel") : null;
  check("schedule A: Cancel button present", !!cancelBtn);
  if (cancelBtn) { cancelBtn.click(); await sleep(900); }
  check("schedule A: Cancel deletes the scheduled post",
    !FAKE_POSTS.find((p) => p.id === cancelId) && DELETES.some((x) => x.table === "posts"),
    "posts=" + FAKE_POSTS.length);

  // ---------- boot A4: past time rejected ----------
  await openComposer(doc);
  await typeComposerText(doc, "Past schedule attempt");
  doc.getElementById("ncScheduleBtn").click();
  await sleep(300);
  const beforeCount = INSERTS.filter((x) => x.table === "posts").length;
  await submitSchedForm(doc, new Date(Date.now() - 3600 * 1000));
  check("schedule A: past time shows an error and inserts nothing",
    !doc.getElementById("schedError").classList.contains("hidden") &&
    INSERTS.filter((x) => x.table === "posts").length === beforeCount,
    doc.getElementById("schedError").textContent);

  // ---------- boot B: another user — scheduled post invisible until due ----------
  resetState(OTHER, OTHER);
  window = await boot();
  doc = window.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  // ফিড ট্যাব নেই (2026-12-11): OTHER কাউকে ফলো করে না বলে ডিফল্ট ফিড
  // খালি থাকলে সবার সাম্প্রতিক পোস্টের fallback আসে
  check("feed B: no feed section tabs", !doc.getElementById("feedTabs") && !doc.getElementById("feedSortTabs"));
  await sleep(1200);
  const foB = feedOrder(doc);
  // No Home tab anymore: OTHER's default feed only has own/followed posts,
  // so assert the not-yet-due post is absent here; the due post's visibility
  // to others is asserted on the owner's profile just below.
  check("feed B: owner's not-yet-due scheduled post hidden from others' feed",
    foB.indexOf("post-s1") === -1, foB.join(","));
  navTo(window, "#profile/" + ME.id);
  await sleep(1200);
  const poB = profilePostOrder(doc);
  check("profile B: owner's not-yet-due scheduled post hidden on their profile for others",
    poB.indexOf("post-s1") === -1 && poB.indexOf("post-s2") !== -1, poB.join(","));

  console.log(failures.length === 0 ? "\nDRAFT PROBE: PASS" : "\nDRAFT PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
