#!/usr/bin/env node
/* DigitalSheba — Copy post text functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client that returns
 * a photo post with text, a text-only post, and a photo post with NO text,
 * then drives Copy text end-to-end: menu item presence (text posts only),
 * Clipboard API write with the exact post text, toast, and the fallback
 * path when navigator.clipboard.writeText rejects.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node copytext-probe.js [dir]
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
  fakePost("cccccccc-1111-2222-3333-444444444444", "", 10, PHOTO_URL),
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
  // clipboard spy
  const clipboardWrites = [];
  let clipboardMode = "ok";
  window.navigator.clipboard = {
    writeText: async (text) => {
      if (clipboardMode === "fail") throw new Error("clipboard denied");
      clipboardWrites.push(text);
    },
    readText: async () => "",
  };
  let execCopyCalls = 0;
  window.document.execCommand = (cmd) => { if (cmd === "copy") execCopyCalls++; return true; };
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
  check("feed renders 3 fake posts", feedCards().length === 3, "got " + feedCards().length);
  const photoCard = cardById(FAKE_POSTS[0].id);
  const textCard = cardById(FAKE_POSTS[1].id);
  const noTextCard = cardById(FAKE_POSTS[2].id);
  check("photo card found", !!photoCard);
  check("text card found", !!textCard);
  check("no-text card found", !!noTextCard);

  // menu presence: Copy text on posts WITH content, not on the empty one
  const copyPhoto = menuButton(photoCard, "Copy text");
  check("photo post with text has Copy text", !!copyPhoto);
  const copyText = menuButton(textCard, "Copy text");
  check("text-only post has Copy text", !!copyText);
  const copyNone = menuButton(noTextCard, "Copy text");
  check("photo post with NO text has no Copy text", !copyNone);

  // clipboard path: click Copy text on the text-only post
  if (copyText) copyText.click();
  await sleep(400);
  check("clipboard.writeText called once", clipboardWrites.length === 1, JSON.stringify(clipboardWrites));
  check("clipboard got exact post text", clipboardWrites[0] === "Text-only post about evening tea", clipboardWrites[0]);
  check("toast says Post text copied", lastToast().indexOf("Post text copied") !== -1, lastToast());

  // photo post with text: clipboard gets its text too
  const copyPhoto2 = menuButton(photoCard, "Copy text");
  check("menu Copy text still there after close", !!copyPhoto2);
  if (copyPhoto2) copyPhoto2.click();
  await sleep(400);
  check("clipboard called twice total", clipboardWrites.length === 2, "got " + clipboardWrites.length);
  check("clipboard got photo post text", clipboardWrites[1] === "Photo post from the morning market", clipboardWrites[1]);

  // fallback path: clipboard.writeText rejects -> execCommand fallback, still toasts copied
  clipboardMode = "fail";
  const copyText2 = menuButton(textCard, "Copy text");
  check("menu Copy text still there (fallback round)", !!copyText2);
  if (copyText2) copyText2.click();
  await sleep(400);
  check("fallback execCommand('copy') used", execCopyCalls === 1, "got " + execCopyCalls);
  check("no new clipboard write on failure", clipboardWrites.length === 2, "got " + clipboardWrites.length);
  check("fallback still toasts Post text copied", lastToast().indexOf("Post text copied") !== -1, lastToast());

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
