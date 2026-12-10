#!/usr/bin/env node
/* DigitalSheba — polls functional probe.
 * Boots the real app in jsdom with a stubbed Supabase client that returns one
 * fake poll post in the feed, then: renders the poll block, votes (insert),
 * changes the vote (update), and creates a poll via the composer (post insert
 * with is_poll + poll_options insert).
 * Usage: NODE_PATH=/tmp/smoke-node/node_modules node poll-probe.js [dir]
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
const OPT1 = "cccccccc-0000-1111-2222-333333333333";
const OPT2 = "cccccccc-0000-1111-2222-444444444444";
const POLL_POST_ID = "dddddddd-0000-1111-2222-333333333333";
const NEW_POST_ID = "eeeeeeee-0000-1111-2222-333333333333";
const now = Date.now();
const FAKE_POLL_POST = {
  id: POLL_POST_ID, user_id: FAKE_PEER.id, content: "Which is better?",
  image_url: null, video_url: null, created_at: new Date(now - 60000).toISOString(),
  visibility: "public", shared_post_id: null, is_edited: false,
  tagged: [], location: null, feeling: null, bg_color: null, is_poll: true,
  poll_options: [
    { id: OPT1, option_text: "Tea", position: 0 },
    { id: OPT2, option_text: "Coffee", position: 1 },
  ],
  poll_votes: [],
  profiles: { id: FAKE_PEER.id, name: "Test Peer", username: "test_peer", avatar_url: null, verified: false },
  likes: [], comments: [],
};
const insertedRows = [];
const updatedRows = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; } in() { return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    if (this._op === "insert") insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
    if (this._op === "update") updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : this.table === "posts" ? { id: NEW_POST_ID } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }, { ...FAKE_PEER }];
    else if (this.table === "posts") data = [{ ...JSON.parse(JSON.stringify(FAKE_POLL_POST)) }];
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
  await sleep(1500);
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  // ---- poll renders in the feed ----
  const card = doc.querySelector('[data-post-id="' + POLL_POST_ID + '"]');
  check("poll post card renders", !!card);
  const block = card && card.querySelector(".poll-block");
  check("poll block renders", !!block);
  const opts = block ? [...block.querySelectorAll(".poll-opt")] : [];
  check("2 poll options render", opts.length === 2, "got " + opts.length);
  check("total starts at 0 votes", block && block.querySelector(".poll-total").textContent.indexOf("0 votes") !== -1, block && block.querySelector(".poll-total").textContent);
  check("no percentages before voting", block && !block.querySelector(".poll-pct"));

  // ---- vote for Tea (insert) ----
  if (opts[0]) opts[0].click();
  await sleep(400);
  const voteIns = insertedRows.find((r) => r.table === "poll_votes");
  check("vote insert sent", !!voteIns);
  if (voteIns) {
    check("vote insert has right post+option+user",
      voteIns.row.post_id === POLL_POST_ID && voteIns.row.option_id === OPT1 && voteIns.row.user_id === FAKE_USER.id,
      JSON.stringify(voteIns.row));
  }
  const block2 = doc.querySelector('[data-post-id="' + POLL_POST_ID + '"] .poll-block');
  check("after vote: 1 vote + You voted", block2 && block2.querySelector(".poll-total").textContent.indexOf("1 vote") !== -1 && block2.querySelector(".poll-total").textContent.indexOf("You voted") !== -1, block2 && block2.querySelector(".poll-total").textContent);
  const pcts = block2 ? [...block2.querySelectorAll(".poll-pct")].map((e) => e.textContent) : [];
  check("after vote: percentages 100/0", pcts[0] === "100%" && pcts[1] === "0%", pcts.join(","));

  // ---- change vote to Coffee (update, not a second insert) ----
  const opts2 = block2 ? [...block2.querySelectorAll(".poll-opt")] : [];
  const insBefore = insertedRows.filter((r) => r.table === "poll_votes").length;
  if (opts2[1]) opts2[1].click();
  await sleep(400);
  const insAfter = insertedRows.filter((r) => r.table === "poll_votes").length;
  check("change vote does not insert again", insAfter === insBefore, insBefore + "->" + insAfter);
  const voteUpd = updatedRows.find((r) => r.table === "poll_votes");
  check("change vote updates", !!voteUpd);
  if (voteUpd) {
    check("update sets Coffee + filters by post+user",
      voteUpd.row.option_id === OPT2 &&
      voteUpd.filters.some((f) => f[0] === "post_id" && f[1] === POLL_POST_ID) &&
      voteUpd.filters.some((f) => f[0] === "user_id" && f[1] === FAKE_USER.id),
      JSON.stringify(voteUpd));
  }
  const block3 = doc.querySelector('[data-post-id="' + POLL_POST_ID + '"] .poll-block');
  const pcts3 = block3 ? [...block3.querySelectorAll(".poll-pct")].map((e) => e.textContent) : [];
  check("after change: percentages 0/100", pcts3[0] === "0%" && pcts3[1] === "100%", pcts3.join(","));
  check("after change: still 1 vote total", block3 && block3.querySelector(".poll-total").textContent.indexOf("1 vote") !== -1);

  // ---- create a poll in the composer ----
  const pill = doc.getElementById("composerPill");
  check("composer pill exists", !!pill);
  if (pill) pill.click();
  await sleep(400);
  check("composer page opens", !doc.getElementById("page-composer").classList.contains("hidden"));
  const pollTile = doc.getElementById("ncPollTile");
  check("poll tile exists", !!pollTile);
  if (pollTile) pollTile.click();
  await sleep(200);
  const pollRow = doc.getElementById("ncPollRow");
  check("poll editor shows", pollRow && !pollRow.classList.contains("hidden"));
  const pollInputs = [...doc.querySelectorAll("#ncPollOpts .nc-poll-opt")];
  check("poll editor has 2 inputs", pollInputs.length === 2, "got " + pollInputs.length);
  const postBtn = doc.getElementById("composerPostBtn");
  check("Post disabled with empty poll", postBtn.disabled);
  if (pollInputs.length === 2) {
    pollInputs[0].value = "Tea";
    pollInputs[0].dispatchEvent(new window.Event("input", { bubbles: true }));
    pollInputs[1].value = "Coffee";
    pollInputs[1].dispatchEvent(new window.Event("input", { bubbles: true }));
  }
  await sleep(150);
  check("Post enabled with 2 options", !postBtn.disabled);
  // B2: poll needs a question — add one before posting
  const ncText = doc.getElementById("ncText");
  ncText.value = "Tea or coffee?";
  ncText.dispatchEvent(new window.Event("input", { bubbles: true }));
  const addOptBtn = doc.getElementById("ncPollAddOpt");
  if (addOptBtn) addOptBtn.click();
  await sleep(150);
  check("add option grows to 3 inputs", doc.querySelectorAll("#ncPollOpts .nc-poll-opt").length === 3);
  if (postBtn) postBtn.click();
  await sleep(600);
  const postIns = insertedRows.find((r) => r.table === "posts");
  check("poll post insert sent", !!postIns);
  if (postIns) check("post insert is_poll=true", postIns.row.is_poll === true, "is_poll=" + postIns.row.is_poll);
  const optIns = insertedRows.find((r) => r.table === "poll_options");
  check("poll_options insert sent", !!optIns);
  if (optIns) {
    const rows = Array.isArray(optIns.row) ? optIns.row : [optIns.row];
    check("2 filled options inserted with positions (empty 3rd skipped)",
      rows.length === 2 && rows[0].post_id === NEW_POST_ID && rows[0].position === 0 && rows[1].position === 1 &&
      rows[0].option_text === "Tea" && rows[1].option_text === "Coffee",
      JSON.stringify(rows));
  }
  check("back on feed after posting", !doc.getElementById("page-feed").classList.contains("hidden"));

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
