#!/usr/bin/env node
/* DigitalSheba — P9 smart helpers probe (batch-4 Phase 3).
 * Boots the real app in jsdom with a stubbed Supabase client and checks:
 *  - feed "For you" ranking: fresh/engaged posts outrank a 6-day-old post
 *    with more raw likes (recency + log engagement, not pure chronology
 *    and not pure Top)
 *  - composer hashtag suggestions from post text + trending tags; tapping
 *    a chip appends the hashtag and the chip then disappears
 *  - spam heuristic: a spammy public post inserts ONE 'Auto-flag:' report
 *    (admin review queue); a normal post and an only_me spam post insert none
 *  - static: migration v66 auto-flag guard, admin auto-flag chip, i18n, CSS
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node smartp9-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v66.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v66.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER];
const NOW = Date.now();
function likes(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ user_id: "99999999-0000-0000-0000-0000000000" + String(i).padStart(2, "0"), type: "like" });
  return out;
}
function mkPost(id, author, content, ageMs, nLikes) {
  return {
    id, user_id: author.id, content, image_url: null, video_url: null,
    audio_url: null, audio_duration: null,
    created_at: new Date(NOW - ageMs).toISOString(), visibility: "public",
    shared_post_id: null, is_edited: false, is_pinned: false,
    status: "published", scheduled_at: null,
    tagged: [], location: null, feeling: null, bg_color: null, is_poll: false,
    group_id: null, page_id: null,
    poll_options: [], poll_votes: [], profiles: { ...author },
    likes: likes(nLikes || 0), comments: [],
  };
}
// Chronological: fresh, mid, old. Raw likes: old(20) > mid(3) > fresh(1).
// Ranked expectation: mid (2h + engagement), fresh (10m), old (6d).
const POSTS = [
  mkPost("post-fresh", OTHER, "Fresh morning walk in Dhaka city #dhaka", 10 * 60000, 1),
  mkPost("post-mid", OTHER, "Cricket practice today with friends #cricket", 2 * 3600000, 3),
  mkPost("post-old", OTHER, "Old viral cricket moment #cricket #dhaka", 6 * 24 * 3600000, 20),
];
const INSERTS = [];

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
  upsert() { return this; }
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
      if (this._in && this._in.col === "shared_post_id") data = [];
      else if (this._eqs.id) data = POSTS.filter((p) => p.id === this._eqs.id);
      else if (this._eqs.status === "scheduled") data = [];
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
  rpc: async () => ({ data: null, error: null }),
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
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => stubClient };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {}; window.scrollBy = () => {};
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
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("cache-buster in index.html", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("migration v66: auto-flag guard, spoof-proof, dedupe kept",
    migration.indexOf("Auto-flag: %") !== -1 &&
    migration.indexOf("invalid auto-flag") !== -1 &&
    migration.indexOf("already reported") !== -1 &&
    migration.indexOf("can_view_post(new.post_id, auth.uid())") !== -1);
  check("app: smart helpers wired",
    appSrc.indexOf("suggestHashtagsForText") !== -1 &&
    appSrc.indexOf("spamSignals") !== -1 &&
    appSrc.indexOf("maybeAutoFlagPost") !== -1 &&
    appSrc.indexOf("rankFeedPosts") !== -1 &&
    appSrc.indexOf("trendingScore") !== -1 &&
    appSrc.indexOf("auto-flag-chip") !== -1);
  check("html: composer suggestion row", html.indexOf('id="ncTagSuggest"') !== -1);
  check("i18n suggested/auto-flag en+bn",
    appSrc.indexOf('suggested_hashtags: "Suggested hashtags"') !== -1 &&
    appSrc.indexOf('suggested_hashtags: "প্রস্তাবিত হ্যাশট্যাগ"') !== -1 &&
    appSrc.indexOf('auto_flagged: "Auto-flagged"') !== -1 &&
    appSrc.indexOf('auto_flagged: "স্বয়ংক্রিয় ফ্ল্যাগ"') !== -1);
  check("css chips", css.indexOf(".nc-tag-chip") !== -1 && css.indexOf(".auto-flag-chip") !== -1);
  check("no auto-ban/hide in flag path",
    appSrc.indexOf("never hides the") !== -1);

  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // ---------- feed ranking ----------
  const order = [...doc.querySelectorAll("#feedList [data-post-id]")]
    .map((c) => c.getAttribute("data-post-id"));
  check("feed ranked mid > fresh > old (not chrono, not raw Top)",
    JSON.stringify(order) === JSON.stringify(["post-mid", "post-fresh", "post-old"]),
    JSON.stringify(order));

  // ---------- composer hashtag suggestions ----------
  doc.getElementById("composerPill").click();
  await sleep(300);
  const ta = doc.getElementById("ncText");
  ta.value = "Cricket cricket practice at the Dhaka stadium this evening";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(900); // debounce 350ms + trending fetch
  const box = doc.getElementById("ncTagSuggest");
  const chips = [...box.querySelectorAll(".nc-tag-chip")].map((c) => c.textContent);
  check("suggestions visible with label", !box.classList.contains("hidden") &&
    box.textContent.indexOf("Suggested hashtags") !== -1, box.textContent.slice(0, 160));
  check("text+trending chip #cricket", chips.some((c) => c.indexOf("#cricket") !== -1), JSON.stringify(chips));
  check("from-text chip #practice", chips.some((c) => c.indexOf("#practice") !== -1), JSON.stringify(chips));
  const practiceChip = [...box.querySelectorAll(".nc-tag-chip")]
    .find((c) => c.textContent.indexOf("#practice") !== -1);
  if (practiceChip) practiceChip.click();
  await sleep(900);
  check("chip tap appends hashtag", ta.value.indexOf("#practice") !== -1, ta.value);
  const chips2 = [...box.querySelectorAll(".nc-tag-chip")].map((c) => c.textContent);
  check("used hashtag chip disappears", !chips2.some((c) => c.indexOf("#practice") !== -1),
    JSON.stringify(chips2));

  // ---------- spam auto-flag: public spam post ----------
  const reportsBefore = INSERTS.filter((x) => x.table === "reports").length;
  ta.value = "FREE MONEY earn money fast https://a.example.com https://b.example.com https://c.example.com";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(100);
  doc.getElementById("composerPostBtn").click();
  await sleep(1200);
  const reports = INSERTS.filter((x) => x.table === "reports");
  check("spam post: exactly one Auto-flag report queued",
    reports.length === reportsBefore + 1 &&
    /^Auto-flag: /.test(reports[reports.length - 1].row.reason) &&
    reports[reports.length - 1].row.post_id === "new-post-id" &&
    reports[reports.length - 1].row.reporter_id === FAKE_USER.id,
    JSON.stringify(reports.map((r) => r.row)));

  // ---------- normal post: no flag ----------
  doc.getElementById("composerPill").click();
  await sleep(300);
  const ta2 = doc.getElementById("ncText");
  ta2.value = "Lovely evening walk by the river with family today";
  ta2.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(100);
  doc.getElementById("composerPostBtn").click();
  await sleep(1200);
  check("normal post: no new report",
    INSERTS.filter((x) => x.table === "reports").length === reports.length);

  // ---------- only_me spam post: no flag (private content not queued) ----------
  doc.getElementById("composerPill").click();
  await sleep(300);
  const onlyMe = doc.querySelector('[data-nc-audience="only_me"]');
  check("audience menu has only_me", !!onlyMe);
  if (onlyMe) onlyMe.click();
  await sleep(100);
  const ta3 = doc.getElementById("ncText");
  ta3.value = "FREE MONEY earn money fast https://a.example.com https://b.example.com https://c.example.com";
  ta3.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(100);
  doc.getElementById("composerPostBtn").click();
  await sleep(1200);
  const postIns = INSERTS.filter((x) => x.table === "posts");
  check("only_me spam post published privately, no report",
    postIns.length >= 1 && postIns[postIns.length - 1].row.visibility === "only_me" &&
    INSERTS.filter((x) => x.table === "reports").length === reports.length,
    JSON.stringify(postIns.map((x) => x.row.visibility)));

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
