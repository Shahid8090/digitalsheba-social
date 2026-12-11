#!/usr/bin/env node
/* P3 probe: message forward + edit own message (edited marker),
 * behavioural via jsdom + static migration v61 checks. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(DIR, "migration-v61.sql"), "utf8");
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + String(e && e.message || e)));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER2 = { id: "33333333-4444-5555-6666-777777777777", name: "Second Peer", username: "second_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PROFILES = [ME, PEER, PEER2];
const now = Date.now();
let MSGS = [
  { id: "a1", sender_id: PEER.id, receiver_id: ME.id, conversation_id: null,
    content: "peer says hello", image_url: null, audio_url: null, video_url: null,
    call_info: null, parent_id: null, sticker_id: null, location_lat: null,
    location_lng: null, is_read: true, is_forwarded: false, edited_at: null,
    created_at: new Date(now - 50000).toISOString() },
  { id: "a2", sender_id: ME.id, receiver_id: PEER.id, conversation_id: null,
    content: "my original text", image_url: null, audio_url: null, video_url: null,
    call_info: null, parent_id: null, sticker_id: null, location_lat: null,
    location_lng: null, is_read: true, is_forwarded: false, edited_at: null,
    created_at: new Date(now - 40000).toISOString() },
  { id: "a3", sender_id: PEER.id, receiver_id: ME.id, conversation_id: null,
    content: "already forwarded note", image_url: null, audio_url: null, video_url: null,
    call_info: null, parent_id: null, sticker_id: null, location_lat: null,
    location_lng: null, is_read: true, is_forwarded: true, edited_at: null,
    created_at: new Date(now - 30000).toISOString() },
  { id: "a4", sender_id: ME.id, receiver_id: PEER.id, conversation_id: null,
    content: "edited earlier", image_url: null, audio_url: null, video_url: null,
    call_info: null, parent_id: null, sticker_id: null, location_lat: null,
    location_lng: null, is_read: true, is_forwarded: false,
    edited_at: new Date(now - 20000).toISOString(),
    created_at: new Date(now - 25000).toISOString() },
  { id: "p2m1", sender_id: PEER2.id, receiver_id: ME.id, conversation_id: null,
    content: "hello from second", image_url: null, audio_url: null, video_url: null,
    call_info: null, parent_id: null, sticker_id: null, location_lat: null,
    location_lng: null, is_read: true, is_forwarded: false, edited_at: null,
    created_at: new Date(now - 1000).toISOString() },
];
const inserted = [];
const updated = [];
let seq = 1000;
class Query {
  constructor(table) { this.table = table; this._f = []; this._in = null; this._neq = []; this._gt = []; this._lt = []; this._isNull = null; this._op = null; this._row = null; this._single = false; this._limit = null; this._range = null; }
  select() { return this; }
  eq(c, v) { this._f.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(c, v) { this._in = { col: c, vals: v }; return this; }
  order(c, o) { this._order = { col: c, asc: !o || o.ascending !== false }; return this; }
  limit(n) { this._limit = n; return this; }
  range(a, b) { this._range = [a, b]; return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt(c, v) { this._lt.push([c, v]); return this; }
  gte() { return this; } lte() { return this; } like() { return this; } ilike() { return this; }
  is(c, v) { if (v === null) this._isNull = c; return this; }
  not() { return this; } or(s) { this._or = s; return this; }
  match() { return this; } filter() { return this; } contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row) { this._op = "upsert"; this._row = row; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  apply(rows) {
    return rows.filter((r) => {
      for (const [c, v] of this._f) if (r[c] !== v) return false;
      if (this._in && this._in.vals.indexOf(r[this._in.col]) === -1) return false;
      if (this._isNull && r[this._isNull] != null) return false;
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      for (const [c, v] of this._gt) if (!(r[c] > v)) return false;
      for (const [c, v] of this._lt) if (!(r[c] < v)) return false;
      if (this._or) {
        const groups = [...this._or.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1]);
        let ok;
        if (groups.length) ok = groups.some((g) => g.split(",").every((t) => { const [c, v] = t.split(".eq."); return String(r[c]) === v; }));
        else ok = this._or.split(",").some((t) => { const [c, v] = t.split(".eq."); return String(r[c]) === v; });
        if (!ok) return false;
      }
      return true;
    });
  }
  then(res) {
    let data = [];
    if (this._op === "insert") {
      if (this.table === "messages") {
        const row = { id: "new" + (seq++), created_at: new Date().toISOString(), is_read: false,
          image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null,
          sticker_id: null, location_lat: null, location_lng: null, conversation_id: null, receiver_id: null, ...this._row };
        MSGS.push(row); inserted.push({ ...this._row });
        data = [row];
      }
    } else if (this._op === "update") {
      if (this.table === "messages") { data = this.apply(MSGS); updated.push({ ...this._row });
        data.forEach((x) => { Object.assign(x, this._row);
          if (this._row.content !== undefined) x.edited_at = new Date().toISOString(); }); }
    } else if (this._op === "delete") {
      if (this.table === "messages") { data = this.apply(MSGS); const ids = data.map((x) => x.id); MSGS = MSGS.filter((x) => ids.indexOf(x.id) === -1); }
    } else if (this._single) {
      data = this.table === "profiles" ? { ...ME } : null;
      if (this.table === "profiles") { const f = this._f.find((x) => x[0] === "id"); if (f) data = { ...(PROFILES.find((p) => p.id === f[1]) || ME) }; }
    } else if (this.table === "profiles") {
      data = PROFILES.map((p) => ({ ...p }));
      if (this._in) data = data.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      data = this.apply(data);
    } else if (this.table === "messages") {
      data = this.apply(MSGS).map((m) => ({ ...m }));
      if (this._order) data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      if (this._range) data = data.slice(this._range[0], this._range[1] + 1);
      if (this._limit) data = data.slice(0, this._limit);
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
    getSession: async () => ({ data: { session: { user: { id: ME.id, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } }, access_token: "fake" } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
    signInWithPassword: async () => ({ data: { user: { id: ME.id }, session: {} }, error: null }),
    signUp: async () => ({ data: { user: { id: ME.id } }, error: null }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async () => ({ data: { user: { id: ME.id } }, error: null }),
    getUser: async () => ({ data: { user: { id: ME.id } }, error: null }),
  },
  from: (t) => new Query(t),
  rpc: async (fn) => ({ data: fn === "my_blockers" ? [] : null, error: null }),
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
async function main() {
  // static checks — migration v61
  check("migration edited_at column", mig.indexOf("add column if not exists edited_at") !== -1);
  check("migration is_forwarded column", mig.indexOf("add column if not exists is_forwarded") !== -1);
  check("migration update party policy", mig.indexOf("messages_update_party") !== -1);
  check("migration sender-only edit guard", mig.indexOf("only the sender can edit this message") !== -1);
  check("migration server edited stamp", mig.indexOf("new.edited_at := now()") !== -1);
  check("migration forwarded media provenance", mig.indexOf("is_conversation_member(m.conversation_id, new.sender_id)") !== -1);
  check("migration call records not forwardable", mig.indexOf("call records cannot be forwarded") !== -1);
  check("client forward picker", appSrc.indexOf("function openForwardPicker") !== -1 && html.indexOf('id="forwardMsgModal"') !== -1);
  check("client edit modal", appSrc.indexOf("function openEditMessage") !== -1 && html.indexOf('id="editMsgModal"') !== -1);
  check("version bumped", /styles\.css\?v=\d+/.test(html));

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
  window.URL.createObjectURL = () => "blob:fake"; window.URL.revokeObjectURL = () => {};
  window.navigator.clipboard = { writeText: async () => {}, readText: async () => "" };
  window.navigator.share = async () => {};
  window.HTMLCanvasElement.prototype.getContext = function () { return new Proxy({}, { get: (t, k) => (k === "canvas" ? this : (...a) => ({})), set: () => true }); };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  window.confirm = () => true;
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  const doc = window.document;
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  window.location.hash = "#messages/" + PEER.id;
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(900);
  const rowOf = (id) => doc.querySelector('[data-msg-id="' + id + '"]');
  const menuBtns = (id) => [...rowOf(id).querySelectorAll(".post-menu-list button")].map((b) => b.textContent.trim());
  check("thread rendered", !!rowOf("a1") && !!rowOf("a2"));
  check("forwarded label shown", rowOf("a3").textContent.indexOf("Forwarded") !== -1);
  check("edited marker shown", rowOf("a4").textContent.indexOf("Edited") !== -1);
  check("own menu has Edit + Forward", menuBtns("a2").some((x) => x.indexOf("Edit message") !== -1) &&
        menuBtns("a2").some((x) => x.indexOf("Forward message") !== -1), menuBtns("a2").join("|"));
  check("peer menu has Forward, no Edit", menuBtns("a1").some((x) => x.indexOf("Forward message") !== -1) &&
        !menuBtns("a1").some((x) => x.indexOf("Edit message") !== -1), menuBtns("a1").join("|"));

  // edit own message
  [...rowOf("a2").querySelectorAll(".post-menu-list button")]
    .find((b) => b.textContent.indexOf("Edit message") !== -1).click();
  await sleep(200);
  check("edit modal opens with current text",
    !doc.getElementById("editMsgModal").classList.contains("hidden") &&
    doc.getElementById("editMsgInput").value === "my original text");
  doc.getElementById("editMsgInput").value = "my corrected text";
  doc.getElementById("editMsgForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  check("edit update sent", updated.some((u) => u.content === "my corrected text"));
  check("bubble shows new text + Edited", rowOf("a2").textContent.indexOf("my corrected text") !== -1 &&
        rowOf("a2").textContent.indexOf("Edited") !== -1, rowOf("a2").textContent);
  check("edit modal closed", doc.getElementById("editMsgModal").classList.contains("hidden"));

  // forward peer message to Second Peer
  const beforeIns = inserted.length;
  [...rowOf("a1").querySelectorAll(".post-menu-list button")]
    .find((b) => b.textContent.indexOf("Forward message") !== -1).click();
  await sleep(600);
  check("forward picker opens", !doc.getElementById("forwardMsgModal").classList.contains("hidden"));
  const fwdRows = [...doc.querySelectorAll("#forwardMsgList .person-row")];
  const target = fwdRows.find((r) => r.textContent.indexOf("Second Peer") !== -1);
  check("forward target listed", !!target, fwdRows.map((r) => r.textContent.trim()).join("|"));
  if (target) target.querySelector("button").click();
  await sleep(900);
  const fwd = inserted.slice(beforeIns).find((x) => x.is_forwarded);
  check("forward insert to second peer", !!fwd && fwd.receiver_id === PEER2.id &&
        fwd.content === "peer says hello" && !fwd.parent_id, JSON.stringify(fwd));
  check("forward picker closed", doc.getElementById("forwardMsgModal").classList.contains("hidden"));

  console.log("--- unique errors (" + errors.length + ") ---");
  [...new Set(errors.map((e) => String(e).split("\n")[0].slice(0, 220)))].forEach((e) => console.log(" * " + e));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
