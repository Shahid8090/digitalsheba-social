#!/usr/bin/env node
/* DigitalSheba — Explore/Trending functional probe (batch-2 item 6, v7.8).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - #explore shows ONLY public posts from the last 7 days (friends-only
 *    posts and posts older than 7 days are excluded)
 *  - ranking is by engagement (likes + 2*comments, newer first on ties)
 *  - the photo grid holds the top photo posts (rank order) with like/comment
 *    counts; clicking a grid photo opens that post
 *  - the Top posts list renders the ranked post cards in the same order
 *  - the count line and the empty states reflect the real result
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=79, sw.js v79).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node explore-probe.js [dir]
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

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const H = 3600000, D = 24 * H;
function likes(n, from) {
  var out = [];
  for (var i = 0; i < n; i++) out.push({ user_id: (from || [OTHER.id, THIRD.id, FAKE_USER.id])[i % 3], type: "like" });
  return out;
}
function comments(n) {
  var out = [];
  for (var i = 0; i < n; i++) out.push({ id: "c" + i });
  return out;
}
function mkPost(id, author, agoMs, vis, img, nLikes, nComments, text) {
  return {
    id: id, user_id: author.id, content: text,
    image_url: img, video_url: null, created_at: new Date(NOW - agoMs).toISOString(), visibility: vis,
    shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null,
    bg_color: null, is_poll: false, group_id: null,
    poll_options: [], poll_votes: [], profiles: { ...author }, likes: likes(nLikes), comments: comments(nComments),
  };
}
// Rank by engagement (likes + 2*comments): P1=11, P2=10, P5=1, P6=0.
// P3 (8 days old) and P4 (friends-only) must NOT appear.
const FAKE_POSTS = [
  mkPost("p6", THIRD, 30 * 60000, "public", null, 0, 0, "P6 fresh but quiet"),
  mkPost("p1", OTHER, 1 * H, "public", "https://example.com/p1.jpg", 5, 3, "P1 top photo post"),
  mkPost("p4", THIRD, 1 * H, "friends", "https://example.com/p4.jpg", 20, 5, "P4 friends-only big"),
  mkPost("p2", THIRD, 2 * H, "public", null, 10, 0, "P2 ten likes"),
  mkPost("p5", OTHER, 3 * H, "public", "https://example.com/p5.jpg", 1, 0, "P5 one like photo"),
  mkPost("p3", OTHER, 8 * D, "public", "https://example.com/p3.jpg", 50, 10, "P3 old viral photo"),
];

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert() { return this; }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...FAKE_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "posts") data = FAKE_POSTS.map((p) => ({ ...p }));
    else data = [];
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
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("explore markup in index.html", html.indexOf('id="page-explore"') !== -1 && html.indexOf('id="exploreGrid"') !== -1 &&
    html.indexOf('id="exploreList"') !== -1 && html.indexOf('id="exploreCount"') !== -1 &&
    html.indexOf('id="exploreEmpty"') !== -1 && html.indexOf('id="explorePhotosEmpty"') !== -1 &&
    html.indexOf('id="exploreLoading"') !== -1);
  check("explore nav entries (sidebar + menu; tab bar has Groups since urgent 7)",
    (html.match(/data-nav="explore"/g) || []).length >= 2, "found " + ((html.match(/data-nav="explore"/g) || []).length));
  check("app.js has explore code", appSrc.indexOf("loadExplore") !== -1 && appSrc.indexOf("EXPLORE_DAYS") !== -1 &&
    appSrc.indexOf("fetchPosts(null, 100, since, before)") !== -1 && appSrc.indexOf('page === "explore"') !== -1 &&
    appSrc.indexOf('"explore"') !== -1);
  check("fetchPosts accepts a since filter", appSrc.indexOf("function fetchPosts(userIds, limit, since, before)") !== -1 &&
    appSrc.indexOf('.gte("created_at", since)') !== -1);
  check("explore filters to public posts only", appSrc.indexOf('p.visibility === "public"') !== -1 &&
    appSrc.indexOf("getTime() >= cutoff") !== -1);
  check("i18n keys for explore (en+bn)", appSrc.indexOf('explore: "Explore"') !== -1 &&
    appSrc.indexOf('explore_count: "{n} trending posts this week"') !== -1 &&
    appSrc.indexOf('explore: "এক্সপ্লোর"') !== -1 && appSrc.indexOf('explore_empty_h: "এখনো কোনো জনপ্রিয় পোস্ট নেই"') !== -1);
  check("explore CSS present", css.indexOf(".explore-sec") !== -1 && css.indexOf(".explore-count") !== -1 &&
    css.indexOf(".explore-photo") !== -1 && css.indexOf(".explore-photo-meta") !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);

  // ---------- boot + open Explore ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  w.location.hash = "#explore";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("explore: page visible", !doc.getElementById("page-explore").classList.contains("hidden"));
  check("explore: loading row hidden after load", doc.getElementById("exploreLoading").classList.contains("hidden"));
  check("explore: count line says 4 trending posts", doc.getElementById("exploreCount").textContent.indexOf("4 trending posts") !== -1,
    JSON.stringify(doc.getElementById("exploreCount").textContent));

  const gridItems = [...doc.querySelectorAll("#exploreGrid .gallery-item")];
  check("photo grid: 2 photos (P1, P5 — P3 old, P4 friends-only excluded)", gridItems.length === 2, "grid=" + gridItems.length);
  if (gridItems.length === 2) {
    check("photo grid: first photo is P1", gridItems[0].querySelector("img").src.indexOf("p1.jpg") !== -1, gridItems[0].querySelector("img").src);
    check("photo grid: second photo is P5", gridItems[1].querySelector("img").src.indexOf("p5.jpg") !== -1, gridItems[1].querySelector("img").src);
    const meta1 = gridItems[0].querySelector(".explore-photo-meta").textContent;
    check("photo grid: P1 meta shows 5 likes · 3 comments", meta1.indexOf("5") !== -1 && meta1.indexOf("3") !== -1, JSON.stringify(meta1));
  }
  check("photo grid: no-photos empty state hidden", doc.getElementById("explorePhotosEmpty").classList.contains("hidden"));

  const cards = [...doc.querySelectorAll("#exploreList .post-card")].map((c) => c.getAttribute("data-post-id"));
  check("top posts: 4 ranked cards in engagement order p1,p2,p5,p6", JSON.stringify(cards) === JSON.stringify(["p1", "p2", "p5", "p6"]),
    "cards=" + JSON.stringify(cards));
  check("top posts: empty state hidden", doc.getElementById("exploreEmpty").classList.contains("hidden"));

  // ---------- grid photo click opens the post ----------
  if (gridItems.length) {
    gridItems[0].click();
    await sleep(800);
    check("grid click: post page opens", !doc.getElementById("page-post").classList.contains("hidden"));
    check("grid click: route is #post/p1", (w.location.hash || "") === "#post/p1", w.location.hash);
  }

  // ---------- nav button reaches Explore too ----------
  const navBtn = doc.querySelector('.side-link[data-nav="explore"]');
  check("sidebar Explore button exists", !!navBtn);
  if (navBtn) {
    navBtn.click();
    await sleep(900);
    check("sidebar click: explore page opens", !doc.getElementById("page-explore").classList.contains("hidden"));
    check("sidebar click: route is #explore", (w.location.hash || "") === "#explore", w.location.hash);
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
