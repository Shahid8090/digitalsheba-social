#!/usr/bin/env node
/* DigitalSheba — Send post in chat functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client, then drives
 * Share -> "Send in chat" end-to-end: picker opens, search filters, Send
 * inserts a messages row with the post link, toast offers "Open chat",
 * which opens the conversation with the peer.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node sendchat-probe.js [dir]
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
const now = Date.now();
function fakePost(id, content, minsAgo) {
  return {
    id, user_id: FAKE_PEER.id, content, image_url: null, video_url: null,
    created_at: new Date(now - minsAgo * 60000).toISOString(),
    visibility: "public", shared_post_id: null, is_edited: false, tagged: [],
    location: null, feeling: null, bg_color: null, is_poll: false, group_id: null,
    profiles: { ...FAKE_PEER }, likes: [], comments: [], poll_options: [], poll_votes: [],
  };
}
const FAKE_POSTS = [
  fakePost("aaaaaaaa-1111-2222-3333-444444444444", "First fake post about the morning market", 60),
  fakePost("bbbbbbbb-1111-2222-3333-444444444444", "Second fake post about evening tea", 30),
];
const insertedMessages = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._in = null; this._neq = null; }
  select() { return this; }
  eq() { return this; }
  neq(col, val) { this._neq = { col, val }; return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    if (this.table === "messages") insertedMessages.push(row);
    return this;
  }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") {
      data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
      if (this._neq) data = data.filter((p) => p[this._neq.col] !== this._neq.val);
    } else if (this.table === "posts") {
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

  window.eval(configSrc);
  window.eval(appSrc);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = window.document;
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };
  const feedCards = () => [...doc.querySelectorAll("#feedList .post-card")];
  const goTo = async (hash) => {
    window.location.hash = hash;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(600);
  };

  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  await goTo("#feed");
  check("feed renders 2 fake posts", feedCards().length === 2, "got " + feedCards().length);

  // open the share sheet from the first card
  const shareBtn = feedCards()[0].querySelector('[data-act-label="share"]');
  check("share button present", !!shareBtn);
  if (shareBtn) shareBtn.click();
  await sleep(250);
  check("share sheet opens", !doc.getElementById("shareSheetModal").classList.contains("hidden"));
  const chatOpt = doc.getElementById("shareChatBtn");
  check("'Send in chat' option present", !!chatOpt && chatOpt.textContent.indexOf("Send in chat") !== -1);
  if (chatOpt) chatOpt.click();
  await sleep(400);
  check("share sheet closes", doc.getElementById("shareSheetModal").classList.contains("hidden"));
  check("send-chat picker opens", !doc.getElementById("sendChatModal").classList.contains("hidden"));

  // picker lists the peer only (self excluded by .neq)
  const pickerRows = () => [...doc.querySelectorAll("#sendChatList .person-row")];
  check("picker lists 1 person", pickerRows().length === 1, "got " + pickerRows().length);
  check("picker row is Test Peer", pickerRows()[0] && pickerRows()[0].textContent.indexOf("Test Peer") !== -1);
  check("picker row hides username", pickerRows()[0] && pickerRows()[0].textContent.indexOf("@test_peer") === -1);

  // search filters
  const search = doc.getElementById("sendChatSearch");
  search.value = "zzz";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("search 'zzz' shows 0 rows", pickerRows().length === 0, "got " + pickerRows().length);
  check("empty state shows on no match", !doc.getElementById("sendChatEmpty").classList.contains("hidden"));
  search.value = "peer";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(150);
  check("search 'peer' shows 1 row", pickerRows().length === 1, "got " + pickerRows().length);
  check("empty state hidden on match", doc.getElementById("sendChatEmpty").classList.contains("hidden"));

  // send the post to the peer
  const sendBtn = pickerRows()[0].querySelector(".person-actions button");
  check("Send button present", !!sendBtn && sendBtn.textContent.trim() === "Send");
  if (sendBtn) sendBtn.click();
  await sleep(400);
  check("one message insert recorded", insertedMessages.length === 1, "got " + insertedMessages.length);
  const m = insertedMessages[0] || {};
  check("insert sender is me", m.sender_id === FAKE_USER.id, "sender=" + m.sender_id);
  check("insert receiver is peer", m.receiver_id === FAKE_PEER.id, "receiver=" + m.receiver_id);
  check("insert content is the post link", typeof m.content === "string" && FAKE_POSTS.some((p)=>m.content.indexOf("#post/" + p.id) !== -1), "content=" + m.content);
  check("picker closes after send", doc.getElementById("sendChatModal").classList.contains("hidden"));
  const toast = doc.querySelector("#toastWrap .toast");
  check("toast says Sent to Test Peer", !!toast && toast.textContent.indexOf("Sent to Test Peer") !== -1, toast ? toast.textContent : "no toast");
  const openChatBtn = doc.querySelector("#toastWrap .toast-action");
  check("toast offers Open chat", !!openChatBtn && openChatBtn.textContent === "Open chat");

  // Open chat from the toast opens the conversation
  if (openChatBtn) openChatBtn.click();
  await sleep(700);
  check("messages page visible", !doc.getElementById("page-messages").classList.contains("hidden"));
  check("chat window open", !doc.getElementById("chatWindowCol").classList.contains("hidden"));
  check("chat peer name is Test Peer", (doc.getElementById("chatPeerName") || {}).textContent.indexOf("Test Peer") !== -1);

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
