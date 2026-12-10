#!/usr/bin/env node
/* DigitalSheba — Message reactions + typing indicator probe (batch-2 item 5, v7.7).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - a chat's messages load with their reactions grouped as chips under the
 *    bubble (emoji + count, my reaction highlighted)
 *  - a realtime message_reactions change re-renders the chips live
 *  - clicking my own chip removes my reaction (DELETE); clicking a type I
 *    haven't picked adds it (upsert onConflict message_id,user_id)
 *  - long-press on a bubble (touch) opens the reaction picker; picking an
 *    emoji there upserts that reaction
 *  - a typing broadcast from the peer shows "typing…" in the chat header
 *    plus the typing bubble row; typing:false restores "Active now"
 * Also checks the static files (migration v15, reaction markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node msgreactions-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v15.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v15.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER];
const NOW = Date.now();
const FAKE_MSGS = [
  { id: "msg-1", sender_id: FAKE_USER.id, receiver_id: OTHER.id, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: new Date(NOW - 600000).toISOString() },
  { id: "msg-2", sender_id: OTHER.id, receiver_id: FAKE_USER.id, content: "Hi! How are you?", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: new Date(NOW - 300000).toISOString() },
];
// Peer loved my msg-1; I liked peer's msg-2 and peer laughed at it.
const FAKE_REACTIONS = [
  { message_id: "msg-1", user_id: OTHER.id, type: "love" },
  { message_id: "msg-2", user_id: FAKE_USER.id, type: "like" },
  { message_id: "msg-2", user_id: OTHER.id, type: "haha" },
];
const UPSERTS = []; // every sb upsert: { table, row, opts }
const DELETES = []; // every sb delete: { table, eqs }
const CHANNELS = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._deleted = false; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { return this; }
  update() { return this; }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) { UPSERTS.push({ table: this.table, row: row || null, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    if (this._deleted) DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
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
    } else if (this.table === "messages") data = FAKE_MSGS.map((m) => ({ ...m }));
    else if (this.table === "message_reactions") {
      data = FAKE_REACTIONS.filter((x) => !this._in || this._in.vals.indexOf(x.message_id) !== -1).map((x) => ({ ...x }));
    } else data = [];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function channelStub(name) {
  const ch = {
    _name: name, _handlers: [],
    on(type, filter, cb) { ch._handlers.push({ type, filter: filter || {}, cb }); return ch; },
    subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; },
    unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; },
    send() { return Promise.resolve(); },
  };
  CHANNELS.push(ch);
  return ch;
}
function findHandler(type, pred) {
  for (const ch of CHANNELS) for (const h of ch._handlers)
    if (h.type === type && pred(h.filter)) return h.cb;
  return null;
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
  channel: (name) => channelStub(name),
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

function pointerDownTouch(w, target) {
  var ev;
  if (typeof w.PointerEvent === "function") {
    ev = new w.PointerEvent("pointerdown", { pointerType: "touch", bubbles: true, cancelable: true });
  } else {
    ev = new w.Event("pointerdown", { bubbles: true, cancelable: true });
    ev.pointerType = "touch";
  }
  target.dispatchEvent(ev);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("app.js has message-reaction code",
    appSrc.indexOf("message_reactions") !== -1 && appSrc.indexOf("setMessageReaction") !== -1 &&
    appSrc.indexOf("paintMsgReactions") !== -1 && appSrc.indexOf("attachMsgLongPress") !== -1 &&
    appSrc.indexOf('onConflict: "message_id,user_id"') !== -1 &&
    appSrc.indexOf("buildMsgReactions") !== -1);
  check("app.js listens for reaction changes live",
    appSrc.indexOf('table: "message_reactions"') !== -1 &&
    appSrc.indexOf('event: "*"') !== -1);
  check("app.js shows typing in chat header",
    appSrc.indexOf('t("typing")') !== -1 && appSrc.indexOf('typingState.peerTyping') !== -1);
  check("i18n typing key (en+bn)",
    appSrc.indexOf('typing: "typing…') !== -1 && appSrc.indexOf('typing: "টাইপ করছে…') !== -1);
  check("CSS: reaction chips + bubble column + typing header",
    css.indexOf(".msg-bubble-col") !== -1 && css.indexOf(".msg-reactions") !== -1 &&
    css.indexOf(".msg-react-chip") !== -1 && css.indexOf(".msg-react-chip.mine") !== -1 &&
    css.indexOf(".chat-peer-presence.typing") !== -1);
  check("migration-v15.sql: message_reactions table + per-message unique + RLS",
    migration.indexOf("message_reactions") !== -1 &&
    migration.indexOf("message_reactions_unique") !== -1 &&
    migration.indexOf("message_id, user_id") !== -1 &&
    migration.indexOf("message_reactions_type_check") !== -1 &&
    migration.indexOf("'like', 'love', 'haha', 'wow', 'sad', 'angry'") !== -1 &&
    migration.indexOf("message_reactions_select_party") !== -1 &&
    migration.indexOf("message_reactions_insert_party") !== -1 &&
    migration.indexOf("message_reactions_update_own") !== -1 &&
    migration.indexOf("message_reactions_delete_own") !== -1 &&
    migration.indexOf("enable row level security") !== -1);

  // ---------- boot + open chat with Sakib ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  w.location.hash = "#messages/" + OTHER.id;
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("chat window visible", !doc.getElementById("chatWindowCol").classList.contains("hidden"));
  check("chat peer name is Sakib Hasan", doc.getElementById("chatPeerName").textContent.indexOf("Sakib Hasan") !== -1,
    JSON.stringify(doc.getElementById("chatPeerName").textContent));
  check("chat header shows Active now (peer online)", doc.getElementById("chatPeerPresence").textContent === "Active now",
    JSON.stringify(doc.getElementById("chatPeerPresence").textContent));
  const rows = [...doc.querySelectorAll("#chatMessages .msg-row:not(.msg-typing-row)")];
  check("chat shows 2 message rows", rows.length === 2, "rows=" + rows.length);

  const holder1 = doc.querySelector('[data-msg-reacts="msg-1"]');
  const holder2 = doc.querySelector('[data-msg-reacts="msg-2"]');
  check("reaction holders exist under both bubbles", !!holder1 && !!holder2);
  const chips1 = [...holder1.querySelectorAll(".msg-react-chip")];
  check("msg-1: one chip (peer's love)", chips1.length === 1, "chips=" + chips1.length);
  if (chips1.length === 1) {
    check("msg-1: chip is ❤️ ×1", chips1[0].textContent.indexOf("❤️") !== -1 && chips1[0].textContent.indexOf("1") !== -1, JSON.stringify(chips1[0].textContent));
    check("msg-1: peer's chip is not highlighted as mine", !chips1[0].classList.contains("mine"));
  }
  const chips2 = [...holder2.querySelectorAll(".msg-react-chip")];
  check("msg-2: two chips (my like + peer haha)", chips2.length === 2, "chips=" + chips2.length);
  if (chips2.length === 2) {
    const mine = chips2.filter((c) => c.classList.contains("mine"));
    check("msg-2: exactly one chip is mine", mine.length === 1, "mine=" + mine.length);
    if (mine.length === 1) check("msg-2: my chip is 👍", mine[0].textContent.indexOf("👍") !== -1, JSON.stringify(mine[0].textContent));
  }

  // ---------- realtime: peer adds an angry reaction to msg-1 ----------
  FAKE_REACTIONS.push({ message_id: "msg-1", user_id: OTHER.id, type: "angry" });
  const reactHandler = findHandler("postgres_changes", (f) => f.table === "message_reactions");
  check("realtime handler for message_reactions is subscribed", !!reactHandler);
  if (reactHandler) reactHandler({});
  await sleep(800);
  const chips1b = [...doc.querySelector('[data-msg-reacts="msg-1"]').querySelectorAll(".msg-react-chip")];
  check("realtime: msg-1 now shows 2 chips (love + angry)", chips1b.length === 2, "chips=" + chips1b.length);
  if (chips1b.length === 2) check("realtime: angry chip appeared", chips1b.some((c) => c.textContent.indexOf("😡") !== -1));

  // ---------- tap my own chip to remove my reaction ----------
  const myLike = [...doc.querySelector('[data-msg-reacts="msg-2"]').querySelectorAll(".msg-react-chip.mine")][0];
  check("my like chip found for toggle-off", !!myLike);
  if (myLike) myLike.click();
  await sleep(400);
  const del = DELETES.filter((d) => d.table === "message_reactions");
  check("toggle-off: one message_reactions DELETE", del.length === 1, JSON.stringify(DELETES));
  if (del.length === 1) {
    check("delete targets msg-2 + me", del[0].eqs.message_id === "msg-2" && del[0].eqs.user_id === FAKE_USER.id, JSON.stringify(del[0]));
  }
  const chips2b = [...doc.querySelector('[data-msg-reacts="msg-2"]').querySelectorAll(".msg-react-chip")];
  check("toggle-off: msg-2 now shows only peer's haha", chips2b.length === 1 && chips2b[0].textContent.indexOf("😆") !== -1,
    "chips=" + chips2b.length);

  // ---------- tap a type I haven't picked to add it ----------
  const loveChip = [...doc.querySelector('[data-msg-reacts="msg-1"]').querySelectorAll(".msg-react-chip")].find((c) => c.textContent.indexOf("❤️") !== -1);
  check("love chip on msg-1 found", !!loveChip);
  if (loveChip) loveChip.click();
  await sleep(400);
  const loveUp = UPSERTS.filter((x) => x.table === "message_reactions" && x.row && x.row.message_id === "msg-1" && x.row.type === "love");
  check("tap love: upsert recorded for msg-1", loveUp.length === 1, JSON.stringify(UPSERTS.map((x) => x.table + ":" + (x.row && x.row.type))));
  if (loveUp.length === 1) {
    check("upsert: user is me, onConflict is the per-message key",
      loveUp[0].row.user_id === FAKE_USER.id && loveUp[0].opts && loveUp[0].opts.onConflict === "message_id,user_id",
      JSON.stringify(loveUp[0]));
  }
  const chips1c = [...doc.querySelector('[data-msg-reacts="msg-1"]').querySelectorAll(".msg-react-chip")];
  const loveNow = chips1c.find((c) => c.textContent.indexOf("❤️") !== -1);
  check("tap love: chip now ❤️ ×2 and highlighted as mine",
    !!loveNow && loveNow.textContent.indexOf("2") !== -1 && loveNow.classList.contains("mine"),
    loveNow ? JSON.stringify(loveNow.textContent) : "no chip");

  // ---------- long-press bubble -> picker -> pick wow ----------
  const bubble2 = doc.querySelectorAll("#chatMessages .msg-row:not(.msg-typing-row) .msg-bubble")[1];
  check("msg-2 bubble found for long-press", !!bubble2);
  if (bubble2) pointerDownTouch(w, bubble2);
  await sleep(700);
  const picker = doc.querySelector(".reaction-picker");
  check("long-press: reaction picker opens", !!picker && !picker.classList.contains("hidden"));
  const picks = picker ? [...picker.querySelectorAll(".reaction-pick")] : [];
  check("picker has 6 reactions", picks.length === 6, "picks=" + picks.length);
  if (picks.length === 6) {
    picks[3].click(); // wow 😮
    await sleep(400);
    const wowUp = UPSERTS.filter((x) => x.table === "message_reactions" && x.row && x.row.message_id === "msg-2" && x.row.type === "wow");
    check("picker pick: wow upsert recorded for msg-2", wowUp.length === 1, JSON.stringify(UPSERTS.map((x) => x.table + ":" + (x.row && x.row.message_id) + ":" + (x.row && x.row.type))));
    check("picker closes after picking", picker.classList.contains("hidden"));
  }

  // ---------- typing indicator: header + bubble row ----------
  const typingHandler = findHandler("broadcast", (f) => f.event === "typing");
  check("typing broadcast handler is subscribed", !!typingHandler);
  if (typingHandler) {
    typingHandler({ payload: { from: OTHER.id, typing: true } });
    await sleep(300);
    check("typing: header shows typing…", doc.getElementById("chatPeerPresence").textContent === "typing…",
      JSON.stringify(doc.getElementById("chatPeerPresence").textContent));
    check("typing: header has .typing class", doc.getElementById("chatPeerPresence").classList.contains("typing"));
    check("typing: bubble row appears", !!doc.querySelector("#chatMessages .msg-typing-row"));
    typingHandler({ payload: { from: OTHER.id, typing: false } });
    await sleep(300);
    check("typing stopped: header back to Active now", doc.getElementById("chatPeerPresence").textContent === "Active now",
      JSON.stringify(doc.getElementById("chatPeerPresence").textContent));
    check("typing stopped: bubble row removed", !doc.querySelector("#chatMessages .msg-typing-row"));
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
