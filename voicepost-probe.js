#!/usr/bin/env node
/* DigitalSheba — Voice posts probe (batch-3 item 11, v8.18).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. A seeded voice post renders a real <audio class="post-audio"> player
 *     card with the audio URL and a "1:15" duration label.
 *  B. Composer: the Voice tile starts a MediaRecorder session (stubbed mic),
 *     the recording row shows a live timer, Stop keeps the recording as a
 *     preview player and enables Post; publishing uploads through the
 *     "voice-posts" path and inserts the post with audio_url + audio_duration,
 *     and the new post renders with an audio player in the reloaded feed.
 *  C. Guards: Voice with a photo attached refuses to record (conflict toast,
 *     no recording row); Cancel discards the recording and leaves Post
 *     disabled; a voice-only post with empty text still publishes.
 *  D. Drafts: recording + Save draft inserts a post_drafts row carrying
 *     audio_url + audio_duration; resuming the draft restores the audio
 *     preview player.
 * Static checks cover migration-v35 (posts + post_drafts audio_url /
 * audio_duration), markup/code, i18n (en+bn), the .post-audio-wrap /
 * .nc-voice-rec-row CSS rules and ?v=99.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node voicepost-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v35.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const OTHER = { id: "33333333-4444-5555-6666-777777777777", name: "Other User", username: "other_user", email: "other@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const ADMIN = { id: "99999999-2222-3333-4444-555555555555", name: "Shahid Hossen", username: "shahid_official", email: "shahid@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, is_private: false, role: "super_admin", created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_POSTS, FAKE_COMMENTS, FAKE_NOTIFS, FAKE_PREFS, FAKE_DRAFTS;
let newIdSeq = 0;
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}
function fakePost(id, userId, content, createdAt, audioUrl, audioDuration) {
  return { id, user_id: userId, content, image_url: null, video_url: null, audio_url: audioUrl || null, audio_duration: audioDuration != null ? audioDuration : null, created_at: createdAt, visibility: "public", shared_post_id: null, is_edited: false, is_pinned: false, status: "published", scheduled_at: null, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null };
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
      } else if (this.table === "posts") {
        newIdSeq += 1;
        const row = { id: "post-new-" + newIdSeq, is_pinned: false, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, shared_post_id: null, image_url: null, video_url: null, audio_url: null, audio_duration: null, status: "published", scheduled_at: null, ...this._row };
        FAKE_POSTS.push(row);
        singleRow = { id: row.id };
      } else if (this.table === "post_drafts") {
        newIdSeq += 1;
        const row = { id: "draft-new-" + newIdSeq, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...this._row };
        FAKE_DRAFTS.push(row);
        singleRow = { id: row.id };
      } else if (this.table === "comments") {
        FAKE_COMMENTS.push({ id: "c-new-" + FAKE_COMMENTS.length, created_at: new Date().toISOString(), is_edited: false, is_pinned: false, image_url: null, ...this._row });
      }
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, row: this._row, filters: this._filters });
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
  // MediaRecorder stub that really fires ondataavailable + onstop, so the
  // composer's start/stop flow can be driven end-to-end.
  window.MediaRecorder = class {
    constructor(stream, opts) {
      this.state = "inactive";
      this.stream = stream;
      this.mimeType = (opts && opts.mimeType) || "audio/webm";
      this.ondataavailable = null;
      this.onstop = null;
    }
    static isTypeSupported() { return true; }
    start() {
      this.state = "recording";
      const self = this;
      setTimeout(function () {
        if (self.ondataavailable) self.ondataavailable({ data: new window.Blob(["voice-data-chunk"], { type: self.mimeType }) });
      }, 10);
    }
    stop() {
      this.state = "inactive";
      const self = this;
      setTimeout(function () { if (self.onstop) self.onstop(); }, 10);
    }
    addEventListener() {}
  };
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
    fakePost("post-p1", ME.id, "Old text post", "2026-12-01T10:00:00.000Z"),
    fakePost("post-p2", ME.id, "Middle post", "2026-12-06T10:00:00.000Z"),
    fakePost("post-v1", ME.id, "My morning voice note", "2026-12-07T09:00:00.000Z", "https://example.com/voice1.webm", 75),
    fakePost("post-v2", OTHER.id, "Other user's voice note", "2026-12-07T09:30:00.000Z", "https://example.com/voice2.webm", 45),
    fakePost("post-p3", ME.id, "Newest post", "2026-12-07T10:00:00.000Z"),
  ];
  FAKE_COMMENTS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  FAKE_DRAFTS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
}

function feedOrder(doc) {
  return [...doc.querySelectorAll("#feedList .post-card")].map((c) => c.getAttribute("data-post-id"));
}
function cardFor(doc, postId) {
  return doc.querySelector('#profilePosts .post-card[data-post-id="' + postId + '"]') ||
    doc.querySelector('#feedList .post-card[data-post-id="' + postId + '"]');
}
function audioInCard(doc, postId) {
  const card = cardFor(doc, postId);
  return card ? card.querySelector("audio.post-audio") : null;
}
async function openComposer(doc) {
  doc.getElementById("composerPill").click();
  await sleep(300);
}
// #feed-এ hash আগে থেকেই #feed হলে hashchange ফায়ার হয় না — তাই ফিড
// আবার লোড করতে প্রোফাইলে গিয়ে ফিরে আসি
async function reloadFeed(window, doc) {
  navTo(window, "#profile/" + CURRENT_PROFILE.id);
  await sleep(900);
  navTo(window, "#feed");
  await sleep(1200);
}
function setFileInput(window, input, name, type) {
  const file = new window.File([new window.Uint8Array(1000)], name, { type: type || "image/jpeg" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
  return file;
}
async function recordVoice(doc, ms) {
  doc.getElementById("ncVoiceTile").click();
  await sleep(ms || 700);
}
function draftRows(doc) { return [...doc.querySelectorAll("#draftsList .draft-row")]; }
function rowButton(row, label) {
  return [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  check("?v=99 cache-buster in index.html", html.indexOf("styles.css?v=99") !== -1 && html.indexOf("app.js?v=99") !== -1);
  check("sw.js CACHE_VERSION v99", swSrc.indexOf('CACHE_VERSION = "v99"') !== -1 && swSrc.indexOf("styles.css?v=99") !== -1 && swSrc.indexOf("app.js?v=99") !== -1);
  check("migration-v35 content",
    migSrc.indexOf("alter table public.posts") !== -1 &&
    migSrc.indexOf("add column if not exists audio_url text") !== -1 &&
    migSrc.indexOf("add column if not exists audio_duration integer") !== -1 &&
    migSrc.indexOf("alter table public.post_drafts") !== -1);
  check("app.js has voice-post code",
    appSrc.indexOf("startPostVoiceRecording") !== -1 && appSrc.indexOf("stopPostVoiceRecording") !== -1 &&
    appSrc.indexOf("cancelPostVoiceRecording") !== -1 && appSrc.indexOf("pickAudioMime") !== -1 &&
    appSrc.indexOf('uploadMediaFile(ncState.audioFile, "voice-posts", 25)') !== -1 &&
    appSrc.indexOf("audio_url, audio_duration") !== -1 && appSrc.indexOf("audio_url: p.audio_url") !== -1 &&
    appSrc.indexOf("VOICE_POST_MAX_MS") !== -1 && appSrc.indexOf("post-audio") !== -1);
  check("markup has voice tile + recording row + preview audio",
    html.indexOf('id="ncVoiceTile"') !== -1 && html.indexOf('id="ncVoiceRecRow"') !== -1 &&
    html.indexOf('id="ncVoiceRecTime"') !== -1 && html.indexOf('id="ncVoiceStopBtn"') !== -1 &&
    html.indexOf('id="ncVoiceCancelBtn"') !== -1 && html.indexOf('id="ncPreviewAudio"') !== -1);
  check("i18n keys for voice posts (en+bn)",
    appSrc.indexOf('voice: "Voice"') !== -1 &&
    appSrc.indexOf('voice_post: "Voice post"') !== -1 &&
    appSrc.indexOf('record_voice: "Record a voice post"') !== -1 &&
    appSrc.indexOf('voice_recording: "Recording…"') !== -1 &&
    appSrc.indexOf('voice_too_long: "Voice posts are up to 5 minutes"') !== -1 &&
    appSrc.indexOf('voice_media_conflict: "Voice posts work on their own') !== -1 &&
    appSrc.indexOf('draft_voice: "Voice post"') !== -1 &&
    appSrc.indexOf('voice: "ভয়েস"') !== -1 &&
    appSrc.indexOf('voice_post: "ভয়েস পোস্ট"') !== -1 &&
    appSrc.indexOf('draft_voice: "ভয়েস পোস্ট"') !== -1);
  check("styles.css has voice-post rules",
    css.indexOf(".post-audio-wrap") !== -1 && css.indexOf(".post-audio") !== -1 &&
    css.indexOf(".nc-voice-rec-row") !== -1 && css.indexOf(".rec-dot") !== -1 &&
    css.indexOf(".post-audio-dur") !== -1 && css.indexOf("@keyframes rec-pulse") !== -1);

  // ---------- boot A: owner — seeded voice post renders + record/publish ----------
  resetState(ME, ME);
  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  const v1 = audioInCard(doc, "post-v1");
  check("feed A: seeded voice post renders an audio player",
    !!v1 && v1.getAttribute("src") === "https://example.com/voice1.webm",
    v1 ? v1.outerHTML.slice(0, 120) : "no audio element");
  const v1dur = cardFor(doc, "post-v1") && cardFor(doc, "post-v1").querySelector(".post-audio-dur");
  check("feed A: voice post shows 1:15 duration label", !!v1dur && v1dur.textContent.trim() === "1:15", v1dur ? v1dur.textContent : "no label");
  check("feed A: text post has no audio player", !audioInCard(doc, "post-p3"));

  // record → stop → preview → publish (voice-only, empty text)
  await openComposer(doc);
  check("composer A: Voice tile present", !!doc.getElementById("ncVoiceTile"));
  await recordVoice(doc);
  const recRow = doc.getElementById("ncVoiceRecRow");
  check("composer A: recording row shows after Voice tile",
    !recRow.classList.contains("hidden") && doc.getElementById("ncVoiceRecTime").textContent.trim().length > 0,
    "row hidden=" + recRow.classList.contains("hidden"));
  doc.getElementById("ncVoiceStopBtn").click();
  await sleep(900);
  check("composer A: recording row hides after Stop", recRow.classList.contains("hidden"));
  const prevAud = doc.getElementById("ncPreviewAudio");
  check("composer A: preview audio player shows the recording",
    !prevAud.classList.contains("hidden") && (prevAud.getAttribute("src") || "").indexOf("blob:fake") === 0,
    "src=" + prevAud.getAttribute("src"));
  check("composer A: Post enabled with voice only (empty text)", !doc.getElementById("composerPostBtn").disabled);
  doc.getElementById("composerPostBtn").click();
  await sleep(1200);
  const postIns = INSERTS.filter((x) => x.table === "posts").pop();
  check("publish A: post insert carries audio_url + audio_duration",
    !!postIns && postIns.row.audio_url === "https://example.com/x" &&
    typeof postIns.row.audio_duration === "number" && postIns.row.audio_duration >= 1 &&
    !postIns.row.video_url && !postIns.row.image_url,
    postIns ? JSON.stringify(postIns.row) : "no insert");
  const newId = postIns && FAKE_POSTS.length ? FAKE_POSTS[FAKE_POSTS.length - 1].id : null;
  await reloadFeed(window, doc);
  check("feed A: published voice post renders with audio player",
    !!newId && !!audioInCard(doc, newId) && audioInCard(doc, newId).getAttribute("src") === "https://example.com/x",
    "newId=" + newId + " order=" + feedOrder(doc).join(","));

  // ---------- conflict: photo attached → Voice tile refuses ----------
  await openComposer(doc);
  setFileInput(window, doc.getElementById("ncPhotoFile"), "pic.jpg");
  await sleep(400);
  check("conflict A: photo preview shows before Voice attempt", !doc.getElementById("ncPreview").classList.contains("hidden"));
  await recordVoice(doc);
  check("conflict A: Voice tile refuses while a photo is attached",
    doc.getElementById("ncVoiceRecRow").classList.contains("hidden"),
    "rec row visible despite photo");
  doc.getElementById("composerCloseBtn").click();
  await sleep(400);

  // ---------- cancel: recording discarded, Post stays disabled ----------
  await openComposer(doc);
  await recordVoice(doc);
  check("cancel A: recording started", !doc.getElementById("ncVoiceRecRow").classList.contains("hidden"));
  doc.getElementById("ncVoiceCancelBtn").click();
  await sleep(600);
  check("cancel A: row hides after Cancel", doc.getElementById("ncVoiceRecRow").classList.contains("hidden"));
  check("cancel A: no preview audio after Cancel", doc.getElementById("ncPreviewAudio").classList.contains("hidden"));
  check("cancel A: Post stays disabled after Cancel", doc.getElementById("composerPostBtn").disabled);
  doc.getElementById("composerCloseBtn").click();
  await sleep(400);

  // ---------- draft: record + Save draft → resume restores audio ----------
  await openComposer(doc);
  await recordVoice(doc);
  doc.getElementById("ncVoiceStopBtn").click();
  await sleep(900);
  doc.getElementById("ncSaveDraftBtn").click();
  await sleep(1200);
  const draftIns = INSERTS.filter((x) => x.table === "post_drafts").pop();
  check("draft A: Save draft inserts post_drafts with audio_url + audio_duration",
    !!draftIns && draftIns.row.audio_url === "https://example.com/x" &&
    typeof draftIns.row.audio_duration === "number" && draftIns.row.audio_duration >= 1,
    draftIns ? JSON.stringify(draftIns.row) : "no insert");
  check("draft A: draft row exists in data", FAKE_DRAFTS.length === 1 && FAKE_DRAFTS[0].audio_url === "https://example.com/x");
  await openComposer(doc);
  doc.getElementById("ncDraftsBtn").click();
  await sleep(900);
  const drows = draftRows(doc);
  check("draft A: drafts modal lists the voice draft", drows.length === 1 && drows[0].textContent.indexOf("Voice post") !== -1, drows.map((r) => r.textContent.slice(0, 60)).join(" | "));
  const resumeBtn = drows.length ? rowButton(drows[0], "Resume") : null;
  check("draft A: Resume button present", !!resumeBtn);
  if (resumeBtn) { resumeBtn.click(); await sleep(900); }
  const resumedAud = doc.getElementById("ncPreviewAudio");
  check("draft A: resumed draft restores the audio preview player",
    !resumedAud.classList.contains("hidden") && resumedAud.getAttribute("src") === "https://example.com/x",
    "src=" + resumedAud.getAttribute("src"));
  check("draft A: Post enabled for resumed voice draft", !doc.getElementById("composerPostBtn").disabled);

  // ---------- boot B: other user sees the public voice post too ----------
  resetState(OTHER, OTHER);
  window = await boot();
  doc = window.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  const v1b = audioInCard(doc, "post-v2");
  check("feed B: other user sees their own voice post player",
    !!v1b && v1b.getAttribute("src") === "https://example.com/voice2.webm");
  const v2dur = cardFor(doc, "post-v2") && cardFor(doc, "post-v2").querySelector(".post-audio-dur");
  check("feed B: other user's voice post shows 0:45 duration label", !!v2dur && v2dur.textContent.trim() === "0:45", v2dur ? v2dur.textContent : "no label");

  console.log(failures.length === 0 ? "\nVOICE POST PROBE: PASS" : "\nVOICE POST PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
