#!/usr/bin/env node
/* DigitalSheba — Download photo functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client that returns
 * one photo post + one text post, then drives Download photo end-to-end:
 * post ... menu item (photo only), fetch->blob->anchor download, lightbox
 * download button, and the fetch-failure fallback (open in new tab).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node download-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PHOTO_URL = "https://example.com/photo1.jpg";
const now = Date.now();
function fakePost(id, content, minsAgo, image_url) {
  return {
    id, user_id: FAKE_PEER.id, content, image_url: image_url || null, video_url: null,
    created_at: new Date(now - minsAgo * 60000).toISOString(),
    visibility: "public", shared_post_id: null, is_edited: false, tagged: [],
    location: null, feeling: null, bg_color: null, is_poll: false, group_id: null,
    profiles: { ...FAKE_PEER }, likes: [], comments: [], poll_options: [], poll_votes: [],
  };
}
const FAKE_POSTS = [
  fakePost("aaaaaaaa-1111-2222-3333-444444444444", "Photo post from the morning market", 60, PHOTO_URL),
  fakePost("bbbbbbbb-1111-2222-3333-444444444444", "Text-only post about evening tea", 30, null),
];

class Query {
  constructor(table) { this.table = table; this._single = false; this._in = null; }
  select() { return this; }
  eq() { return this; } neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { return this; }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
    else if (this.table === "posts") {
      data = FAKE_POSTS.map((p) => ({ ...p }));
      if (this._in) data = data.filter((p) => this._in.vals.indexOf(p[this._in.col]) !== -1);
    }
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

async function main() {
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
  window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({}, { get: (t, k) => (k === "canvas" ? this : (...a) => ({})), set: () => true });
  };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  // download spies
  const fetchCalls = [];
  let fetchMode = "ok";
  window.fetch = async (url) => {
    fetchCalls.push(url);
    if (fetchMode === "fail") throw new Error("network down");
    return { ok: true, blob: async () => new window.Blob(["fake-jpeg-bytes"], { type: "image/jpeg" }) };
  };
  const openCalls = [];
  window.open = (url, target) => { openCalls.push({ url, target }); return null; };
  let anchorClicks = 0;
  const anchorDownloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    anchorClicks++;
    anchorDownloads.push(this.download || "");
  };

  window.eval(configSrc);
  window.eval(appSrc);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = window.document;
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };
  const feedCards = () => [...doc.querySelectorAll("#feedList .post-card")];
  const cardById = (id) => feedCards().find((c) => c.getAttribute("data-post-id") === id);
  const goTo = async (hash) => {
    window.location.hash = hash;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(600);
  };
  const menuButton = (card, label) => {
    const menuBtn = card.querySelector(".post-menu-btn");
    if (!menuBtn) return null;
    menuBtn.click();
    return [...card.querySelectorAll(".post-menu-list button")]
      .find((b) => b.textContent.indexOf(label) !== -1 && !b.closest(".post-menu-list").classList.contains("hidden")) || null;
  };
  const lastToast = () => {
    const toasts = [...doc.querySelectorAll("#toastWrap .toast")];
    return toasts.length ? toasts[toasts.length - 1].textContent : "";
  };

  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await goTo("#feed");
  check("feed renders 2 fake posts", feedCards().length === 2, "got " + feedCards().length);
  const photoCard = cardById(FAKE_POSTS[0].id);
  const textCard = cardById(FAKE_POSTS[1].id);
  check("photo card found", !!photoCard);
  check("text card found", !!textCard);
  const photoImg = photoCard && photoCard.querySelector(".post-image");
  check("photo post renders image", !!photoImg && photoImg.getAttribute("src") === PHOTO_URL, photoImg && photoImg.getAttribute("src"));
  check("text post has no image", !textCard.querySelector(".post-image"));

  // menu: photo post has Download, text post does not
  const dlBtn = menuButton(photoCard, "Download photo");
  check("photo post menu has Download photo", !!dlBtn);
  const dlBtnText = menuButton(textCard, "Download photo");
  check("text post menu has no Download photo", !dlBtnText);

  // click Download on the photo post
  if (dlBtn) dlBtn.click();
  await sleep(400);
  check("fetch called with photo URL", fetchCalls.indexOf(PHOTO_URL) !== -1, JSON.stringify(fetchCalls));
  check("anchor clicked once for download", anchorClicks === 1, "got " + anchorClicks);
  check("anchor download filename is jpg", anchorDownloads[0] === "digitalsheba-photo.jpg", anchorDownloads[0]);
  check("toast says Photo downloaded", lastToast().indexOf("Photo downloaded") !== -1, lastToast());

  // lightbox download button
  photoImg.click();
  await sleep(300);
  check("lightbox opens", !doc.getElementById("lightbox").classList.contains("hidden"));
  check("lightbox shows the photo", doc.getElementById("lightboxImg").getAttribute("src") === PHOTO_URL);
  const lbDl = doc.getElementById("lightboxDownload");
  check("lightbox download button exists", !!lbDl);
  const fetchBefore = fetchCalls.length;
  if (lbDl) lbDl.click();
  await sleep(400);
  check("lightbox download fetches same URL", fetchCalls.length === fetchBefore + 1 && fetchCalls[fetchCalls.length - 1] === PHOTO_URL, JSON.stringify(fetchCalls));
  check("anchor clicked again", anchorClicks === 2, "got " + anchorClicks);
  check("lightbox stays open after download", !doc.getElementById("lightbox").classList.contains("hidden"));
  doc.getElementById("lightboxClose").click();
  await sleep(200);
  check("lightbox closes", doc.getElementById("lightbox").classList.contains("hidden"));

  // fetch failure fallback: open in new tab
  fetchMode = "fail";
  const dlBtn2 = menuButton(photoCard, "Download photo");
  check("menu Download still there after close", !!dlBtn2);
  if (dlBtn2) dlBtn2.click();
  await sleep(400);
  check("fallback opens photo in new tab", openCalls.some((c) => c.url === PHOTO_URL && c.target === "_blank"), JSON.stringify(openCalls));
  check("fallback toast mentions new tab", lastToast().indexOf("new tab") !== -1, lastToast());

  console.log("--- unique errors (" + errors.length + ") ---");
  const seen = new Set();
  for (const e of errors) {
    const key = String(e).split("\n")[0].slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(" * " + key);
  }
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
