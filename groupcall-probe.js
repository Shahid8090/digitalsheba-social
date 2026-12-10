#!/usr/bin/env node
/* DigitalSheba — Group calls probe (batch-3 item 18, v8.25).
 * Boots the real app in jsdom FIVE times at once (Smoke, Sakib, Rahim, Nusrat,
 * Tania) sharing one in-process Realtime broadcast bus + one fake
 * RTCPeerConnection that really completes offer/answer/ICE, and drives the
 * mesh group-call flow end to end:
 *  - static: markup, i18n en+bn, CSS, ?v=106, sw.js v106, no migration
 *    (group calls are Realtime-only, no DB change), 1-1 regression statics
 *  - 1-1 regression: Smoke video-calls Sakib 1-1 -> outgoing screen; Sakib
 *    sees the incoming screen and declines -> call ends, "Declined" toast
 *  - boot A (Smoke) starts a VIDEO group call in g1 (Smoke+Sakib+Rahim):
 *    invites reach Sakib+Rahim inboxes; Sakib joins -> mesh offer/answer/ICE
 *    -> both show 2 tiles + connected status; Rahim joins -> 3 tiles
 *  - mute: Sakib mutes -> his tile shows the muted badge on Smoke's screen
 *  - leave: Rahim leaves -> his tile disappears on Smoke+Sakib
 *  - caller log: Smoke leaves a connected call -> group message row with
 *    call_info "video:ended ..." is inserted for g1
 *  - audio call: Sakib starts an AUDIO group call in g1; Smoke joins (tiles
 *    show avatars, videos hidden); Rahim declines -> never gets a tile
 *  - busy: while Smoke is in the audio call, a foreign gcall-invite to his
 *    inbox gets a gcall-busy reply and no incoming screen
 *  - capacity: Smoke starts a VIDEO call in g2 (5 members); Sakib, Rahim,
 *    Nusrat join (4 in call); Tania joins -> gcall-full -> leaves with the
 *    "full" toast, never gets a tile, others stay at 4 tiles
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node groupcall-probe.js [dir]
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
const migV42Src = fs.existsSync(path.join(DIR, "migration-v42.sql")) ? fs.readFileSync(path.join(DIR, "migration-v42.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const SMOKE = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const NUSRAT = { id: "44444444-5555-6666-7777-888888888888", name: "Nusrat Jahan", username: "nusrat_test", email: "nusrat@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const TANIA = { id: "55555555-6666-7777-8888-999999999999", name: "Tania Akter", username: "tania_test", email: "tania@test.local", avatar_url: null, cover_url: null, city: "Sylhet", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [SMOKE, SAKIB, RAHIM, NUSRAT, TANIA];
const NOW = Date.now();
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();

const FAKE_CONVS = [
  { id: "g1", created_by: SMOKE.id, name: "Dhaka Friends", accent_color: null, created_at: iso(NOW - 5 * H) },
  { id: "g2", created_by: SMOKE.id, name: "Full House", accent_color: null, created_at: iso(NOW - 5 * H) },
];
let FAKE_MEMBERS = [
  { id: "cm1", conversation_id: "g1", user_id: SMOKE.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm2", conversation_id: "g1", user_id: SAKIB.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm3", conversation_id: "g1", user_id: RAHIM.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm4", conversation_id: "g2", user_id: SMOKE.id, role: "admin", last_read_at: iso(NOW - 2 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm5", conversation_id: "g2", user_id: SAKIB.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm6", conversation_id: "g2", user_id: RAHIM.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm7", conversation_id: "g2", user_id: NUSRAT.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
  { id: "cm8", conversation_id: "g2", user_id: TANIA.id, role: "member", last_read_at: iso(NOW - 1 * H), joined_at: iso(NOW - 5 * H) },
];
let FAKE_MESSAGES = [
  { id: "m1", sender_id: SAKIB.id, receiver_id: SMOKE.id, conversation_id: null, content: "Hi Shahid!", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 3 * H) },
  { id: "m2", sender_id: SMOKE.id, receiver_id: SAKIB.id, conversation_id: null, content: "Hello Sakib", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: true, created_at: iso(NOW - 2 * H - 1000) },
  { id: "gm1", sender_id: SAKIB.id, receiver_id: null, conversation_id: "g1", content: "Hello everyone", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 1 * H) },
  { id: "gm2", sender_id: SMOKE.id, receiver_id: null, conversation_id: "g1", content: "Hi!", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 30 * 60000) },
  { id: "gm3", sender_id: RAHIM.id, receiver_id: null, conversation_id: "g2", content: "Hey all", image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, is_read: false, created_at: iso(NOW - 10 * 60000) },
];
const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: SMOKE.id, receiver_id: SAKIB.id, status: "accepted", created_at: iso(NOW - 10 * H) },
  { id: "fr2", sender_id: RAHIM.id, receiver_id: SMOKE.id, status: "accepted", created_at: iso(NOW - 9 * H) },
  { id: "fr3", sender_id: NUSRAT.id, receiver_id: SMOKE.id, status: "accepted", created_at: iso(NOW - 9 * H) },
  { id: "fr4", sender_id: TANIA.id, receiver_id: SMOKE.id, status: "accepted", created_at: iso(NOW - 9 * H) },
];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];
const rpcCalls = [];
let msgSeq = 100;

// ---------- shared Realtime broadcast bus (all boots, one process) ----------
const BUS = new Map(); // channelName -> Set<FakeChannel>
const BUS_LOG = []; // every delivered broadcast: {name, event, payload}
function busRegister(name, ch) {
  if (!BUS.has(name)) BUS.set(name, new Set());
  BUS.get(name).add(ch);
}
function busUnregister(name, ch) {
  const s = BUS.get(name);
  if (s) { s.delete(ch); if (!s.size) BUS.delete(name); }
}
function busDeliver(name, senderCh, msg) {
  const s = BUS.get(name);
  if (!s) return;
  BUS_LOG.push({ name, event: msg.event, payload: JSON.parse(JSON.stringify(msg.payload || {})) });
  [...s].forEach((ch) => {
    if (ch === senderCh) return;
    try { ch._receive(msg); } catch (e) { errors.push("bus deliver: " + (e && e.stack ? e.stack.split("\n")[0] : e)); }
  });
}
class FakeChannel {
  constructor(name, opts) {
    this.name = name;
    this.handlers = {};
    busRegister(name, this);
  }
  on(kind, filter, cb) {
    if (kind === "broadcast" && filter && filter.event) {
      (this.handlers[filter.event] = this.handlers[filter.event] || []).push(cb);
    }
    return this;
  }
  subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return this; }
  send(msg) { busDeliver(this.name, this, msg); return Promise.resolve(); }
  _receive(msg) {
    const list = this.handlers[msg.event] || [];
    list.forEach((cb) => { try { cb({ payload: msg.payload }); } catch (e) { errors.push("bus handler: " + (e && e.stack ? e.stack.split("\n")[0] : e)); } });
  }
  unsubscribe() { return this; }
  track() { return Promise.resolve(); }
  presenceState() { return {}; }
}

// ---------- fake WebRTC: completes offer/answer/ICE + fires ontrack/connected ----------
let pcSeq = 0;
function fakeTrack(kind) {
  return { kind, enabled: true, stop() {} };
}
function fakeLocalStream() {
  const a = fakeTrack("audio"), v = fakeTrack("video");
  return {
    getTracks: () => [a, v],
    getVideoTracks: () => [v],
    getAudioTracks: () => [a],
    addTrack() {}, removeTrack() {},
  };
}
function fakeRemoteStream(id) {
  const v = fakeTrack("video"), a = fakeTrack("audio");
  return { id: "remote-" + id, getTracks: () => [v, a] };
}
class FakePC {
  constructor() {
    this._id = ++pcSeq;
    this.iceConnectionState = "new";
    this.localDescription = null;
    this.remoteDescription = null;
    this._senders = [];
    this.onicecandidate = null;
    this.ontrack = null;
    this.oniceconnectionstatechange = null;
  }
  addTrack(track) {
    const sender = {
      track,
      setParameters: async () => {},
      getParameters: () => ({ encodings: [{}] }),
      replaceTrack: async (t) => { sender.track = t; },
    };
    this._senders.push(sender);
  }
  getSenders() { return this._senders; }
  async createOffer() { return { type: "offer", sdp: "v=0\r\no=- fake-offer-" + this._id }; }
  async createAnswer() { return { type: "answer", sdp: "v=0\r\no=- fake-answer-" + this._id }; }
  async setLocalDescription(desc) {
    this.localDescription = desc;
    const self = this;
    setTimeout(() => {
      if (self.onicecandidate) {
        self.onicecandidate({ candidate: { candidate: "candidate:fake-" + self._id, sdpMid: "0", sdpMLineIndex: 0, toJSON() { return { candidate: this.candidate, sdpMid: "0", sdpMLineIndex: 0 }; } } });
      }
    }, 5);
  }
  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    const self = this;
    setTimeout(() => {
      self.iceConnectionState = "connected";
      if (self.oniceconnectionstatechange) { try { self.oniceconnectionstatechange(); } catch (e) {} }
      if (self.ontrack) { try { self.ontrack({ streams: [fakeRemoteStream(self._id)], track: fakeTrack("video") }); } catch (e) {} }
    }, 10);
  }
  async addIceCandidate() {}
  close() { this.iceConnectionState = "closed"; }
}

// ---------- stub Supabase client (one per boot, bound to that boot's user) ----------
class Query {
  constructor(table, profile) {
    this.table = table; this.profile = profile;
    this._single = false; this._maybe = false; this._op = null; this._row = null;
    this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = [];
  }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt() { return this; }
  like() { return this; } ilike() { return this; }
  is(c, v) { if (v === null) this._isNull = c; return this; }
  not() { return this; }
  or(s) { this._or = s; return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row, opts) { this._op = "upsert"; this._row = row; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    const eqVal = (col) => { const f = this._filters.find((x) => x[0] === col); return f ? f[1] : undefined; };
    const applyFilters = (rows) => rows.filter((r) => {
      for (const [c, v] of this._filters) if (r[c] !== v) return false;
      if (this._in && this._in.vals.indexOf(r[this._in.col]) === -1) return false;
      if (this._isNull && r[this._isNull] !== null && r[this._isNull] !== undefined) return false;
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      for (const [c, v] of this._gt) if (!(r[c] > v)) return false;
      return true;
    });
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "messages") {
        const row = { id: "m-new-" + (msgSeq++), created_at: new Date().toISOString(), is_read: false, image_url: null, audio_url: null, video_url: null, call_info: null, location_lat: null, location_lng: null, parent_id: null, ...this._row };
        FAKE_MESSAGES.push(row);
        if (this._single) { res({ data: { ...row }, error: null }); return undefined; }
      }
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "conversations") applyFilters(FAKE_CONVS).forEach((x) => Object.assign(x, this._row));
      else if (this.table === "conversation_members") applyFilters(FAKE_MEMBERS).forEach((x) => Object.assign(x, this._row));
      else if (this.table === "messages") applyFilters(FAKE_MESSAGES).forEach((x) => Object.assign(x, this._row));
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "messages") {
        const mid = eqVal("id");
        FAKE_MESSAGES = FAKE_MESSAGES.filter((m) => m.id !== mid);
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...this.profile };
      } else if (this.table === "conversations") {
        data = FAKE_CONVS.find((c) => c.id === eqVal("id")) ? { ...FAKE_CONVS.find((c) => c.id === eqVal("id")) } : null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "messages") {
      data = applyFilters(FAKE_MESSAGES).map((m) => ({ ...m }));
      if (this._order && this._order.col === "created_at") {
        data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      }
    } else if (this.table === "conversations") {
      data = applyFilters(FAKE_CONVS).map((c) => ({ ...c }));
    } else if (this.table === "conversation_members") {
      data = applyFilters(FAKE_MEMBERS).map((x) => ({ ...x }));
    } else if (this.table === "friend_requests") {
      data = FAKE_FRIEND_REQS.map((r) => ({ ...r }));
    } else if (this.table === "message_reactions") {
      data = [];
    } else data = [];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function makeStubClient(profile) {
  const user = { id: profile.id, email: profile.email, user_metadata: { name: profile.name, username: profile.username } };
  return {
    auth: {
      getSession: async () => ({ data: { session: { user, access_token: "fake" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user, session: { user } }, error: null }),
      signUp: async () => ({ data: { user }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
    },
    from: (table) => new Query(table, profile),
    rpc: async (fn, args) => { rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) }); return { data: null, error: null }; },
    channel: (name, opts) => new FakeChannel(name, opts),
    removeChannel: (ch) => { if (ch && ch.name) busUnregister(ch.name, ch); },
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};

async function bootAs(profile) {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => makeStubClient(profile) };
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
  window.RTCPeerConnection = FakePC;
  window.RTCSessionDescription = class { constructor(d) { Object.assign(this, d || {}); } };
  window.RTCIceCandidate = class { constructor(d) { Object.assign(this, d || {}); } };
  window.MediaStream = class { constructor() { this._t = []; } addTrack(t) { this._t.push(t); } getTracks() { return this._t; } };
  window.navigator.mediaDevices = { getUserMedia: async () => fakeLocalStream(), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }
  window.confirm = () => true;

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
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("group-call overlay markup in index.html",
    html.indexOf('id="gcallOverlay"') !== -1 && html.indexOf('id="gcallIncoming"') !== -1 &&
    html.indexOf('id="gcallActive"') !== -1 && html.indexOf('id="gcallGrid"') !== -1 &&
    html.indexOf('id="gcallIncGroup"') !== -1 && html.indexOf('id="gcallIncFrom"') !== -1 &&
    html.indexOf('id="gcallIncAvatar"') !== -1 && html.indexOf('id="gcallStatus"') !== -1 &&
    html.indexOf('id="gcallAcceptBtn"') !== -1 && html.indexOf('id="gcallDeclineBtn"') !== -1 &&
    html.indexOf('id="gcallEndBtn"') !== -1 && html.indexOf('id="gcallMuteBtn"') !== -1 &&
    html.indexOf('id="gcallCamBtn"') !== -1 && html.indexOf('id="gcallSwitchBtn"') !== -1 &&
    html.indexOf('data-i18n="join_call"') !== -1);
  check("app.js has group-call code",
    appSrc.indexOf("startGroupCall") !== -1 && appSrc.indexOf("acceptGroupCall") !== -1 &&
    appSrc.indexOf("leaveGroupCall") !== -1 && appSrc.indexOf("cleanupGroupCall") !== -1 &&
    appSrc.indexOf("gcallMakeOffer") !== -1 && appSrc.indexOf("gcallHandleOffer") !== -1 &&
    appSrc.indexOf("gcallHandleAnswer") !== -1 && appSrc.indexOf("gcallHandleIce") !== -1 &&
    appSrc.indexOf("GCALL_MAX_PEERS = 4") !== -1 &&
    appSrc.indexOf('"gcall-" + c.conversationId') !== -1 &&
    appSrc.indexOf('"gcall-invite"') !== -1 && appSrc.indexOf("sendGroupCallToUser") !== -1 &&
    appSrc.indexOf("onGroupCallInvite") !== -1 && appSrc.indexOf("handleGroupCallChannelEvent") !== -1 &&
    appSrc.indexOf("handleGroupCallInboxEvent") !== -1 &&
    appSrc.indexOf("paintGroupCallTiles") !== -1 && appSrc.indexOf("gcallCapVideoBitrate") !== -1 &&
    appSrc.indexOf("logGroupCallMessage") !== -1);
  check("group-call offerer rule: smaller user id offers (no glare)",
    appSrc.indexOf("state.me.id < from.id") !== -1 && appSrc.indexOf("state.me.id < hereFrom.id") !== -1);
  check("group calls Realtime-only (migration-v42 is audio rooms, not group calls)", migV42Src.indexOf("audio_rooms") !== -1 && migV42Src.indexOf("group_call") === -1);
  check("i18n keys for group calls (en+bn)",
    appSrc.indexOf('group_call: "Group call"') !== -1 &&
    appSrc.indexOf('group_call_incoming: "Incoming group call"') !== -1 &&
    appSrc.indexOf('group_call_from: "{name} started a group call"') !== -1 &&
    appSrc.indexOf('join_call: "Join"') !== -1 &&
    appSrc.indexOf('waiting_for_others: "Waiting for others') !== -1 &&
    appSrc.indexOf('group_call_full: "Group call is full (max 4 people)"') !== -1 &&
    appSrc.indexOf('group_call_no_members: "No one else is in this group"') !== -1 &&
    appSrc.indexOf('group_call_no_answer: "No one joined the call"') !== -1 &&
    appSrc.indexOf('in_call_count: "{n} in the call"') !== -1 &&
    appSrc.indexOf('you_name: "You"') !== -1 &&
    appSrc.indexOf('leave_call: "Leave"') !== -1 &&
    appSrc.indexOf('group_call: "গ্রুপ কল"') !== -1 &&
    appSrc.indexOf('group_call_full: "গ্রুপ কল পূর্ণ (সর্বোচ্চ ৪ জন)"') !== -1 &&
    appSrc.indexOf('waiting_for_others: "অন্যদের জন্য অপেক্ষা করছি') !== -1 &&
    appSrc.indexOf('join_call: "যোগ দিন"') !== -1 &&
    appSrc.indexOf('leave_call: "ছেড়ে যান"') !== -1);
  check("group-call CSS present",
    css.indexOf(".gcall-overlay") !== -1 && css.indexOf(".gcall-grid") !== -1 &&
    css.indexOf(".gcall-tile") !== -1 && css.indexOf(".gcall-tile-video") !== -1 &&
    css.indexOf(".gcall-tile-avatar") !== -1 && css.indexOf(".gcall-tile-name") !== -1 &&
    css.indexOf(".gcall-tile-muted") !== -1 && css.indexOf(".gcall-top") !== -1);
  check("1-1 regression statics: startCall intact, group header no longer hides call buttons",
    appSrc.indexOf("async function startCall(kind)") !== -1 &&
    appSrc.indexOf('chatCallBtns").classList.add("hidden")') === -1 &&
    appSrc.indexOf("startCallOrGroup") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  const tiles = (doc) => [...doc.querySelectorAll("#gcallGrid .gcall-tile")];
  const tileIds = (doc) => tiles(doc).map((t) => t.getAttribute("data-gcall-tile"));
  const tileMutedHidden = (doc, id) => {
    const tile = doc.querySelector('#gcallGrid [data-gcall-tile="' + id + '"]');
    if (!tile) return null;
    return tile.querySelector(".gcall-tile-muted").classList.contains("hidden");
  };
  const tileVideoHidden = (doc, id) => {
    const tile = doc.querySelector('#gcallGrid [data-gcall-tile="' + id + '"]');
    if (!tile) return null;
    return tile.querySelector("video").classList.contains("hidden");
  };
  async function openMessages(w) {
    w.location.hash = "#messages";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return w.document;
  }
  async function openChatRow(doc, name) {
    const row = [...doc.querySelectorAll("#convList .conv-row")].find((r) => r.textContent.indexOf(name) !== -1);
    check('inbox: row for "' + name + '" present', !!row);
    if (!row) return false;
    row.click();
    await sleep(1200);
    return true;
  }
  const busEvents = (event) => BUS_LOG.filter((m) => m.event === event);
  const invitesTo = (userId) => BUS_LOG.filter((m) => m.event === "gcall-invite" && m.name === "calls-" + userId);

  // ---------- boot all five users (all subscribed before any invite) ----------
  const wA = await bootAs(SMOKE);
  const wB = await bootAs(SAKIB);
  const wC = await bootAs(RAHIM);
  const wD = await bootAs(NUSRAT);
  const wE = await bootAs(TANIA);
  const docA = wA.document, docB = wB.document, docC = wC.document, docD = wD.document, docE = wE.document;
  check("all five boots: appView visible",
    !docA.getElementById("appView").classList.contains("hidden") &&
    !docB.getElementById("appView").classList.contains("hidden") &&
    !docC.getElementById("appView").classList.contains("hidden") &&
    !docD.getElementById("appView").classList.contains("hidden") &&
    !docE.getElementById("appView").classList.contains("hidden"));

  // ---------- 1-1 regression: Smoke video-calls Sakib, Sakib declines ----------
  await openMessages(wA);
  await openMessages(wB);
  if (await openChatRow(docA, "Sakib Hasan")) {
    check("1-1: call buttons visible in 1-1 chat", !docA.getElementById("chatCallBtns").classList.contains("hidden"));
    docA.getElementById("callVideoBtn").click();
    await sleep(800);
    check("1-1: outgoing screen shows for Smoke", !docA.getElementById("callOutgoing").classList.contains("hidden") &&
      docA.getElementById("callOutName").textContent.indexOf("Sakib Hasan") !== -1);
    check("1-1: Sakib sees the incoming screen", !docB.getElementById("callIncoming").classList.contains("hidden") &&
      docB.getElementById("callIncName").textContent.indexOf("Smoke Test") !== -1);
    check("1-1: group overlay stays hidden during a 1-1 call", docA.getElementById("gcallOverlay").classList.contains("hidden"));
    docB.getElementById("callDeclineBtn").click();
    await sleep(800);
    check("1-1: Smoke's outgoing screen closes after decline", docA.getElementById("callOutgoing").classList.contains("hidden") &&
      docA.getElementById("callOverlay").classList.contains("hidden"));
    check("1-1: Declined toast shown", lastToast(docA).indexOf("Declined") !== -1, JSON.stringify(lastToast(docA)));
  }

  // ---------- group video call in g1: Smoke starts, Sakib + Rahim join ----------
  await openMessages(wA);
  if (await openChatRow(docA, "Dhaka Friends")) {
    check("group: call buttons visible in group chat (no longer hidden)", !docA.getElementById("chatCallBtns").classList.contains("hidden"));
    BUS_LOG.length = 0;
    docA.getElementById("callVideoBtn").click();
    await sleep(900);
    check("group video: active screen shows for Smoke (starter)", !docA.getElementById("gcallActive").classList.contains("hidden"));
    check("group video: Smoke sees his own tile + waiting state",
      tileIds(docA).join(",") === "me" && docA.getElementById("gcallStatus").textContent.indexOf("Waiting") !== -1,
      "tiles=" + tileIds(docA).join(",") + " status=" + JSON.stringify(docA.getElementById("gcallStatus").textContent));
    check("group video: invites sent to Sakib + Rahim inboxes (not to self)",
      invitesTo(SAKIB.id).length === 1 && invitesTo(RAHIM.id).length === 1 && invitesTo(SMOKE.id).length === 0,
      "invites sakib=" + invitesTo(SAKIB.id).length + " rahim=" + invitesTo(RAHIM.id).length);
    const inv = invitesTo(SAKIB.id)[0];
    check("group video: invite carries callId + groupId + caller profile",
      !!inv && inv.payload.callId && inv.payload.groupId === "g1" && inv.payload.from && inv.payload.from.id === SMOKE.id && inv.payload.kind === "video");
    check("group video: Sakib sees the incoming group screen",
      !docB.getElementById("gcallIncoming").classList.contains("hidden") &&
      docB.getElementById("gcallIncGroup").textContent === "Dhaka Friends" &&
      docB.getElementById("gcallIncFrom").textContent.indexOf("Smoke Test") !== -1,
      "group=" + JSON.stringify(docB.getElementById("gcallIncGroup").textContent) + " from=" + JSON.stringify(docB.getElementById("gcallIncFrom").textContent));
    check("group video: Rahim also sees the incoming group screen", !docC.getElementById("gcallIncoming").classList.contains("hidden"));
    // Sakib joins -> mesh handshake
    docB.getElementById("gcallAcceptBtn").click();
    await sleep(1200);
    check("group video: Sakib's screen is active after joining", !docB.getElementById("gcallActive").classList.contains("hidden"));
    check("group video: mesh offer/answer/ICE exchanged",
      busEvents("gcall-offer").length >= 1 && busEvents("gcall-answer").length >= 1 && busEvents("gcall-ice").length >= 2,
      "offer=" + busEvents("gcall-offer").length + " answer=" + busEvents("gcall-answer").length + " ice=" + busEvents("gcall-ice").length);
    check("group video: Smoke sees 2 tiles (me + Sakib)", tileIds(docA).join(",") === "me," + SAKIB.id, "tiles=" + tileIds(docA).join(","));
    check("group video: Sakib sees 2 tiles (me + Smoke)", tileIds(docB).join(",") === "me," + SMOKE.id, "tiles=" + tileIds(docB).join(","));
    check("group video: remote video attached (not hidden) on both sides",
      tileVideoHidden(docA, SAKIB.id) === false && tileVideoHidden(docB, SMOKE.id) === false);
    check("group video: status shows duration + count once connected",
      /\d\d:\d\d/.test(docA.getElementById("gcallStatus").textContent) &&
      (docA.getElementById("gcallStatus").textContent.indexOf("জন") !== -1 ||
        docA.getElementById("gcallStatus").textContent.indexOf("in the call") !== -1),
      JSON.stringify(docA.getElementById("gcallStatus").textContent));
    // Rahim joins -> 3 tiles
    docC.getElementById("gcallAcceptBtn").click();
    await sleep(1200);
    check("group video: 3 tiles on Smoke after Rahim joins",
      tileIds(docA).length === 3 && tileIds(docA).indexOf(RAHIM.id) !== -1, "tiles=" + tileIds(docA).join(","));
    check("group video: 3 tiles on Sakib after Rahim joins", tileIds(docB).length === 3, "tiles=" + tileIds(docB).join(","));
    check("group video: 3 tiles on Rahim", tileIds(docC).length === 3, "tiles=" + tileIds(docC).join(","));
    // mute: Sakib mutes -> badge visible on Smoke's screen, hidden on his own tile until toggled
    check("group video: Sakib's muted badge hidden before muting", tileMutedHidden(docA, SAKIB.id) === true);
    docB.getElementById("gcallMuteBtn").click();
    await sleep(600);
    check("group video: Sakib's muted badge shows on Smoke's screen after mute",
      tileMutedHidden(docA, SAKIB.id) === false, "hidden=" + tileMutedHidden(docA, SAKIB.id));
    check("group video: gcall-state broadcast sent", busEvents("gcall-state").length >= 1);
    // leave: Rahim leaves -> tile gone on Smoke + Sakib
    docC.getElementById("gcallEndBtn").click();
    await sleep(700);
    check("group video: Rahim's tile gone on Smoke after leave",
      tileIds(docA).indexOf(RAHIM.id) === -1 && tileIds(docA).length === 2, "tiles=" + tileIds(docA).join(","));
    check("group video: Rahim's tile gone on Sakib after leave", tileIds(docB).indexOf(RAHIM.id) === -1, "tiles=" + tileIds(docB).join(","));
    check("group video: Rahim's own overlay closed after leaving", docC.getElementById("gcallOverlay").classList.contains("hidden"));
    check("group video: gcall-leave broadcast sent", busEvents("gcall-leave").length >= 1);
    // caller log: Smoke leaves a connected call -> group message row with call_info
    const insBefore = insertedRows.length;
    docA.getElementById("gcallEndBtn").click();
    await sleep(700);
    check("group video: Smoke's overlay closed after leaving", docA.getElementById("gcallOverlay").classList.contains("hidden"));
    const logRow = insertedRows.slice(insBefore).find((r) => r.table === "messages" && r.row && r.row.conversation_id === "g1" && typeof r.row.call_info === "string" && r.row.call_info.indexOf("video:ended") === 0);
    check("group video: caller logs 'video:ended mm:ss' group message", !!logRow, JSON.stringify(logRow && logRow.row));
    // Sakib is now alone in the call; he leaves too
    docB.getElementById("gcallEndBtn").click();
    await sleep(500);
    check("group video: Sakib's overlay closed after leaving alone", docB.getElementById("gcallOverlay").classList.contains("hidden"));
  }

  // ---------- audio group call in g1: Sakib starts, Smoke joins, Rahim declines ----------
  await openMessages(wB);
  if (await openChatRow(docB, "Dhaka Friends")) {
    BUS_LOG.length = 0;
    docB.getElementById("callAudioBtn").click();
    await sleep(900);
    check("group audio: active screen shows for Sakib (starter)", !docB.getElementById("gcallActive").classList.contains("hidden"));
    check("group audio: invite kind is audio", (invitesTo(SMOKE.id)[0] || {}).payload &&
      invitesTo(SMOKE.id)[0].payload.kind === "audio");
    check("group audio: Smoke sees the incoming screen", !docA.getElementById("gcallIncoming").classList.contains("hidden"));
    // Rahim declines -> never gets a tile anywhere
    docC.getElementById("gcallDeclineBtn").click();
    await sleep(400);
    check("group audio: Rahim's overlay closed after decline", docC.getElementById("gcallOverlay").classList.contains("hidden"));
    // Smoke joins
    docA.getElementById("gcallAcceptBtn").click();
    await sleep(1200);
    check("group audio: 2 tiles on Sakib (Rahim never joined)",
      tileIds(docB).join(",") === "me," + SMOKE.id, "tiles=" + tileIds(docB).join(","));
    check("group audio: 2 tiles on Smoke", tileIds(docA).join(",") === "me," + SAKIB.id, "tiles=" + tileIds(docA).join(","));
    check("group audio: videos hidden (avatar tiles) on both sides",
      tileVideoHidden(docA, SAKIB.id) === true && tileVideoHidden(docA, "me") === true &&
      tileVideoHidden(docB, SMOKE.id) === true);
    // busy: a foreign invite to Smoke while he is in the call -> gcall-busy, no incoming screen
    BUS_LOG.length = 0;
    busDeliver("calls-" + SMOKE.id, null, { type: "broadcast", event: "gcall-invite",
      payload: { callId: "foreign-call-1", kind: "video", groupId: "g2", groupName: "Full House", from: { id: NUSRAT.id, name: "Nusrat Jahan", username: "nusrat_test", avatar_url: null, verified: false } } });
    await sleep(500);
    check("group audio: busy reply sent for a foreign invite while in a call",
      busEvents("gcall-busy").length === 1 && busEvents("gcall-busy")[0].payload.callId === "foreign-call-1",
      "busy=" + busEvents("gcall-busy").length);
    check("group audio: no incoming screen shown while busy",
      docA.getElementById("gcallIncoming").classList.contains("hidden") &&
      !docA.getElementById("gcallActive").classList.contains("hidden"));
    // camera toggle hidden in audio calls; end the call from both sides
    check("group audio: camera + switch buttons hidden in an audio call",
      docA.getElementById("gcallCamBtn").classList.contains("hidden") &&
      docA.getElementById("gcallSwitchBtn").classList.contains("hidden"));
    docA.getElementById("gcallEndBtn").click();
    await sleep(500);
    docB.getElementById("gcallEndBtn").click();
    await sleep(500);
    check("group audio: both overlays closed after leaving",
      docA.getElementById("gcallOverlay").classList.contains("hidden") &&
      docB.getElementById("gcallOverlay").classList.contains("hidden"));
  }

  // ---------- capacity: g2 has 5 members, max 4 in the call ----------
  await openMessages(wA);
  await openMessages(wB);
  await openMessages(wC);
  await openMessages(wD);
  await openMessages(wE);
  if (await openChatRow(docA, "Full House")) {
    BUS_LOG.length = 0;
    docA.getElementById("callVideoBtn").click();
    await sleep(900);
    check("capacity: invites sent to all 4 other members of g2",
      invitesTo(SAKIB.id).length === 1 && invitesTo(RAHIM.id).length === 1 &&
      invitesTo(NUSRAT.id).length === 1 && invitesTo(TANIA.id).length === 1);
    docB.getElementById("gcallAcceptBtn").click();
    await sleep(900);
    docC.getElementById("gcallAcceptBtn").click();
    await sleep(900);
    docD.getElementById("gcallAcceptBtn").click();
    await sleep(1200);
    check("capacity: 4 tiles on Smoke (me + Sakib + Rahim + Nusrat)",
      tileIds(docA).length === 4 && tileIds(docA).indexOf(TANIA.id) === -1, "tiles=" + tileIds(docA).join(","));
    check("capacity: 4 tiles on Nusrat", tileIds(docD).length === 4, "tiles=" + tileIds(docD).join(","));
    // Tania (5th) joins -> gcall-full -> leaves with the toast
    docE.getElementById("gcallAcceptBtn").click();
    await sleep(900);
    check("capacity: gcall-full broadcast sent to Tania",
      busEvents("gcall-full").some((m) => m.payload.to === TANIA.id),
      "full=" + JSON.stringify(busEvents("gcall-full")));
    check("capacity: Tania's overlay closed (left the full call)", docE.getElementById("gcallOverlay").classList.contains("hidden"));
    check("capacity: Tania sees the 'full' toast", lastToast(docE).indexOf("full") !== -1, JSON.stringify(lastToast(docE)));
    check("capacity: Tania never got a tile on Smoke's screen",
      tileIds(docA).indexOf(TANIA.id) === -1 && tileIds(docA).length === 4, "tiles=" + tileIds(docA).join(","));
    check("capacity: Tania has no tiles herself", tiles(docE).length === 0);
    // everyone leaves
    docA.getElementById("gcallEndBtn").click();
    await sleep(400);
    docB.getElementById("gcallEndBtn").click();
    await sleep(400);
    docC.getElementById("gcallEndBtn").click();
    await sleep(400);
    docD.getElementById("gcallEndBtn").click();
    await sleep(500);
    check("capacity: all overlays closed at the end",
      docA.getElementById("gcallOverlay").classList.contains("hidden") &&
      docB.getElementById("gcallOverlay").classList.contains("hidden") &&
      docC.getElementById("gcallOverlay").classList.contains("hidden") &&
      docD.getElementById("gcallOverlay").classList.contains("hidden"));
  }

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll group-call checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
