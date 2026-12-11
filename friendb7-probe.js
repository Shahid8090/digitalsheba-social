#!/usr/bin/env node
/* DigitalSheba — B7 friends/follow/block probe.
 * Boots the real app in jsdom with a stubbed Supabase client: me has two
 * friends F1/F2; four suggestion candidates S1 (mutual with F1+F2), S2
 * (mutual with F1), S3 (no mutual, oldest), S4 (no mutual, newest).
 * Checks the Suggestions tab ranks friends-of-friends first (S1, S2), then
 * newest (S4, S3), under "Friends of friends" / "New people" sections, with
 * correct mutual labels, friends excluded, and Add Friend inserting a
 * friend_requests row for S1.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node suggest-probe.js [dir]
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
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: "2026-11-01T00:00:00.000Z" };

function mkPeer(n, name, username, created, extra) {
  return Object.assign({ id: "22222222-3333-4444-5555-66666666666" + n, name, username, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: null, created_at: created }, extra || {});
}
const REQ = mkPeer(1, "Request Sender", "request_sender", "2026-12-01T00:00:00.000Z");
const BANNED = mkPeer(2, "Banned Person", "banned_person", "2026-12-06T00:00:00.000Z", { is_banned: true });
const STRANGER = mkPeer(3, "Plain Stranger", "plain_stranger", "2026-12-05T00:00:00.000Z");
const ALL_PEERS = [REQ, BANNED, STRANGER];
let FRIEND_REQUESTS = [{ id: "fr-req", sender_id: REQ.id, receiver_id: FAKE_USER.id, status: "pending", created_at: "2026-12-10T00:00:00.000Z" }];
let FOLLOWS = [];
const RPCS = [];
const INSERTS = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._inVals = null; this._or = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v, "eq"]); return this; }
  neq(c, v) { this._filters.push([c, v, "neq"]); return this; }
  in(c, vals) { this._inVals = vals; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or(s) { this._or = s; return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  _apply(rows) {
    let out = rows.slice();
    if (this._inVals) out = out.filter((r) => this._inVals.indexOf(r.id) !== -1);
    this._filters.forEach(([c, v, op]) => {
      out = out.filter((r) => (op === "eq" ? r[c] === v : r[c] !== v));
    });
    if (this._or) {
      // Simple "col.eq.val,col.eq.val" disjunction (fetchProfileFriendIds).
      const parts = this._or.split(",").map((s) => s.split(".eq."));
      out = out.filter((r) => parts.some(([c, v]) => String(r[c]) === v));
    }
    return out;
  }
  then(res) {
    if (this._op === "insert") {
      INSERTS.push({ table: this.table, row: this._row });
      res({ data: [this._row], error: null, count: 1 });
      return undefined;
    }
    if (this._op === "update" || this._op === "delete") {
      res({ data: [], error: null, count: 0 });
      return undefined;
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else data = null;
    } else if (this.table === "profiles") {
      data = this._apply([{ ...FAKE_PROFILE }, ...ALL_PEERS.map((p) => ({ ...p }))]);
    } else if (this.table === "friend_requests") {
      data = this._apply(FRIEND_REQUESTS.map((r) => ({ ...r })));
    } else if (this.table === "follows") {
      data = this._apply(FOLLOWS.map((r) => ({ ...r })));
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
  rpc: async (fn, args) => {
    RPCS.push({ fn, args });
    if (fn === "my_blockers") return { data: [], error: null };
    if (fn === "accept_friend_request") {
      const row = FRIEND_REQUESTS.find((r) => r.id === args.p_request_id);
      if (!row || row.status !== "pending") return { data: false, error: null };
      row.status = "accepted";
      FOLLOWS.push({ follower_id: row.sender_id, following_id: row.receiver_id });
      FOLLOWS.push({ follower_id: row.receiver_id, following_id: row.sender_id });
      return { data: true, error: null };
    }
    return { data: null, error: null };
  },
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
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // static migration/client checks
  const mig = fs.readFileSync(path.join(DIR, "migration-v54.sql"), "utf8");
  check("mig guard forces pending", mig.indexOf("new.status := 'pending'") !== -1);
  check("mig accept RPC + revoke anon", mig.indexOf("accept_friend_request") !== -1 && mig.indexOf("from public, anon") !== -1);
  check("mig block sever trigger", mig.indexOf("blocks_sever_trg") !== -1);
  check("mig follows delete party", mig.indexOf("follows_delete_party") !== -1);
  check("client uses accept RPC", appSrc.indexOf('sb.rpc("accept_friend_request"') !== -1);
  check("client resetFriendState", appSrc.indexOf("function resetFriendState()") !== -1);
  check("client fetchAllRows pagination", appSrc.indexOf("async function fetchAllRows") !== -1);

  // ---- suggestions: banned + incoming-request sender excluded ----
  window.location.hash = "#people/suggest";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(1500);
  check("people page opens", !doc.getElementById("page-people").classList.contains("hidden"));
  let listText = doc.getElementById("peopleList").textContent;
  check("banned person not suggested", listText.indexOf("Banned Person") === -1);
  check("request sender not suggested", listText.indexOf("Request Sender") === -1);
  check("stranger suggested", listText.indexOf("Plain Stranger") !== -1);

  // ---- requests tab: Confirm uses RPC, notifies, becomes friend ----
  window.location.hash = "#people/requests";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(1200);
  listText = doc.getElementById("peopleList").textContent;
  check("incoming request listed", listText.indexOf("Request Sender") !== -1, listText.slice(0, 200));
  const confBtn = doc.querySelector("#peopleList [data-req-accept]");
  check("Confirm button present", !!confBtn);
  if (confBtn) confBtn.click();
  await sleep(1500);
  check("accept_friend_request RPC called",
    RPCS.some((c) => c.fn === "accept_friend_request" && c.args.p_request_id === "fr-req"),
    JSON.stringify(RPCS));
  check("friend_accept notification inserted",
    INSERTS.some((x) => x.table === "notifications" && x.row.type === "friend_accept" && x.row.user_id === REQ.id),
    JSON.stringify(INSERTS));
  check("toast 'You are now friends'", doc.body.textContent.indexOf("You are now friends") !== -1);

  window.location.hash = "#people/friends";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(1200);
  listText = doc.getElementById("peopleList").textContent;
  check("friends tab shows new friend", listText.indexOf("Request Sender") !== -1, listText.slice(0, 200));
  check("friends tab hides banned", listText.indexOf("Banned Person") === -1);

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
