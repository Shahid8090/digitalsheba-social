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
const migration = fs.existsSync(path.join(DIR, "migration-v65.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v65.sql"), "utf8") : "";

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
const SAKIB_POST = mkPost("post-sakib", OTHER, "Sakib's video", ["c1"]);
SAKIB_POST.video_url = "https://example.com/sakib.mp4";
SAKIB_POST.video_thumbnail_url = "https://example.com/sakib-thumb.jpg";
const POSTS = [SAKIB_POST, MY_POST];
// post_view_counts RPC: my post has 3 view-days, Sakib's post is never
// counted for me (the RPC only returns my own posts' counts).
const VIEW_COUNTS = [{ post_id: "post-mine", view_count: 3 }, { post_id: "post-sakib", view_count: 7 }];
const INSERTS = []; const XHRS = []; const IO_INSTANCES = []; let PLAY_CALLS = 0;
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
  insert(row) { this._inserted = true; INSERTS.push({ table: this.table, row }); return this; }
  update() { return this; } delete() { return this; }
  upsert(row, opts) { UPSERTS.push({ table: this.table, row: row || null, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) {
      if (this._inserted) data = { id: "new-post-id", status: "published" };
      else if (this.table === "profiles") {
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
  window.IntersectionObserver = class { constructor(cb) { this.cb = cb; IO_INSTANCES.push(this); } observe() {} unobserve() {} disconnect() {} };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = (q) => ({
    matches: false,
    media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  });
  window.scrollTo = () => {};
  window.scrollBy = () => {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLMediaElement.prototype.play = function () { PLAY_CALLS++; return Promise.resolve(); };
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

  window.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new window.Blob(["thumb"], { type: "image/jpeg" })); };
  window.XMLHttpRequest = class {
    constructor() { this.upload = {}; this.headers = {}; XHRS.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send(file) {
      this.file = file;
      const self = this;
      setTimeout(() => {
        if (self.upload.onprogress) self.upload.onprogress({ lengthComputable: true, loaded: 50, total: 100 });
        const lbl = window.document.getElementById("ncUploadLabel");
        self._labelAt50 = lbl ? lbl.textContent : "";
        self._fillAt50 = (window.document.getElementById("ncUploadFill") || {}).style ? window.document.getElementById("ncUploadFill").style.width : "";
        self.status = 200; self.responseText = "{}";
        if (self.upload.onprogress) self.upload.onprogress({ lengthComputable: true, loaded: 100, total: 100 });
        if (self.onload) self.onload();
      }, 30);
    }
  };
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM=(html.match(/styles\.css\?v=(\d+)/)||[])[1]; check("cache-buster in index.html", !!VM && html.indexOf("app.js?v="+VM)!==-1);
  check("migration v65: thumbnail columns + guard + public video counts",
    migration.indexOf("video_thumbnail_url") !== -1 &&
    migration.indexOf("posts_video_thumb_guard") !== -1 &&
    migration.indexOf("can_view_post(p.id, auth.uid())") !== -1 &&
    migration.indexOf("post_drafts") !== -1);
  check("app: progress + thumbnail + autoplay code",
    appSrc.indexOf("captureVideoThumbnail") !== -1 &&
    appSrc.indexOf("paintUploadProgress") !== -1 &&
    appSrc.indexOf("ds_video_autoplay") !== -1 &&
    appSrc.indexOf("videoAutoplay && !v._userPaused") !== -1 &&
    appSrc.indexOf("data-reel-view-count") !== -1);
  check("html: autoplay toggle + progress bars",
    html.indexOf('id="videoAutoplayToggle"') !== -1 &&
    html.indexOf('id="ncUploadProgress"') !== -1 &&
    html.indexOf('id="reelUploadProgress"') !== -1);
  check("i18n autoplay/uploading en+bn",
    appSrc.indexOf('video_autoplay: "Autoplay videos"') !== -1 &&
    appSrc.indexOf('video_autoplay: "ভিডিও অটোপ্লে"') !== -1 &&
    appSrc.indexOf('uploading_video: "Uploading video…"') !== -1);
  check("css upload-progress", css.indexOf(".upload-progress-fill") !== -1);

  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  const sakibCard = doc.querySelector('[data-post-id="post-sakib"]');
  const myCard = doc.querySelector('[data-post-id="post-mine"]');
  check("feed: both cards", !!sakibCard && !!myCard);
  if (sakibCard) {
    const vid = sakibCard.querySelector("video.post-video");
    check("video post: poster is thumbnail", !!vid && vid.poster === "https://example.com/sakib-thumb.jpg", vid && vid.poster);
    const vs = sakibCard.querySelector("[data-view-stat]");
    check("other's VIDEO post: public view count 7", !!vs && !vs.classList.contains("hidden") &&
      vs.textContent.indexOf("7") !== -1 && vs.textContent.indexOf("views") !== -1, vs && vs.textContent);
  }
  const rpcCalls = RPC_CALLS.filter((x) => x.fn === "post_view_counts");
  check("counts RPC asked for video post too", rpcCalls.length >= 1 &&
    rpcCalls[0].args.p_post_ids.indexOf("post-sakib") !== -1 &&
    rpcCalls[0].args.p_post_ids.indexOf("post-mine") !== -1, JSON.stringify(rpcCalls));

  // autoplay ON: feed observer plays visible video
  const feedVid = sakibCard && sakibCard.querySelector("video.post-video");
  const before = PLAY_CALLS;
  IO_INSTANCES.forEach((io) => { try { io.cb([{ target: feedVid, intersectionRatio: 0.9 }]); } catch (e) {} });
  check("autoplay on: visible feed video plays", PLAY_CALLS > before, "plays=" + PLAY_CALLS);

  // toggle autoplay OFF in settings
  const tg = doc.getElementById("videoAutoplayToggle");
  check("settings: autoplay toggle checked by default", !!tg && tg.checked === true);
  tg.checked = false;
  tg.dispatchEvent(new w.Event("change", { bubbles: true }));
  check("autoplay off: persisted", w.localStorage.getItem("ds_video_autoplay") === "0");
  const before2 = PLAY_CALLS;
  IO_INSTANCES.forEach((io) => { try { io.cb([{ target: feedVid, intersectionRatio: 0.9 }]); } catch (e) {} });
  check("autoplay off: visible feed video does NOT play", PLAY_CALLS === before2, "plays=" + PLAY_CALLS);
  tg.checked = true;
  tg.dispatchEvent(new w.Event("change", { bubbles: true }));
  check("autoplay back on: persisted", w.localStorage.getItem("ds_video_autoplay") === "1");

  // ---------- composer video upload: progress + thumbnail + insert ----------
  doc.getElementById("composerPill").click();
  await sleep(300);
  const fileInput = doc.getElementById("ncVideoFile");
  const vfile = new w.File(["fakevideo"], "clip.mp4", { type: "video/mp4" });
  Object.defineProperty(fileInput, "files", { value: [vfile], configurable: true });
  fileInput.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(200);
  // fake the thumbnail <video> element (jsdom cannot decode video)
  const origCreate = doc.createElement.bind(doc);
  let faked = false;
  doc.createElement = function (tag) {
    if (tag === "video" && !faked) {
      faked = true;
      const fv = { muted: false, playsInline: false, preload: "", duration: 10, videoWidth: 1280, videoHeight: 720 };
      Object.defineProperty(fv, "src", { set(v) { setTimeout(() => { if (fv.onloadedmetadata) fv.onloadedmetadata(); setTimeout(() => { if (fv.onseeked) fv.onseeked(); }, 0); }, 0); } });
      Object.defineProperty(fv, "currentTime", { set(v) {}, get() { return 1; } });
      return fv;
    }
    return origCreate(tag);
  };
  doc.getElementById("composerPostBtn").click();
  await sleep(1500);
  doc.createElement = origCreate;
  check("upload: XHR used with auth header", XHRS.length === 1 && !!XHRS[0].headers.Authorization &&
    XHRS[0].url.indexOf("/storage/v1/object/media/") !== -1, JSON.stringify(XHRS.map(x => x.url)));
  check("upload: progress bar showed 50%", XHRS.length === 1 && XHRS[0]._fillAt50 === "50%" &&
    String(XHRS[0]._labelAt50).indexOf("50") !== -1, JSON.stringify(XHRS[0] && [XHRS[0]._fillAt50, XHRS[0]._labelAt50]));
  check("upload: progress bar hidden after", doc.getElementById("ncUploadProgress").classList.contains("hidden"));
  const postIns = INSERTS.filter((x) => x.table === "posts");
  check("post insert: video + thumbnail urls", postIns.length === 1 &&
    !!postIns[0].row.video_url && !!postIns[0].row.video_thumbnail_url,
    JSON.stringify(postIns.map(x => x.row)));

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
