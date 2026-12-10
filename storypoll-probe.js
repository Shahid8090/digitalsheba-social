#!/usr/bin/env node
/* DigitalSheba — Story poll stickers probe (batch-3 item 20, v8.27).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - composer: "Add a poll" toggle shows question + 2 option inputs;
 *    Add option grows to 3 (max 4), remove shrinks back; empty question
 *    or <2 options blocks the post (no story insert); a valid poll posts
 *    the story + a story_polls row (question + options, story_id = the
 *    new story); toggle off posts a plain story (no poll row); a poll
 *    insert failure deletes the just-created story (no half story)
 *  - viewer (others): a story with a poll I haven't voted on shows the
 *    question + vote buttons and NO results; voting inserts one
 *    story_poll_votes row and flips to percentage results with my vote
 *    marked; a story I already voted on shows results straight away
 *  - viewer (mine): my own polled story shows percentage results +
 *    total votes, no vote buttons; a story with no poll shows no card
 *  - highlight viewer: a polled story inside a highlight shows the poll
 *    too (voting UI when unvoted, results after voting)
 * The stub simulates the migration-v43 RLS: story_poll_votes rows are
 * only returned to a voter of that poll or the story owner (a non-voter
 * gets [] — so no results leak before voting); a second vote for the
 * same poll returns the unique-constraint error.
 * Also checks the static files (migration v43, markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node storypoll-probe.js [dir]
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
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const migration = fs.existsSync(path.join(DIR, "migration-v43.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v43.sql"), "utf8") : "";

const errors = [];
const jsErrors = []; // শুধু jsdom/window এরর — স্ট্যাটিক চেকের ব্যর্থতা এখানে নয়
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => { const m = "jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e)); errors.push(m); jsErrors.push(m); });
virtualConsole.on("error", (...a) => { const m = "console.error: " + a.map(String).join(" "); errors.push(m); jsErrors.push(m); });

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
let ALL_PROFILES = [ME, SAKIB, RAHIM];
const FAKE_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
const NOW = Date.now();
const H = 3600 * 1000;
function story(id, user, audience, hoursAgo) {
  return { id: id, user_id: user.id, image_url: "https://example.com/" + id + ".jpg", audience: audience, created_at: new Date(NOW - hoursAgo * H).toISOString(), profiles: { id: user.id, name: user.name, username: user.username, avatar_url: user.avatar_url, verified: false, is_private: user.is_private } };
}
let FAKE_STORIES = [
  story("st-mine", ME, "friends", 1),
  story("st-mine-poll", ME, "friends", 0.5),
  story("st-sakib-nopoll", SAKIB, "public", 3),
  story("st-sakib-poll", SAKIB, "public", 2),
  story("st-sakib-poll2", SAKIB, "public", 0.5),
  story("st-rahim-poll", RAHIM, "public", 1),
];
let FAKE_POLLS = [
  { id: "p-mine", story_id: "st-mine-poll", question: "Best biryani?", options: ["Dhaka", "Chittagong"] },
  { id: "p-sakib", story_id: "st-sakib-poll", question: "Tea or coffee?", options: ["Tea", "Coffee", "Both"] },
  { id: "p-sakib2", story_id: "st-sakib-poll2", question: "Best season?", options: ["Summer", "Winter"] },
  { id: "p-rahim", story_id: "st-rahim-poll", question: "Friday plan?", options: ["Adda", "Movie"] },
];
let FAKE_POLL_VOTES = [
  { id: "pv-1", poll_id: "p-mine", voter_id: SAKIB.id, option_index: 0 },
  { id: "pv-2", poll_id: "p-mine", voter_id: RAHIM.id, option_index: 1 },
  { id: "pv-3", poll_id: "p-sakib", voter_id: RAHIM.id, option_index: 0 },
  { id: "pv-4", poll_id: "p-rahim", voter_id: ME.id, option_index: 1 },
  { id: "pv-5", poll_id: "p-rahim", voter_id: SAKIB.id, option_index: 0 },
];
let FAKE_HIGHLIGHTS = [
  { id: "hl-sakib", user_id: SAKIB.id, title: "Food", cover_url: "https://example.com/st-sakib-poll.jpg", created_at: new Date(NOW - 3 * H).toISOString() },
];
function hlItem(id, hlId, storyObj, hoursAgo) {
  return { id: id, highlight_id: hlId, story_id: storyObj.id, image_url: storyObj.image_url, audience: storyObj.audience, story_created_at: storyObj.created_at, created_at: new Date(NOW - hoursAgo * H).toISOString() };
}
let FAKE_HL_ITEMS = [
  hlItem("hi-3", "hl-sakib", FAKE_STORIES[3], 3),
  hlItem("hi-4", "hl-sakib", FAKE_STORIES[4], 2),
];
const FAKE_VIEWS = {};
const FAKE_STORY_VIEWERS = { "st-mine": [SAKIB.id, RAHIM.id] };
const FAKE_STORY_REACTIONS = [];
let ST_SEQ = 100, SP_SEQ = 100, PV_SEQ = 100;
const INSERTS = [];
const UPDATES = [];
const DELETES = [];
const CHANNELS = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._order = null; this._deleted = false; this._insertedRow = null; this._forceError = null; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte(col, val) { this._gt = { col, val, op: "gte" }; return this; }
  lte() { return this; }
  gt(col, val) { this._gt = { col, val, op: "gt" }; return this; }
  lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    const r = Object.assign({}, row || {});
    if (this.table === "stories") {
      r.id = r.id || ("st-new-" + (ST_SEQ++));
      r.created_at = r.created_at || new Date().toISOString();
      r.profiles = { id: ME.id, name: ME.name, username: ME.username, avatar_url: ME.avatar_url, verified: false, is_private: false };
      FAKE_STORIES.push(r);
      this._insertedRow = r;
    } else if (this.table === "story_polls") {
      if (r.question === "FAIL-ME") { this._forceError = { message: "poll insert failed (stub)" }; }
      else {
        r.id = r.id || ("sp-new-" + (SP_SEQ++));
        r.created_at = r.created_at || new Date().toISOString();
        FAKE_POLLS.push(r);
        this._insertedRow = r;
      }
    } else if (this.table === "story_poll_votes") {
      if (FAKE_POLL_VOTES.some((v) => v.poll_id === r.poll_id && v.voter_id === r.voter_id)) {
        this._forceError = { message: 'duplicate key value violates unique constraint "story_poll_votes_unique"' };
      } else {
        r.id = r.id || ("pv-new-" + (PV_SEQ++));
        r.created_at = r.created_at || new Date().toISOString();
        FAKE_POLL_VOTES.push(r);
        this._insertedRow = r;
      }
    }
    INSERTS.push({ table: this.table, row: r });
    return this;
  }
  update(row) {
    UPDATES.push({ table: this.table, row: Object.assign({}, row || {}), eqs: Object.assign({}, this._eqs) });
    return this;
  }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) { INSERTS.push({ table: this.table, row: row || null, upsert: true, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    if (this._forceError) { res({ data: null, error: this._forceError }); return undefined; }
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
      if (this.table === "stories") {
        for (let i = FAKE_STORIES.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_STORIES[i].id === this._eqs.id) FAKE_STORIES.splice(i, 1);
        }
      }
    }
    if (this._single && this._insertedRow) { res({ data: this._insertedRow, error: null }); return undefined; }
    let data = [];
    const applyEqs = (rows) => rows.filter((r) => Object.keys(this._eqs).every((k) => r[k] === this._eqs[k]));
    const applyOrder = (rows) => {
      if (!this._order) return rows;
      const c = this._order.col;
      return rows.slice().sort((a, b) => this._order.asc ? (a[c] < b[c] ? -1 : 1) : (a[c] > b[c] ? -1 : 1));
    };
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...ME };
      } else if (this.table === "story_polls") {
        data = FAKE_POLLS.find((p) => p.story_id === this._eqs.story_id) || null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "stories") {
      data = FAKE_STORIES.map((s) => ({ ...s }));
      data = applyEqs(data);
      if (this._gt) data = data.filter((s) => this._gt.op === "gt" ? s.created_at > this._gt.val : s.created_at >= this._gt.val);
      data = applyOrder(data);
    } else if (this.table === "story_polls") {
      data = applyEqs(FAKE_POLLS.map((p) => ({ ...p })));
    } else if (this.table === "story_poll_votes") {
      // migration-v43 RLS অনুকরণ: ভোটদাতা বা স্টোরির মালিক সব ভোট দেখে,
      // ভোট না দেওয়া দর্শক কিছুই দেখে না।
      const poll = FAKE_POLLS.find((p) => p.id === this._eqs.poll_id);
      const st = poll && FAKE_STORIES.find((s) => s.id === poll.story_id);
      const isOwner = !!(st && st.user_id === ME.id);
      const voted = FAKE_POLL_VOTES.some((v) => v.poll_id === this._eqs.poll_id && v.voter_id === ME.id);
      data = (isOwner || voted)
        ? FAKE_POLL_VOTES.filter((v) => v.poll_id === this._eqs.poll_id).map((v) => ({ ...v }))
        : [];
    } else if (this.table === "highlights") {
      data = applyOrder(applyEqs(FAKE_HIGHLIGHTS.map((h) => ({ ...h }))));
    } else if (this.table === "highlight_items") {
      data = FAKE_HL_ITEMS.map((x) => ({ ...x }));
      data = applyEqs(data);
      if (this._in) data = data.filter((x) => this._in.vals.indexOf(x[this._in.col]) !== -1);
      data = applyOrder(data);
    } else if (this.table === "story_views") {
      if (this._eqs.story_id) data = (FAKE_STORY_VIEWERS[this._eqs.story_id] || []).map((id) => ({ viewer_id: id }));
      else if (this._eqs.viewer_id) {
        const ids = this._in ? this._in.vals : [];
        data = ids.filter((id) => (FAKE_VIEWS[id] || []).indexOf(this._eqs.viewer_id) !== -1).map((id) => ({ story_id: id }));
      }
    } else if (this.table === "story_reactions") {
      data = FAKE_STORY_REACTIONS.filter((x) => !this._eqs.story_id || x.story_id === this._eqs.story_id).map((x) => ({ ...x }));
    } else if (this.table === "friend_requests") {
      data = [{ id: "fr-1", sender_id: ME.id, receiver_id: SAKIB.id, status: "accepted", created_at: new Date(NOW - 30 * 24 * H).toISOString() }];
    } else if (this.table === "follows") {
      data = applyEqs([{ follower_id: ME.id, following_id: SAKIB.id }]);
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
function makeStubClient() {
  return {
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
      if (fn === "story_poll_results") {
        // migration-v51 RPC অনুকরণ: counts শুধু ভোটদাতা/মালিক পায়
        const poll = FAKE_POLLS.find((p) => p.id === (args && args.p_poll_id));
        if (!poll) return { data: null, error: null };
        const st = FAKE_STORIES.find((s) => s.id === poll.story_id);
        const mine = FAKE_POLL_VOTES.find((v) => v.poll_id === poll.id && v.voter_id === ME.id);
        const isOwner = !!(st && st.user_id === ME.id);
        if (!mine && !isOwner) return { data: { counts: null, total: null, my_option: null }, error: null };
        const counts = poll.options.map((_, i) =>
          FAKE_POLL_VOTES.filter((v) => v.poll_id === poll.id && v.option_index === i).length);
        return { data: { counts, total: counts.reduce((a, b) => a + b, 0), my_option: mine ? mine.option_index : null }, error: null };
      }
      return { data: null, error: null };
    },
    channel: (name) => channelStub(name),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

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
  window.addEventListener("error", (e) => { const m = "window.onerror: " + (e.message || e.error); errors.push(m); jsErrors.push(m); });
  window.supabase = { createClient: () => makeStubClient() };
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

function navTo(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event("hashchange"));
}
async function gotoProfile(window, id) {
  navTo(window, "#feed");
  await sleep(300);
  navTo(window, "#profile/" + id);
  await sleep(1400);
}
function storyCardByName(doc, name) {
  return [...doc.querySelectorAll("#storiesRow .story-card")].find((c) => c.textContent.indexOf(name) !== -1);
}
function hlBubbles(doc) { return [...doc.querySelectorAll("#profHighlights .hl-bubble")]; }
function hlBubbleByName(doc, name) { return hlBubbles(doc).find((b) => b.textContent.indexOf(name) !== -1); }
function pollCard(doc) { return doc.querySelector("#storyFoot .story-poll"); }
function pollVoteBtns(doc) { return [...doc.querySelectorAll("#storyFoot .story-poll-opt")]; }
function pollResults(doc) { return [...doc.querySelectorAll("#storyFoot .story-poll-result")]; }
function pollQuestion(doc) { const q = doc.querySelector("#storyFoot .story-poll-q"); return q ? q.textContent : ""; }
function pickStoryFile(doc, w) {
  const fileInput = doc.getElementById("storyFile");
  const file = new w.File(["fake-image-bytes"], "story.jpg", { type: "image/jpeg" });
  Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
  fileInput.dispatchEvent(new w.Event("change", { bubbles: true }));
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const vMatch = html.match(/styles\.css\?v=(\d+)/);
  const vNum = vMatch && vMatch[1];
  check("cache-buster in index.html", !!vNum && html.indexOf("app.js?v=" + vNum) !== -1);
  check("sw.js CACHE_VERSION + SHELL match", !!vNum && swSrc.indexOf('CACHE_VERSION = "v' + vNum + '"') !== -1 && swSrc.indexOf("styles.css?v=" + vNum) !== -1 && swSrc.indexOf("app.js?v=" + vNum) !== -1);
  check("composer poll markup", html.indexOf('id="storyPollToggle"') !== -1 && html.indexOf('id="storyPollFields"') !== -1 && html.indexOf('id="storyPollQuestion"') !== -1 && html.indexOf('id="storyPollOptions"') !== -1 && html.indexOf('id="storyPollAddOption"') !== -1);
  check("app.js has poll code",
    appSrc.indexOf("renderStoryPoll") !== -1 && appSrc.indexOf("loadStoryPoll") !== -1 &&
    appSrc.indexOf("paintStoryPollResults") !== -1 && appSrc.indexOf("paintStoryPollVote") !== -1 &&
    appSrc.indexOf("story_polls") !== -1 && appSrc.indexOf("story_poll_votes") !== -1 &&
    appSrc.indexOf("collectStoryPoll") !== -1 && appSrc.indexOf("storyPollOptionValues") !== -1);
  check("i18n poll keys (en+bn)",
    appSrc.indexOf('add_poll: "Add a poll"') !== -1 && appSrc.indexOf('add_poll: "পোল যোগ করুন"') !== -1 &&
    appSrc.indexOf('poll_question_ph: "Ask something…') !== -1 && appSrc.indexOf('poll_question_ph: "কিছু জিজ্ঞেস করুন…') !== -1 &&
    appSrc.indexOf('poll_need_options: "Add at least 2 options"') !== -1 && appSrc.indexOf('poll_need_options: "কমপক্ষে ২টি অপশন দিন"') !== -1 &&
    appSrc.indexOf('poll_votes: "{n} votes"') !== -1 && appSrc.indexOf('poll_votes: "{n} ভোট"') !== -1 &&
    appSrc.indexOf('poll_your_vote: "Your vote"') !== -1 && appSrc.indexOf('poll_your_vote: "আপনার ভোট"') !== -1);
  check("CSS: story poll card + composer",
    css.indexOf(".story-poll") !== -1 && css.indexOf(".story-poll-opt") !== -1 &&
    css.indexOf(".story-poll-result") !== -1 && css.indexOf(".story-poll-fill") !== -1 &&
    css.indexOf(".story-poll-fields") !== -1 && css.indexOf(".story-poll-opt-row") !== -1 &&
    css.indexOf(".story-poll-total") !== -1 && css.indexOf(".story-poll-toggle") !== -1);
  check("migration-v43.sql: tables + RLS + helper + uniques",
    migration.indexOf("create table if not exists public.story_polls") !== -1 &&
    migration.indexOf("create table if not exists public.story_poll_votes") !== -1 &&
    migration.indexOf("story_polls_one_per_story") !== -1 &&
    migration.indexOf("story_poll_votes_unique") !== -1 &&
    migration.indexOf("story_polls_select_viewable") !== -1 &&
    migration.indexOf("story_polls_insert_owner") !== -1 &&
    migration.indexOf("story_polls_delete_owner_or_admin") !== -1 &&
    migration.indexOf("story_poll_votes_select_voter_or_owner") !== -1 &&
    migration.indexOf("story_poll_votes_insert_own") !== -1 &&
    migration.indexOf("story_poll_votes_delete_admin") !== -1 &&
    migration.indexOf("has_voted_on_poll") !== -1 &&
    migration.indexOf("security definer") !== -1 &&
    migration.indexOf("jsonb_array_length(options) between 2 and 4") !== -1 &&
    migration.indexOf("highlight_items hi") !== -1 &&
    migration.indexOf("policyname") !== -1);

  // ---------- boot A: stories row + composer + viewer ----------
  const w = await boot();
  const doc = w.document;
  check("boot A: no window errors", jsErrors.length === 0, jsErrors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  const cards = [...doc.querySelectorAll("#storiesRow .story-card")];
  check("stories row: 3 cards (mine + Sakib + Rahim)", cards.length === 3, "cards=" + cards.length);

  // ---------- composer: poll toggle + options ----------
  pickStoryFile(doc, w);
  await sleep(400);
  const modal = doc.getElementById("storyComposerModal");
  check("composer modal opens on file pick", !modal.classList.contains("hidden"));
  const tog = doc.getElementById("storyPollToggle");
  check("poll toggle starts off, fields hidden", !tog.checked && doc.getElementById("storyPollFields").classList.contains("hidden"));
  tog.checked = true;
  tog.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(200);
  check("poll fields show on toggle", !doc.getElementById("storyPollFields").classList.contains("hidden"));
  let optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  check("poll starts with 2 option inputs", optInputs.length === 2, "inputs=" + optInputs.length);
  doc.getElementById("storyPollAddOption").click();
  await sleep(200);
  optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  check("Add option grows to 3 inputs", optInputs.length === 3, "inputs=" + optInputs.length);
  const rmBtn = doc.querySelector("#storyPollOptions .story-poll-opt-remove");
  check("remove button appears at 3 options", !!rmBtn);
  if (rmBtn) rmBtn.click();
  await sleep(200);
  optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  check("remove shrinks back to 2 inputs", optInputs.length === 2, "inputs=" + optInputs.length);

  // ---------- composer validation: no question / <2 options ----------
  const storiesBefore = INSERTS.filter((x) => x.table === "stories").length;
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(500);
  check("empty question blocks the post (no story insert)",
    INSERTS.filter((x) => x.table === "stories").length === storiesBefore);
  check("modal stays open after blocked post", !modal.classList.contains("hidden"));
  doc.getElementById("storyPollQuestion").value = "Best?";
  optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  optInputs[0].value = "Yes";
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(500);
  check("only 1 option blocks the post (no story insert)",
    INSERTS.filter((x) => x.table === "stories").length === storiesBefore);

  // ---------- composer: valid poll posts story + poll ----------
  optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  optInputs[1].value = "No";
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(700);
  const storyIns = INSERTS.filter((x) => x.table === "stories");
  check("valid poll posts a story", storyIns.length === storiesBefore + 1, "inserts=" + storyIns.length);
  const pollIns = INSERTS.filter((x) => x.table === "story_polls");
  check("valid poll inserts one story_polls row", pollIns.length === 1, "poll inserts=" + pollIns.length);
  if (storyIns.length === storiesBefore + 1 && pollIns.length === 1) {
    check("poll row question + options", pollIns[0].row.question === "Best?" && JSON.stringify(pollIns[0].row.options) === JSON.stringify(["Yes", "No"]), JSON.stringify(pollIns[0].row));
    check("poll row story_id = the new story", pollIns[0].row.story_id === storyIns[storyIns.length - 1].row.id, "story_id=" + pollIns[0].row.story_id + " story=" + storyIns[storyIns.length - 1].row.id);
  }
  check("composer modal closes after post", modal.classList.contains("hidden"));

  // ---------- composer: toggle off posts a plain story ----------
  pickStoryFile(doc, w);
  await sleep(400);
  check("reopened composer resets poll toggle off", !doc.getElementById("storyPollToggle").checked);
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(700);
  check("plain story posts with no new poll row",
    INSERTS.filter((x) => x.table === "stories").length === storiesBefore + 2 &&
    INSERTS.filter((x) => x.table === "story_polls").length === 1);

  // ---------- composer: poll insert failure deletes the story ----------
  pickStoryFile(doc, w);
  await sleep(400);
  const tog2 = doc.getElementById("storyPollToggle");
  tog2.checked = true;
  tog2.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(200);
  doc.getElementById("storyPollQuestion").value = "FAIL-ME";
  optInputs = [...doc.querySelectorAll("#storyPollOptions .story-poll-opt-input")];
  optInputs[0].value = "A";
  optInputs[1].value = "B";
  const storiesBeforeFail = INSERTS.filter((x) => x.table === "stories").length;
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(700);
  const failStory = INSERTS.filter((x) => x.table === "stories")[storiesBeforeFail];
  check("failed poll still inserts the story first", !!failStory);
  check("failed poll deletes the just-created story (no half story)",
    DELETES.some((d) => d.table === "stories" && failStory && d.eqs.id === failStory.row.id),
    JSON.stringify(DELETES.filter((d) => d.table === "stories")));
  check("modal stays open after failed poll post", !modal.classList.contains("hidden"));
  doc.getElementById("storyComposerClose").click();
  await sleep(200);

  // ---------- viewer: Sakib's stories — no poll, then vote ----------
  const sakibCard = storyCardByName(doc, "Sakib Hasan");
  sakibCard.click();
  await sleep(900);
  const viewer = doc.getElementById("storyViewer");
  check("story viewer opens on Sakib's card", !viewer.classList.contains("hidden"));
  check("no-poll story shows no poll card", !pollCard(doc));
  doc.getElementById("storyNext").click();
  await sleep(900);
  check("polled story shows question 'Tea or coffee?'", pollQuestion(doc) === "Tea or coffee?", JSON.stringify(pollQuestion(doc)));
  check("unvoted viewer sees 3 vote buttons, no results",
    pollVoteBtns(doc).length === 3 && pollResults(doc).length === 0,
    "btns=" + pollVoteBtns(doc).length + " results=" + pollResults(doc).length);
  const votesBefore = INSERTS.filter((x) => x.table === "story_poll_votes").length;
  pollVoteBtns(doc)[1].click(); // Coffee
  await sleep(700);
  const voteIns = INSERTS.filter((x) => x.table === "story_poll_votes");
  check("voting inserts one story_poll_votes row", voteIns.length === votesBefore + 1, "votes=" + voteIns.length);
  if (voteIns.length === votesBefore + 1) {
    check("vote row: poll p-sakib, option 1 (Coffee)",
      voteIns[voteIns.length - 1].row.poll_id === "p-sakib" && voteIns[voteIns.length - 1].row.option_index === 1 && voteIns[voteIns.length - 1].row.voter_id === ME.id,
      JSON.stringify(voteIns[voteIns.length - 1].row));
  }
  check("after voting: results shown (3 rows), no vote buttons",
    pollResults(doc).length === 3 && pollVoteBtns(doc).length === 0,
    "results=" + pollResults(doc).length + " btns=" + pollVoteBtns(doc).length);
  const resText = pollResults(doc).map((r) => r.textContent).join("|");
  check("results: Tea 50% / Coffee 50% / Both 0%, total 2 votes",
    resText.indexOf("50%") !== -1 && pollCard(doc).textContent.indexOf("2 votes") !== -1,
    resText + " || " + pollCard(doc).textContent);
  check("results: my vote marked on Coffee",
    pollResults(doc)[1].textContent.indexOf("Your vote") !== -1,
    JSON.stringify(pollResults(doc)[1].textContent));

  // ---------- viewer: Sakib's second poll (unvoted) — peek, don't vote ----------
  doc.getElementById("storyNext").click();
  await sleep(900);
  check("second poll shows voting UI (not voted yet)",
    pollQuestion(doc) === "Best season?" && pollVoteBtns(doc).length === 2 && pollResults(doc).length === 0,
    "q=" + JSON.stringify(pollQuestion(doc)) + " btns=" + pollVoteBtns(doc).length);

  // ---------- viewer: Rahim's poll — I already voted ----------
  doc.getElementById("storyNext").click();
  await sleep(900);
  check("Rahim poll shows results straight away (already voted)",
    pollQuestion(doc) === "Friday plan?" && pollResults(doc).length === 2 && pollVoteBtns(doc).length === 0,
    "q=" + JSON.stringify(pollQuestion(doc)) + " results=" + pollResults(doc).length);
  check("Rahim results: my vote marked on Movie",
    pollResults(doc)[1].textContent.indexOf("Your vote") !== -1 && pollCard(doc).textContent.indexOf("2 votes") !== -1,
    JSON.stringify(pollResults(doc).map((r) => r.textContent)));
  doc.getElementById("storyCloseBtn").click();
  await sleep(500);

  // ---------- viewer: my own polled story — owner sees results ----------
  const myCard = doc.querySelector("#storiesRow .story-card-create");
  myCard.click();
  await sleep(900);
  check("my plain story shows no poll card", !pollCard(doc));
  doc.getElementById("storyNext").click();
  await sleep(900);
  check("my polled story shows results (owner), no vote buttons",
    pollQuestion(doc) === "Best biryani?" && pollResults(doc).length === 2 && pollVoteBtns(doc).length === 0,
    "q=" + JSON.stringify(pollQuestion(doc)) + " results=" + pollResults(doc).length);
  check("owner results: Dhaka 50% / Chittagong 50%, total 2 votes",
    pollCard(doc).textContent.indexOf("50%") !== -1 && pollCard(doc).textContent.indexOf("2 votes") !== -1,
    pollCard(doc).textContent);
  doc.getElementById("storyCloseBtn").click();
  await sleep(500);

  // ---------- highlight viewer: poll renders, vote works ----------
  await gotoProfile(w, SAKIB.id);
  check("Sakib profile: Food bubble shown", !!hlBubbleByName(doc, "Food"));
  hlBubbleByName(doc, "Food").click();
  await sleep(900);
  check("highlight viewer opens at polled story (results — I voted)",
    !viewer.classList.contains("hidden") && pollQuestion(doc) === "Tea or coffee?" && pollResults(doc).length === 3,
    "q=" + JSON.stringify(pollQuestion(doc)) + " results=" + pollResults(doc).length);
  doc.getElementById("storyNext").click();
  await sleep(900);
  check("highlight viewer second item: voting UI for unvoted poll",
    pollQuestion(doc) === "Best season?" && pollVoteBtns(doc).length === 2 && pollResults(doc).length === 0,
    "q=" + JSON.stringify(pollQuestion(doc)));
  pollVoteBtns(doc)[1].click(); // Winter
  await sleep(700);
  check("highlight vote inserts + shows results (Winter 100%, 1 vote)",
    pollResults(doc).length === 2 && pollCard(doc).textContent.indexOf("100%") !== -1 &&
    pollCard(doc).textContent.indexOf("1 votes") !== -1 &&
    pollResults(doc)[1].textContent.indexOf("Your vote") !== -1,
    pollCard(doc) ? pollCard(doc).textContent : "no card");
  check("highlight vote recorded for p-sakib2",
    INSERTS.some((x) => x.table === "story_poll_votes" && x.row.poll_id === "p-sakib2" && x.row.option_index === 1));
  doc.getElementById("storyCloseBtn").click();
  await sleep(500);

  // ---------- report ----------
  console.log("=== STORY POLL PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
