#!/usr/bin/env node
/* B5 chat bug-hunt probe: newest-300 thread + load earlier, per-chat
 * drafts, double-submit guard, static migration/client checks. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(DIR, "migration-v52.sql"), "utf8");
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + String(e && e.message || e)));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER2 = { id: "33333333-4444-5555-6666-777777777777", name: "Second Peer", username: "second_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PROFILES = [ME, PEER, PEER2];
const now = Date.now();
let MSGS = [];
for (let i = 1; i <= 350; i++) {
  MSGS.push({ id: "m" + i, sender_id: i % 2 ? PEER.id : ME.id, receiver_id: i % 2 ? ME.id : PEER.id,
    conversation_id: null, content: "message number " + i, image_url: null, audio_url: null,
    video_url: null, call_info: null, parent_id: null, sticker_id: null,
    location_lat: null, location_lng: null, is_read: true,
    created_at: new Date(now - (400 - i) * 60000).toISOString() });
}
MSGS.push({ id: "p2m1", sender_id: PEER2.id, receiver_id: ME.id, conversation_id: null,
  content: "hello from second", image_url: null, audio_url: null, video_url: null,
  call_info: null, parent_id: null, sticker_id: null, location_lat: null, location_lng: null,
  is_read: true, created_at: new Date(now - 1000).toISOString() });
const inserted = [];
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
      if (this.table === "messages") { data = this.apply(MSGS); data.forEach((x) => Object.assign(x, this._row)); }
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
  // static checks
  check("migration member helper", mig.indexOf("is_conversation_member") !== -1 && mig.indexOf("my_blockers") !== -1);
  check("migration messages guard", mig.indexOf("messages_insert_guard_trg") !== -1 && mig.indexOf("messages_update_guard_trg") !== -1);
  check("migration delete sender only", mig.indexOf("messages_delete_sender") !== -1);
  check("migration group reactions", mig.indexOf("message_reactions_select_party") !== -1 && mig.indexOf("add table public.message_reactions") !== -1);
  check("migration super-admin oversight", mig.indexOf("is_super_admin(auth.uid())") !== -1);
  check("client newest-first thread", appSrc.indexOf('order("created_at", { ascending: false }).limit(300)') !== -1);
  check("client resetChatState", appSrc.indexOf("function resetChatState()") !== -1);
  check("client captured send target", appSrc.indexOf("insertChatMessage(target") !== -1);
  check("chatInput maxlength", html.indexOf('id="chatInput"') !== -1 && /id="chatInput"[^>]*maxlength="4000"/.test(html));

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

  // open the 350-message thread
  window.location.hash = "#messages/" + PEER.id;
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(900);
  const threadText = () => doc.getElementById("chatMessages").textContent;
  check("newest message (350) visible", threadText().indexOf("message number 350") !== -1);
  check("oldest message (1) not in first page", threadText().indexOf("message number 1\n") === -1 && !doc.querySelector('[data-msg-id="m1"]'));
  const olderBtn = doc.querySelector(".chat-load-older");
  check("load earlier button present", !!olderBtn);
  if (olderBtn) olderBtn.click();
  await sleep(900);
  check("earlier messages loaded (m1 present)", !!doc.querySelector('[data-msg-id="m1"]'));
  check("newest still present after load earlier", threadText().indexOf("message number 350") !== -1);

  // per-chat draft: type for PEER, switch to PEER2, draft must not follow
  const input = doc.getElementById("chatInput");
  input.value = "draft for peer one";
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  const rows = [...doc.querySelectorAll("#convList .conv-row")];
  const row2 = rows.find((r) => r.textContent.indexOf("Second Peer") !== -1);
  check("conv list has second peer", !!row2);
  if (row2) row2.click();
  await sleep(800);
  check("draft does not leak to second chat", input.value === "", "value=" + input.value);
  const rowsB = [...doc.querySelectorAll("#convList .conv-row")];
  const row1 = rowsB.find((r) => r.textContent.indexOf("Test Peer") !== -1);
  if (row1) row1.click();
  await sleep(800);
  check("draft restored back in first chat", input.value === "draft for peer one", "value=" + input.value);

  // double submit sends once
  const before = inserted.length;
  const form = doc.getElementById("chatForm");
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  input.value = "draft for peer one";
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  check("double submit inserts once", inserted.length === before + 1, "got " + (inserted.length - before));
  check("sent to peer one", inserted[inserted.length - 1] && inserted[inserted.length - 1].receiver_id === PEER.id);

  console.log("--- unique errors (" + errors.length + ") ---");
  [...new Set(errors.map((e) => String(e).split("\n")[0].slice(0, 220)))].forEach((e) => console.log(" * " + e));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
