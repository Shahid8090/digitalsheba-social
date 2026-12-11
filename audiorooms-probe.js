#!/usr/bin/env node
/* DigitalSheba — Live audio rooms probe (batch-3 item 19, v8.26).
 * Boots the real app in jsdom FIVE times at once (Smoke, Sakib, Rahim, Nusrat,
 * Tania) sharing one in-process Realtime broadcast bus + one fake
 * RTCPeerConnection that really completes offer/answer/ICE, and drives the
 * audio-room flow end to end (migration v42: audio_rooms +
 * audio_room_participants + room_join/room_set_role/room_end RPCs):
 *  - static: migration content + RLS (no insert/update policy on
 *    participants), markup, i18n en+bn, CSS, ?v=107, sw.js v107
 *  - 1-1 regression + busy guard: Smoke video-calls Sakib, tries to create
 *    a room mid-call -> refused; Sakib declines -> call ends
 *  - create: Smoke creates "Dhaka Adda" -> audio_rooms insert + room_join
 *    (host), host speaker tile + End button, audio-only mic acquired
 *  - lobby + join: Sakib sees the LIVE row, joins as listener (no mic,
 *    mute hidden); mesh join/here/offer/answer/ICE exchanged
 *  - promote: host promotes Sakib -> room_set_role + room-promote -> mic
 *    acquired, speaker tiles on both screens, renegotiation offers, remote
 *    audio attached, speaking ring via the fake analyser
 *  - mute: Sakib mutes -> badge on Smoke's screen + room-state broadcast
 *  - demote: host demotes Sakib -> listener again, tile gone, mute hidden
 *  - end: Rahim joins; host ends the room -> room_end rpc, status ended,
 *    room-ended broadcast, lobby no longer lists it, direct link shows the
 *    ended empty state
 *  - speaker cap: seeded room with 8 speakers -> server RPC refuses a 9th
 *    (speakers_full) and the client-side cap refuses with the toast
 *  - leave: Nusrat hosts "Music Night"; Smoke joins then leaves -> row
 *    deleted + room-leave broadcast + lists updated
 *  - navigate-away leaves: Tania joins, goes to the feed -> row deleted
 *  - busy: a foreign gcall-invite while Smoke is in a room -> gcall-busy
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node audiorooms-probe.js [dir]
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
const migV42 = fs.readFileSync(path.join(DIR, "migration-v42.sql"), "utf8");
const hasMigrationV42 = fs.existsSync(path.join(DIR, "migration-v42.sql"));

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const SMOKE = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const NUSRAT = { id: "44444444-5555-6666-7777-888888888888", name: "Nusrat Jahan", username: "nusrat_test", email: "nusrat@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const TANIA = { id: "55555555-6666-7777-8888-999999999999", name: "Tania Akter", username: "tania_test", email: "tania@test.local", avatar_url: null, cover_url: null, city: "Sylhet", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const U1 = { id: "66666666-7777-8888-9999-000000000001", name: "Uma Test", username: "uma_test", email: "uma@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const U2 = { id: "66666666-7777-8888-9999-000000000002", name: "Vabna Test", username: "vabna_test", email: "vabna@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const U3 = { id: "66666666-7777-8888-9999-000000000003", name: "Wasim Test", username: "wasim_test", email: "wasim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const U4 = { id: "66666666-7777-8888-9999-000000000004", name: "Xenia Test", username: "xenia_test", email: "xenia@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const U5 = { id: "66666666-7777-8888-9999-000000000005", name: "Yasin Test", username: "yasin_test", email: "yasin@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [SMOKE, SAKIB, RAHIM, NUSRAT, TANIA, U1, U2, U3, U4, U5];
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
let FAKE_ROOMS = [];
let FAKE_PARTICIPANTS = [];
let roomSeq = 100;
let partSeq = 100;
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
  if (ch && ch._pgHandlers) {
    ch._pgHandlers.forEach((h) => {
      const i = PG_HANDLERS.indexOf(h);
      if (i !== -1) PG_HANDLERS.splice(i, 1);
    });
    ch._pgHandlers = [];
  }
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

// ---------- postgres_changes bus (rooms list + roster live updates) ----------
const PG_HANDLERS = []; // {ch, table, event, filter, cb}
function pgFilterMatch(filter, row) {
  if (!filter) return true;
  const m = filter.match(/^(\w+)=eq\.(.+)$/);
  if (!m) return true;
  return String(row[m[1]]) === m[2];
}
function pgDeliver(table, event, row) {
  PG_HANDLERS.slice().forEach((h) => {
    if (h.table !== table) return;
    if (h.event !== "*" && h.event !== event) return;
    if (!pgFilterMatch(h.filter, row)) return;
    try { h.cb({ payload: { eventType: event, new: row, old: {} } }); } catch (e) { errors.push("pg handler: " + (e && e.stack ? e.stack.split("\n")[0] : e)); }
  });
}

// ---------- fake room RPCs (same rules as migration-v42.sql) ----------
function fakeRoomRpc(uid, fn, args) {
  if (fn === "room_join") {
    const r = FAKE_ROOMS.find((x) => x.id === args.p_room_id);
    if (!r) return { ok: false, error: "room_not_found" };
    if (r.status !== "live") return { ok: false, error: "room_ended" };
    const ex = FAKE_PARTICIPANTS.find((p) => p.room_id === r.id && p.user_id === uid);
    if (ex) return { ok: true, role: ex.role };
    const role = r.host_id === uid ? "host" : "listener";
    const row = { id: "rp-" + (++partSeq), room_id: r.id, user_id: uid, role, joined_at: new Date().toISOString() };
    FAKE_PARTICIPANTS.push(row);
    pgDeliver("audio_room_participants", "INSERT", { ...row });
    return { ok: true, role };
  }
  if (fn === "room_set_role") {
    const r = FAKE_ROOMS.find((x) => x.id === args.p_room_id);
    if (!r) return { ok: false, error: "room_not_found" };
    if (r.host_id !== uid) return { ok: false, error: "not_host" };
    if (r.status !== "live") return { ok: false, error: "room_ended" };
    if (args.p_user_id === r.host_id) return { ok: false, error: "cannot_change_host" };
    const p = FAKE_PARTICIPANTS.find((x) => x.room_id === r.id && x.user_id === args.p_user_id);
    if (!p) return { ok: false, error: "not_a_participant" };
    if (args.p_role === "speaker") {
      const n = FAKE_PARTICIPANTS.filter((x) => x.room_id === r.id && (x.role === "host" || x.role === "speaker")).length;
      if (n >= 8) return { ok: false, error: "speakers_full" };
    }
    p.role = args.p_role;
    pgDeliver("audio_room_participants", "UPDATE", { ...p });
    return { ok: true, role: args.p_role };
  }
  if (fn === "room_end") {
    const r = FAKE_ROOMS.find((x) => x.id === args.p_room_id);
    if (!r) return { ok: false, error: "room_not_found" };
    if (r.host_id !== uid) return { ok: false, error: "not_host" };
    if (r.status !== "live") return { ok: false, error: "room_ended" };
    r.status = "ended"; r.ended_at = new Date().toISOString();
    pgDeliver("audio_rooms", "UPDATE", { ...r });
    return { ok: true };
  }
  return { ok: false, error: "unknown_rpc" };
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
    } else if (kind === "postgres_changes" && filter && filter.table) {
      const h = { ch: this, table: filter.table, event: filter.event || "*", filter: filter.filter || null, cb };
      PG_HANDLERS.push(h);
      (this._pgHandlers = this._pgHandlers || []).push(h);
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
  removeTrack(sender) { this._senders = this._senders.filter((s) => s !== sender); }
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
      if (this.table === "audio_rooms") {
        const row = { id: "room-" + (++roomSeq), status: "live", created_at: new Date().toISOString(), ended_at: null, ...this._row };
        FAKE_ROOMS.push(row);
        pgDeliver("audio_rooms", "INSERT", { ...row });
        if (this._single) { res({ data: { ...row }, error: null }); return undefined; }
      }
      if (this.table === "audio_room_participants") {
        const row = { id: "rp-" + (++partSeq), joined_at: new Date().toISOString(), ...this._row };
        FAKE_PARTICIPANTS.push(row);
        pgDeliver("audio_room_participants", "INSERT", { ...row });
        if (this._single) { res({ data: { ...row }, error: null }); return undefined; }
      }
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "conversations") applyFilters(FAKE_CONVS).forEach((x) => Object.assign(x, this._row));
      else if (this.table === "conversation_members") applyFilters(FAKE_MEMBERS).forEach((x) => Object.assign(x, this._row));
      else if (this.table === "messages") applyFilters(FAKE_MESSAGES).forEach((x) => Object.assign(x, this._row));
      else if (this.table === "audio_rooms") applyFilters(FAKE_ROOMS).forEach((x) => { Object.assign(x, this._row); pgDeliver("audio_rooms", "UPDATE", { ...x }); });
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "messages") {
        const mid = eqVal("id");
        FAKE_MESSAGES = FAKE_MESSAGES.filter((m) => m.id !== mid);
      }
      if (this.table === "audio_room_participants") {
        const gone = applyFilters(FAKE_PARTICIPANTS);
        FAKE_PARTICIPANTS = FAKE_PARTICIPANTS.filter((p) => gone.indexOf(p) === -1);
        gone.forEach((p) => pgDeliver("audio_room_participants", "DELETE", { ...p }));
      }
      if (this.table === "audio_rooms") {
        const gone = applyFilters(FAKE_ROOMS);
        FAKE_ROOMS = FAKE_ROOMS.filter((r) => gone.indexOf(r) === -1);
        gone.forEach((r) => pgDeliver("audio_rooms", "DELETE", { ...r }));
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
      } else if (this.table === "audio_rooms") {
        const found = FAKE_ROOMS.find((r) => r.id === eqVal("id"));
        data = found ? { ...found } : null;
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
    } else if (this.table === "audio_rooms") {
      data = applyFilters(FAKE_ROOMS).map((x) => ({ ...x }));
      if (this._order) {
        const col = this._order.col, asc = this._order.asc;
        data.sort((a, b) => asc ? new Date(a[col]) - new Date(b[col]) : new Date(b[col]) - new Date(a[col]));
      }
    } else if (this.table === "audio_room_participants") {
      data = applyFilters(FAKE_PARTICIPANTS).map((x) => ({ ...x }));
      if (this._order) {
        const col = this._order.col, asc = this._order.asc;
        data.sort((a, b) => asc ? new Date(a[col]) - new Date(b[col]) : new Date(b[col]) - new Date(a[col]));
      }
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
    rpc: async (fn, args) => {
      rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
      if (fn === "room_join" || fn === "room_set_role" || fn === "room_end") {
        return { data: fakeRoomRpc(profile.id, fn, args || {}), error: null };
      }
      return { data: null, error: null };
    },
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
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } createAnalyser() { return { fftSize: 512, getByteTimeDomainData(arr) { for (let i = 0; i < arr.length; i++) arr[i] = 200; }, connect() {} }; } createMediaStreamSource() { return { connect() {} }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = FakePC;
  window.RTCSessionDescription = class { constructor(d) { Object.assign(this, d || {}); } };
  window.RTCIceCandidate = class { constructor(d) { Object.assign(this, d || {}); } };
  window.MediaStream = class { constructor() { this._t = []; } addTrack(t) { this._t.push(t); } getTracks() { return this._t; } };
  window.__gumCalls = [];
  window.navigator.mediaDevices = { getUserMedia: async (c) => { window.__gumCalls.push(c || {}); return fakeLocalStream(); }, enumerateDevices: async () => [] };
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
  check("migration-v42.sql exists with rooms + participants + 3 RPCs + realtime",
    migV42.indexOf("create table if not exists public.audio_rooms") !== -1 &&
    migV42.indexOf("create table if not exists public.audio_room_participants") !== -1 &&
    migV42.indexOf("room_join") !== -1 && migV42.indexOf("room_set_role") !== -1 &&
    migV42.indexOf("room_end") !== -1 &&
    migV42.indexOf("alter publication supabase_realtime add table public.audio_rooms") !== -1 &&
    migV42.indexOf("alter publication supabase_realtime add table public.audio_room_participants") !== -1 &&
    migV42.indexOf("security definer") !== -1 &&
    migV42.indexOf("audio_room_participants_one_per_room") !== -1);
  check("migration-v42 RLS: rooms 4 policies, participants select+delete only (no insert/update policy)",
    migV42.indexOf("audio_rooms_select") !== -1 && migV42.indexOf("audio_rooms_insert_own") !== -1 &&
    migV42.indexOf("audio_rooms_update_host") !== -1 && migV42.indexOf("audio_rooms_delete_host") !== -1 &&
    migV42.indexOf("audio_room_participants_select") !== -1 &&
    migV42.indexOf("audio_room_participants_delete") !== -1 &&
    migV42.indexOf("audio_room_participants_insert") === -1 &&
    migV42.indexOf("audio_room_participants_update") === -1);
  check("rooms markup in index.html",
    html.indexOf('id="page-rooms"') !== -1 && html.indexOf('id="roomsList"') !== -1 &&
    html.indexOf('id="roomsEmpty"') !== -1 && html.indexOf('id="roomsCreateBtn"') !== -1 &&
    html.indexOf('id="page-room"') !== -1 && html.indexOf('id="roomView"') !== -1 &&
    html.indexOf('id="roomSpeakers"') !== -1 && html.indexOf('id="roomListeners"') !== -1 &&
    html.indexOf('id="roomMuteBtn"') !== -1 && html.indexOf('id="roomLeaveBtn"') !== -1 &&
    html.indexOf('id="roomEndBtn"') !== -1 && html.indexOf('id="roomCreateModal"') !== -1 &&
    html.indexOf('id="roomTitleInput"') !== -1 && html.indexOf('id="roomCreateSubmit"') !== -1 &&
    html.indexOf('data-nav="rooms"') !== -1 && html.indexOf('data-i18n="audio_rooms"') !== -1);
  check("app.js has audio-room code",
    appSrc.indexOf("freshRoomState") !== -1 && appSrc.indexOf("loadRoomsLobby") !== -1 &&
    appSrc.indexOf("loadRoom") !== -1 && appSrc.indexOf("roomReloadRoster") !== -1 &&
    appSrc.indexOf("paintRoom") !== -1 && appSrc.indexOf("room_join") !== -1 &&
    appSrc.indexOf("room_set_role") !== -1 && appSrc.indexOf("room_end") !== -1 &&
    appSrc.indexOf("ROOM_MAX_SPEAKERS = 8") !== -1 &&
    appSrc.indexOf('"room-" + c.id') !== -1 && appSrc.indexOf("roomMakeOffer") !== -1 &&
    appSrc.indexOf("roomHandleOffer") !== -1 && appSrc.indexOf("becomeRoomSpeaker") !== -1 &&
    appSrc.indexOf("becomeRoomListener") !== -1 && appSrc.indexOf("roomPromote") !== -1 &&
    appSrc.indexOf("roomDemote") !== -1 && appSrc.indexOf("leaveRoom") !== -1 &&
    appSrc.indexOf("endRoom") !== -1 && appSrc.indexOf("cleanupRoom") !== -1 &&
    appSrc.indexOf("roomSpeakingTick") !== -1 && appSrc.indexOf("roomEnsureAnalyser") !== -1);
  check("audio-room offerer rule: smaller user id offers (no glare)",
    appSrc.indexOf("state.me.id < from.id") !== -1);
  check("busy guards include rooms (calls refuse while in a room and vice versa)",
    appSrc.indexOf("call || gcall || room") !== -1);
  check("no new notification type (rooms need no push)",
    appSrc.indexOf("room_invite") === -1 && appSrc.indexOf("NOTIF_TYPES") !== -1);
  check("i18n keys for audio rooms (en+bn)",
    appSrc.indexOf('audio_rooms: "Audio rooms"') !== -1 &&
    appSrc.indexOf('audio_rooms_tagline: "Live audio rooms') !== -1 &&
    appSrc.indexOf('room_title_required: "Give the room a title"') !== -1 &&
    appSrc.indexOf('no_live_rooms: "No live rooms') !== -1 &&
    appSrc.indexOf('promote_to_speaker: "Make speaker"') !== -1 &&
    appSrc.indexOf('demote_to_listener: "Move to listeners"') !== -1 &&
    appSrc.indexOf('room_speakers_full: "Already 8 speakers in this room"') !== -1 &&
    appSrc.indexOf('you_are_listening: "You\'re listening') !== -1 &&
    appSrc.indexOf('confirm_end_room: "End this room for everyone?"') !== -1 &&
    appSrc.indexOf('audio_rooms: "অডিও রুম"') !== -1 &&
    appSrc.indexOf('promote_to_speaker: "স্পিকার করুন"') !== -1 &&
    appSrc.indexOf('room_speakers_full: "এই রুমে ইতিমধ্যে ৮ জন স্পিকার আছেন"') !== -1 &&
    appSrc.indexOf('leave_room: "রুম ছাড়ুন"') !== -1);
  check("audio-room CSS present",
    css.indexOf(".room-row") !== -1 && css.indexOf(".room-live-badge") !== -1 &&
    css.indexOf(".room-speakers") !== -1 && css.indexOf(".room-tile") !== -1 &&
    css.indexOf(".room-tile.speaking") !== -1 && css.indexOf(".room-tile-muted") !== -1 &&
    css.indexOf(".room-listener-row") !== -1 && css.indexOf(".room-controls") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  const busEvents = (event) => BUS_LOG.filter((m) => m.event === event);
  const speakerTiles = (doc) => [...doc.querySelectorAll("#roomSpeakers .room-tile")].map((t) => t.getAttribute("data-room-tile"));
  const listenerNames = (doc) => [...doc.querySelectorAll("#roomListeners .room-listener-row")].map((r) => r.textContent);
  const tileMutedHidden = (doc, id) => {
    const tile = doc.querySelector('#roomSpeakers [data-room-tile="' + id + '"]');
    if (!tile) return null;
    return tile.querySelector(".room-tile-muted").classList.contains("hidden");
  };
  const roomRow = (doc, title) => [...doc.querySelectorAll("#roomsList .room-row")].find((r) => r.textContent.indexOf(title) !== -1);
  async function openRooms(w) {
    w.location.hash = "#rooms";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return w.document;
  }
  async function openRoomByHash(w, id) {
    w.location.hash = "#room/" + id;
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return w.document;
  }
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

  // ---------- boot all five users ----------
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
  check("rooms menu item present in the menu",
    [...docA.querySelectorAll(".menu-item")].some((b) => b.getAttribute("data-nav") === "rooms"));

  // ---------- 1-1 regression: Smoke video-calls Sakib, Sakib declines ----------
  await openMessages(wA);
  await openMessages(wB);
  if (await openChatRow(docA, "Sakib Hasan")) {
    docA.getElementById("callVideoBtn").click();
    await sleep(800);
    check("1-1: outgoing screen shows for Smoke", !docA.getElementById("callOutgoing").classList.contains("hidden"));
    check("1-1: Sakib sees the incoming screen", !docB.getElementById("callIncoming").classList.contains("hidden"));
    // busy guard: while in a 1-1 call, creating a room is refused
    await openRooms(wA);
    await sleep(600);
    docA.getElementById("roomsCreateBtn").click();
    await sleep(400);
    check("busy: create-room modal opens during a call", !docA.getElementById("roomCreateModal").classList.contains("hidden"));
    docA.getElementById("roomTitleInput").value = "Should Not Exist";
    docA.getElementById("roomCreateSubmit").click();
    await sleep(600);
    check("busy: room creation refused while in a 1-1 call",
      lastToast(docA).indexOf("already in a call") !== -1 && FAKE_ROOMS.length === 0,
      JSON.stringify(lastToast(docA)) + " rooms=" + FAKE_ROOMS.length);
    docA.getElementById("roomCreateClose").click();
    docB.getElementById("callDeclineBtn").click();
    await sleep(800);
    check("1-1: Smoke's outgoing screen closes after decline", docA.getElementById("callOverlay").classList.contains("hidden"));
  }

  // ---------- Smoke creates "Dhaka Adda" (host + speaker) ----------
  await openRooms(wA);
  docA.getElementById("roomsCreateBtn").click();
  await sleep(400);
  check("create: modal opens", !docA.getElementById("roomCreateModal").classList.contains("hidden"));
  docA.getElementById("roomTitleInput").value = "";
  docA.getElementById("roomCreateSubmit").click();
  await sleep(500);
  check("create: empty title refused, no room inserted",
    lastToast(docA).indexOf("title") !== -1 && FAKE_ROOMS.length === 0, JSON.stringify(lastToast(docA)));
  docA.getElementById("roomTitleInput").value = "Dhaka Adda";
  BUS_LOG.length = 0;
  docA.getElementById("roomCreateSubmit").click();
  await sleep(1400);
  check("create: room inserted in audio_rooms (host = Smoke, live)",
    FAKE_ROOMS.length === 1 && FAKE_ROOMS[0].title === "Dhaka Adda" &&
    FAKE_ROOMS[0].host_id === SMOKE.id && FAKE_ROOMS[0].status === "live",
    JSON.stringify(FAKE_ROOMS[0]));
  const roomId = FAKE_ROOMS[0].id;
  check("create: host joined via room_join rpc (role host)",
    rpcCalls.some((r) => r.fn === "room_join" && r.args.p_room_id === roomId) &&
    FAKE_PARTICIPANTS.some((p) => p.room_id === roomId && p.user_id === SMOKE.id && p.role === "host"),
    JSON.stringify(rpcCalls.filter((r) => r.fn === "room_join")));
  check("create: room view opens for the host",
    !docA.getElementById("roomView").classList.contains("hidden") &&
    docA.getElementById("roomTitle").textContent === "Dhaka Adda");
  check("create: host sees his own speaker tile + host controls (End, not Leave)",
    speakerTiles(docA).join(",") === SMOKE.id &&
    docA.getElementById("roomEndBtn").classList.contains("hidden") === false &&
    docA.getElementById("roomLeaveBtn").classList.contains("hidden") === true,
    "tiles=" + speakerTiles(docA).join(","));
  check("create: host acquired mic (audio-only getUserMedia)",
    wA.__gumCalls.length === 2 && wA.__gumCalls[1].audio && !wA.__gumCalls[1].video,
    JSON.stringify(wA.__gumCalls));
  check("create: host mute button enabled (he is speaking)",
    docA.getElementById("roomMuteBtn").disabled === false &&
    docA.getElementById("roomStatusLine").textContent.indexOf("speaking") !== -1,
    JSON.stringify(docA.getElementById("roomStatusLine").textContent));

  // ---------- Sakib sees the room in the lobby and joins as listener ----------
  await openRooms(wB);
  const rowB = roomRow(docB, "Dhaka Adda");
  check("lobby: Sakib sees the live room row (LIVE badge + host + counts)",
    !!rowB && rowB.textContent.indexOf("LIVE") !== -1 &&
    rowB.textContent.indexOf("Smoke Test") !== -1 &&
    rowB.textContent.indexOf("Speakers") !== -1,
    rowB ? JSON.stringify(rowB.textContent) : "no row");
  BUS_LOG.length = 0;
  rowB.querySelector("button").click();
  await sleep(1400);
  check("join: Sakib's room view opens as listener (no speaker tile for him)",
    !docB.getElementById("roomView").classList.contains("hidden") &&
    speakerTiles(docB).join(",") === SMOKE.id,
    "tiles=" + speakerTiles(docB).join(","));
  check("join: Sakib is a listener (row in listeners list, mute hidden, no mic)",
    listenerNames(docB).some((s) => s.indexOf("Sakib Hasan") !== -1) &&
    docB.getElementById("roomMuteBtn").classList.contains("hidden") === true &&
    wB.__gumCalls.length === 0,
    "listeners=" + JSON.stringify(listenerNames(docB)) + " gum=" + wB.__gumCalls.length);
  check("join: host sees Sakib in the listeners list with a Promote button",
    listenerNames(docA).some((s) => s.indexOf("Sakib Hasan") !== -1) &&
    [...docA.querySelectorAll("#roomListeners .room-listener-row button")].length === 2, // Promote + Kick (B6)
    JSON.stringify(listenerNames(docA)));
  check("join: mesh handshake exchanged (join/here/offer/answer/ICE)",
    busEvents("room-join").length >= 1 && busEvents("room-here").length >= 1 &&
    busEvents("room-offer").length >= 1 && busEvents("room-answer").length >= 1 &&
    busEvents("room-ice").length >= 2,
    "join=" + busEvents("room-join").length + " here=" + busEvents("room-here").length +
    " offer=" + busEvents("room-offer").length + " answer=" + busEvents("room-answer").length +
    " ice=" + busEvents("room-ice").length);

  // ---------- host promotes Sakib to speaker ----------
  const offersBefore = busEvents("room-offer").length;
  const promRow = [...docA.querySelectorAll("#roomListeners .room-listener-row")].find((r) => r.textContent.indexOf("Sakib Hasan") !== -1);
  promRow.querySelector("button").click();
  await sleep(1500);
  check("promote: room_set_role rpc called (speaker)",
    rpcCalls.some((r) => r.fn === "room_set_role" && r.args.p_user_id === SAKIB.id && r.args.p_role === "speaker"));
  check("promote: Sakib's role is speaker in the participants table",
    FAKE_PARTICIPANTS.some((p) => p.room_id === roomId && p.user_id === SAKIB.id && p.role === "speaker"));
  check("promote: Sakib gets a speaker tile on both screens (self first on each)",
    speakerTiles(docA).slice().sort().join(",") === [SMOKE.id, SAKIB.id].sort().join(",") &&
    speakerTiles(docB).slice().sort().join(",") === [SMOKE.id, SAKIB.id].sort().join(","),
    "A=" + speakerTiles(docA).join(",") + " B=" + speakerTiles(docB).join(","));
  check("promote: Sakib acquired mic on promotion (audio-only)",
    wB.__gumCalls.length === 1 && wB.__gumCalls[0].audio && !wB.__gumCalls[0].video,
    JSON.stringify(wB.__gumCalls));
  check("promote: renegotiation offers sent after adding the mic track",
    busEvents("room-offer").length > offersBefore,
    "before=" + offersBefore + " after=" + busEvents("room-offer").length);
  check("promote: remote audio attached to Sakib's tile on Smoke's screen",
    (() => {
      const tile = docA.querySelector('#roomSpeakers [data-room-tile="' + SAKIB.id + '"]');
      const au = tile && tile.querySelector("audio");
      return !!(au && au.srcObject);
    })());
  check("promote: Sakib's mute button enabled after promotion",
    docB.getElementById("roomMuteBtn").disabled === false);
  await sleep(900);
  check("speaking: a speaker tile shows the speaking ring (analyser works)",
    [...docA.querySelectorAll("#roomSpeakers .room-tile.speaking")].length >= 1,
    "speaking=" + [...docA.querySelectorAll("#roomSpeakers .room-tile.speaking")].length);

  // ---------- mute: Sakib mutes, badge shows on Smoke's screen ----------
  check("mute: Sakib's muted badge hidden before muting", tileMutedHidden(docA, SAKIB.id) === true);
  docB.getElementById("roomMuteBtn").click();
  await sleep(600);
  check("mute: Sakib's muted badge shows on Smoke's screen after mute",
    tileMutedHidden(docA, SAKIB.id) === false, "hidden=" + tileMutedHidden(docA, SAKIB.id));
  check("mute: room-state broadcast sent", busEvents("room-state").length >= 1);
  docB.getElementById("roomMuteBtn").click();
  await sleep(500);

  // ---------- demote: host moves Sakib back to listeners ----------
  const demBtn = docA.querySelector('#roomSpeakers [data-room-tile="' + SAKIB.id + '"] .room-demote-btn');
  check("demote: host sees a Demote button on Sakib's speaker tile", !!demBtn);
  if (demBtn) demBtn.click();
  await sleep(1400);
  check("demote: room_set_role rpc called (listener)",
    rpcCalls.some((r) => r.fn === "room_set_role" && r.args.p_user_id === SAKIB.id && r.args.p_role === "listener"));
  check("demote: Sakib back in the listeners list, tile gone on both screens",
    speakerTiles(docA).join(",") === SMOKE.id && speakerTiles(docB).join(",") === SMOKE.id &&
    listenerNames(docA).some((s) => s.indexOf("Sakib Hasan") !== -1),
    "A tiles=" + speakerTiles(docA).join(",") + " listeners=" + JSON.stringify(listenerNames(docA)));
  check("demote: Sakib's mute button hidden again (listener)",
    docB.getElementById("roomMuteBtn").classList.contains("hidden") === true);

  // ---------- Rahim joins as listener; busy guard for group-call invites ----------
  await openRooms(wC);
  const rowC = roomRow(docC, "Dhaka Adda");
  rowC.querySelector("button").click();
  await sleep(1300);
  check("join2: Rahim joins as listener",
    listenerNames(docC).some((s) => s.indexOf("Rahim Uddin") !== -1) &&
    listenerNames(docA).some((s) => s.indexOf("Rahim Uddin") !== -1),
    JSON.stringify(listenerNames(docA)));
  BUS_LOG.length = 0;
  busDeliver("calls-" + SMOKE.id, null, { type: "broadcast", event: "gcall-invite",
    payload: { callId: "foreign-call-1", kind: "video", groupId: "g2", groupName: "Full House", from: { id: NUSRAT.id, name: "Nusrat Jahan", username: "nusrat_test", avatar_url: null, verified: false } } });
  await sleep(500);
  check("busy: group-call invite while in a room gets a gcall-busy reply, no incoming screen",
    busEvents("gcall-busy").length === 1 && busEvents("gcall-busy")[0].payload.callId === "foreign-call-1" &&
    docA.getElementById("gcallIncoming").classList.contains("hidden"),
    "busy=" + busEvents("gcall-busy").length);

  // ---------- host ends the room ----------
  docA.getElementById("roomEndBtn").click();
  await sleep(1200);
  check("end: room_end rpc called by the host",
    rpcCalls.some((r) => r.fn === "room_end" && r.args.p_room_id === roomId));
  check("end: room status is ended in audio_rooms",
    FAKE_ROOMS[0].status === "ended" && !!FAKE_ROOMS[0].ended_at);
  check("end: room-ended broadcast sent", busEvents("room-ended").length >= 1);
  check("end: host lands back on the rooms list",
    !docA.getElementById("page-rooms").classList.contains("hidden"));
  check("end: Rahim lands back on the rooms list too",
    !docC.getElementById("page-rooms").classList.contains("hidden"));
  await sleep(1500);
  check("end: ended room no longer listed in the lobby",
    !roomRow(docA, "Dhaka Adda") && !roomRow(docC, "Dhaka Adda"));
  // ended room: direct link shows the ended empty state
  await openRoomByHash(wB, roomId);
  check("end: direct link to an ended room shows the ended empty state",
    !docB.getElementById("roomEmpty").classList.contains("hidden") &&
    docB.getElementById("roomEmptyText").textContent.indexOf("ended") !== -1,
    JSON.stringify(docB.getElementById("roomEmptyText").textContent));

  // ---------- speaker cap: seeded room with 8 speakers, promote a 9th ----------
  const capRoom = { id: "room-cap-1", host_id: SMOKE.id, title: "Full House", status: "live", created_at: new Date().toISOString(), ended_at: null };
  FAKE_ROOMS.push(capRoom);
  const capSpeakers = [SMOKE, SAKIB, RAHIM, NUSRAT, TANIA, U1, U2, U3];
  capSpeakers.forEach((p, i) => FAKE_PARTICIPANTS.push({ id: "rp-cap-" + i, room_id: capRoom.id, user_id: p.id, role: i === 0 ? "host" : "speaker", joined_at: new Date(Date.now() - (9 - i) * 60000).toISOString() }));
  FAKE_PARTICIPANTS.push({ id: "rp-cap-9", room_id: capRoom.id, user_id: U4.id, role: "listener", joined_at: new Date().toISOString() });
  const capRpc = fakeRoomRpc(SMOKE.id, "room_set_role", { p_room_id: capRoom.id, p_user_id: U4.id, p_role: "speaker" });
  check("cap: server RPC refuses a 9th speaker (speakers_full)",
    capRpc.ok === false && capRpc.error === "speakers_full", JSON.stringify(capRpc));
  check("cap: the 9th user stays a listener after the refused RPC",
    FAKE_PARTICIPANTS.some((p) => p.room_id === capRoom.id && p.user_id === U4.id && p.role === "listener"));
  await openRoomByHash(wA, capRoom.id);
  check("cap: host opens the seeded room (8 speaker tiles)",
    speakerTiles(docA).length === 8, "tiles=" + speakerTiles(docA).length);
  const u4Row = [...docA.querySelectorAll("#roomListeners .room-listener-row")].find((r) => r.textContent.indexOf("Xenia Test") !== -1);
  check("cap: the 9th user is listed as a listener with a Promote button", !!u4Row && !!u4Row.querySelector("button"));
  if (u4Row) u4Row.querySelector("button").click();
  await sleep(700);
  check("cap: client-side cap refuses the promote with the '8 speakers' toast",
    lastToast(docA).indexOf("8 speakers") !== -1, JSON.stringify(lastToast(docA)));
  check("cap: still 8 speakers after the refused promote",
    FAKE_PARTICIPANTS.filter((p) => p.room_id === capRoom.id && (p.role === "host" || p.role === "speaker")).length === 8);
  // host leaves the cap room (navigating away ends it — host presence rule)
  wA.location.hash = "#rooms";
  wA.dispatchEvent(new wA.Event("hashchange"));
  await sleep(1000);
  check("host-leave: navigating away as host ends the room",
    FAKE_ROOMS.find((r) => r.id === capRoom.id).status === "ended");

  // ---------- leave: Nusrat hosts "Music Night", Smoke joins then leaves ----------
  await openRooms(wD);
  wD.document.getElementById("roomsCreateBtn").click();
  await sleep(400);
  wD.document.getElementById("roomTitleInput").value = "Music Night";
  wD.document.getElementById("roomCreateSubmit").click();
  await sleep(1400);
  const musicRoom = FAKE_ROOMS.find((r) => r.title === "Music Night");
  check("leave: Nusrat created 'Music Night' as host", !!musicRoom && musicRoom.host_id === NUSRAT.id);
  await openRooms(wA);
  const rowA2 = roomRow(docA, "Music Night");
  rowA2.querySelector("button").click();
  await sleep(1300);
  check("leave: Smoke joined as listener",
    listenerNames(docD).some((s) => s.indexOf("Smoke Test") !== -1));
  BUS_LOG.length = 0;
  docA.getElementById("roomLeaveBtn").click();
  await sleep(900);
  check("leave: Smoke's participant row deleted",
    !FAKE_PARTICIPANTS.some((p) => p.room_id === musicRoom.id && p.user_id === SMOKE.id));
  check("leave: room-leave broadcast sent", busEvents("room-leave").length >= 1);
  check("leave: Smoke lands back on the rooms list",
    !docA.getElementById("page-rooms").classList.contains("hidden"));
  check("leave: Smoke gone from Nusrat's listeners list",
    !listenerNames(docD).some((s) => s.indexOf("Smoke Test") !== -1),
    JSON.stringify(listenerNames(docD)));

  // ---------- navigate-away leaves: Tania joins, then goes to the feed ----------
  await openRooms(wE);
  const rowE = roomRow(docE, "Music Night");
  rowE.querySelector("button").click();
  await sleep(1300);
  check("nav-away: Tania joined as listener",
    listenerNames(docD).some((s) => s.indexOf("Tania Akter") !== -1));
  wE.location.hash = "#feed";
  wE.dispatchEvent(new wE.Event("hashchange"));
  await sleep(1000);
  check("nav-away: Tania's participant row deleted after navigating away",
    !FAKE_PARTICIPANTS.some((p) => p.room_id === musicRoom.id && p.user_id === TANIA.id));
  check("nav-away: Tania gone from Nusrat's listeners list",
    !listenerNames(docD).some((s) => s.indexOf("Tania Akter") !== -1),
    JSON.stringify(listenerNames(docD)));
  // Nusrat ends Music Night to leave a clean state
  docD.getElementById("roomEndBtn").click();
  await sleep(900);
  check("cleanup: Music Night ended by its host",
    FAKE_ROOMS.find((r) => r.id === musicRoom.id).status === "ended");

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll audio-room checks passed.");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
