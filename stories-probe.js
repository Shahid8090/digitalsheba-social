#!/usr/bin/env node
/* DigitalSheba — Stories completion probe (batch-2 item 13, v8.4).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - audience filtering: friends-only stories from strangers and only_me
 *    stories never appear in the stories row; public + friends' stories do;
 *    stories older than 24h are filtered out by the client-side cutoff
 *  - composer modal: picking a story file opens a preview + audience picker
 *    (default friends); posting uploads + inserts with the chosen audience
 *    and remembers the choice in localStorage
 *  - viewer on someone else's story: 6 reaction buttons with counts, my
 *    reaction highlighted; tap toggles (upsert onConflict story_id,user_id,
 *    second tap deletes) and a first reaction notifies the owner
 *    ('story_reaction'); reply input sends a 1:1 message to the author with
 *    the reply text + the story image attached
 *  - viewer on my own story: "Seen by N" + reaction summary + Delete button
 *    (delete removes the story)
 * Also checks the static files (migration v22, markup, CSS, i18n, send-push).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node stories-probe.js [dir]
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
const sendPushSrc = fs.readFileSync(path.join(DIR, "supabase", "functions", "send-push", "index.ts"), "utf8");
const migration = fs.existsSync(path.join(DIR, "migration-v22.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v22.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM];
const NOW = Date.now();
const H = 3600 * 1000;
function story(id, user, audience, hoursAgo, img) {
  return { id: id, user_id: user.id, image_url: img || ("https://example.com/" + id + ".jpg"), audience: audience, created_at: new Date(NOW - hoursAgo * H).toISOString(), profiles: { id: user.id, name: user.name, username: user.username, avatar_url: user.avatar_url, verified: false } };
}
const FAKE_STORIES = [
  story("st-mine", FAKE_PROFILE, "friends", 1),
  story("st-sakib-friends", SAKIB, "friends", 3),
  story("st-sakib-public", SAKIB, "public", 2),
  story("st-sakib-only", SAKIB, "only_me", 1),
  story("st-rahim-public", RAHIM, "public", 1),
  story("st-rahim-friends", RAHIM, "friends", 0.5),
  story("st-old", SAKIB, "public", 25),
];
const FAKE_VIEWS = { "st-sakib-public": [FAKE_USER.id] }; // I already saw Sakib's public story
const FAKE_STORY_VIEWERS = { "st-mine": [SAKIB.id, RAHIM.id] }; // seen-by list for my story
const FAKE_STORY_REACTIONS = [
  { story_id: "st-sakib-friends", user_id: RAHIM.id, type: "love" },
  { story_id: "st-sakib-public", user_id: RAHIM.id, type: "love" },
  { story_id: "st-sakib-public", user_id: FAKE_USER.id, type: "like" },
  { story_id: "st-mine", user_id: SAKIB.id, type: "love" },
  { story_id: "st-mine", user_id: RAHIM.id, type: "like" },
];
const INSERTS = []; // every sb insert: { table, row }
const UPSERTS = []; // every sb upsert: { table, row, opts }
const DELETES = []; // every sb delete: { table, eqs }
const CHANNELS = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._order = null; this._deleted = false; }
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
  insert(row) { INSERTS.push({ table: this.table, row: row || null }); return this; }
  update() { return this; }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) {
    UPSERTS.push({ table: this.table, row: row || null, opts: opts || null });
    if (this.table === "story_reactions" && row) {
      for (let i = FAKE_STORY_REACTIONS.length - 1; i >= 0; i--) {
        if (FAKE_STORY_REACTIONS[i].story_id === row.story_id && FAKE_STORY_REACTIONS[i].user_id === row.user_id) FAKE_STORY_REACTIONS.splice(i, 1);
      }
      FAKE_STORY_REACTIONS.push({ story_id: row.story_id, user_id: row.user_id, type: row.type });
    }
    return this;
  }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let deletedRows = null;
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
      deletedRows = [];
      if (this.table === "story_reactions") {
        for (let i = FAKE_STORY_REACTIONS.length - 1; i >= 0; i--) {
          const x = FAKE_STORY_REACTIONS[i];
          if (x.story_id === this._eqs.story_id && x.user_id === this._eqs.user_id) deletedRows.push(...FAKE_STORY_REACTIONS.splice(i, 1));
        }
      } else if (this.table === "stories") {
        deletedRows = [{ id: this._eqs.id }];
      }
    }
    let data = [];
    if (deletedRows) {
      data = deletedRows;
    } else if (this._single) {
      if (this.table === "story_reactions") {
        data = FAKE_STORY_REACTIONS.find((x) =>
          (!this._eqs.story_id || x.story_id === this._eqs.story_id) &&
          (!this._eqs.user_id || x.user_id === this._eqs.user_id)) || null;
        if (data) data = { ...data };
      } else if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...FAKE_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "stories") {
      data = FAKE_STORIES.map((s) => ({ ...s }));
      if (this._gt) data = data.filter((s) => this._gt.op === "gt" ? s.created_at > this._gt.val : s.created_at >= this._gt.val);
      if (this._order) data.sort((a, b) => this._order.asc ? (a.created_at < b.created_at ? -1 : 1) : (a.created_at > b.created_at ? -1 : 1));
    } else if (this.table === "story_views") {
      if (this._eqs.story_id) data = (FAKE_STORY_VIEWERS[this._eqs.story_id] || []).map((id) => ({ viewer_id: id }));
      else if (this._eqs.viewer_id) {
        const ids = this._in ? this._in.vals : [];
        data = ids.filter((id) => (FAKE_VIEWS[id] || []).indexOf(this._eqs.viewer_id) !== -1).map((id) => ({ story_id: id }));
      }
    } else if (this.table === "story_reactions") {
      data = FAKE_STORY_REACTIONS.filter((x) =>
        (!this._eqs.story_id || x.story_id === this._eqs.story_id) &&
        (!this._eqs.type || x.type === this._eqs.type) &&
        (!this._eqs.user_id || x.user_id === this._eqs.user_id)).map((x) => ({ ...x }));
    } else if (this.table === "friend_requests") {
      data = [{ id: "fr-1", sender_id: FAKE_USER.id, receiver_id: SAKIB.id, status: "accepted", created_at: new Date(NOW - 30 * 24 * H).toISOString() }];
    } else if (this.table === "follows") {
      data = [];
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

function storyCardByName(doc, name) {
  return [...doc.querySelectorAll("#storiesRow .story-card")].find((c) => c.textContent.indexOf(name) !== -1);
}
function reactBtn(doc, label) {
  return [...doc.querySelectorAll("#storyFoot .story-react-btn")].find((b) => b.getAttribute("aria-label") === label);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("current ?v= cache-buster in index.html", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION + SHELL match ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("story composer modal markup", html.indexOf("storyComposerModal") !== -1 && html.indexOf("storyComposerAudience") !== -1 && html.indexOf("storyComposerImg") !== -1 && html.indexOf("storyComposerForm") !== -1);
  check("app.js has story audience + reactions + reply code",
    appSrc.indexOf("canViewStory") !== -1 && appSrc.indexOf("audience") !== -1 &&
    appSrc.indexOf("story_reactions") !== -1 && appSrc.indexOf("loadStoryReactions") !== -1 &&
    appSrc.indexOf('onConflict: "story_id,user_id"') !== -1 &&
    appSrc.indexOf("story_reaction") !== -1 && appSrc.indexOf("openStoryComposer") !== -1 &&
    appSrc.indexOf("story_reply_ph") !== -1 && appSrc.indexOf("restartStoryTimer") !== -1);
  check("i18n story keys (en+bn)",
    appSrc.indexOf('story_audience: "Story audience"') !== -1 && appSrc.indexOf('story_audience: "স্টোরির দর্শক"') !== -1 &&
    appSrc.indexOf('story_reply_ph: "Reply to story…') !== -1 && appSrc.indexOf('story_reply_ph: "স্টোরিতে উত্তর দিন…') !== -1 &&
    appSrc.indexOf('story_seen_by: "Seen by {n}"') !== -1 && appSrc.indexOf('story_seen_by: "{n} জন দেখেছে"') !== -1 &&
    appSrc.indexOf('story_reacted: "reacted to your story"') !== -1);
  check("CSS: story react/reply/composer/foot-row",
    css.indexOf(".story-react-row") !== -1 && css.indexOf(".story-react-btn") !== -1 &&
    css.indexOf(".story-react-btn.mine") !== -1 && css.indexOf(".story-reply-row") !== -1 &&
    css.indexOf(".story-reply-input") !== -1 && css.indexOf(".story-composer-preview") !== -1 &&
    css.indexOf(".story-foot-row") !== -1);
  check("migration-v22.sql: audience + story_reactions + story_reaction notif + cleanup",
    migration.indexOf("add column if not exists audience") !== -1 &&
    migration.indexOf("('public', 'friends', 'only_me')") !== -1 &&
    migration.indexOf("story_reactions") !== -1 && migration.indexOf("story_reactions_unique") !== -1 &&
    migration.indexOf("story_reactions_select_own_or_owner") !== -1 &&
    migration.indexOf("story_reactions_insert_own") !== -1 &&
    migration.indexOf("story_reactions_update_own") !== -1 &&
    migration.indexOf("story_reactions_delete_own") !== -1 &&
    migration.indexOf("'story_reaction'") !== -1 &&
    migration.indexOf("cleanup_expired_stories") !== -1 &&
    migration.indexOf("storage.objects") !== -1 &&
    migration.indexOf("pg_cron") !== -1 &&
    migration.indexOf("cleanup-expired-stories") !== -1);
  check("send-push mirrors story_reaction wording",
    sendPushSrc.indexOf("story_reaction") !== -1 && sendPushSrc.indexOf("reacted to your story") !== -1 &&
    sendPushSrc.indexOf("loved your story") !== -1);

  // ---------- boot + stories row (audience filter) ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  const cards = [...doc.querySelectorAll("#storiesRow .story-card")];
  check("stories row: 3 cards (mine + Sakib + Rahim public only)", cards.length === 3, "cards=" + cards.length + " names=" + cards.map((c) => c.textContent.trim()).join("|"));
  check("stories row: Sakib card present", !!storyCardByName(doc, "Sakib Hasan"));
  check("stories row: Rahim card present", !!storyCardByName(doc, "Rahim Uddin"));
  check("stories row: my create card present", !!doc.querySelector("#storiesRow .story-card-create"));

  // ---------- composer modal: file -> preview + audience -> post ----------
  const fileInput = doc.getElementById("storyFile");
  const file = new w.File(["fake-image-bytes"], "story.jpg", { type: "image/jpeg" });
  Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
  fileInput.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(400);
  const modal = doc.getElementById("storyComposerModal");
  check("composer modal opens on file pick", !modal.classList.contains("hidden"));
  const audSel = doc.getElementById("storyComposerAudience");
  check("composer audience defaults to friends", audSel.value === "friends", "value=" + audSel.value);
  audSel.value = "public";
  const storiesBefore = INSERTS.filter((x) => x.table === "stories").length;
  doc.getElementById("storyComposerForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(600);
  const storyInserts = INSERTS.filter((x) => x.table === "stories");
  check("composer post inserts a story", storyInserts.length === storiesBefore + 1, "inserts=" + storyInserts.length);
  if (storyInserts.length === storiesBefore + 1) {
    const row = storyInserts[storyInserts.length - 1].row;
    check("composer insert uses chosen audience public", row.audience === "public", JSON.stringify(row));
    check("composer insert has uploaded image url", row.image_url === "https://example.com/x", JSON.stringify(row));
    check("composer insert is my story", row.user_id === FAKE_USER.id, JSON.stringify(row));
  }
  check("composer modal closes after post", modal.classList.contains("hidden"));
  check("composer remembers audience choice", w.localStorage.getItem("ds_story_audience") === "public", "stored=" + w.localStorage.getItem("ds_story_audience"));

  // ---------- viewer: Sakib's story — reactions + reply ----------
  const sakibCard = storyCardByName(doc, "Sakib Hasan");
  sakibCard.click();
  await sleep(900);
  const viewer = doc.getElementById("storyViewer");
  check("story viewer opens", !viewer.classList.contains("hidden"));
  check("viewer author is Sakib Hasan", doc.getElementById("storyAuthor").textContent.indexOf("Sakib Hasan") !== -1,
    JSON.stringify(doc.getElementById("storyAuthor").textContent));
  const rbtns = [...doc.querySelectorAll("#storyFoot .story-react-btn")];
  check("viewer shows 6 reaction buttons", rbtns.length === 6, "buttons=" + rbtns.length);
  const loveBtn = reactBtn(doc, "Love");
  const likeBtn = reactBtn(doc, "Like");
  check("love button shows no count to viewer (B3)", !!loveBtn && loveBtn.textContent.indexOf("1") === -1, loveBtn ? JSON.stringify(loveBtn.textContent) : "missing");
  check("love button is not mine", !!loveBtn && !loveBtn.classList.contains("mine"));
  check("like button has no count yet (no mine reaction)", !!likeBtn && likeBtn.textContent.indexOf("1") === -1, likeBtn ? JSON.stringify(likeBtn.textContent) : "missing");
  check("reply input present", !!doc.querySelector("#storyFoot .story-reply-input"));
  check("reply input placeholder", !!doc.querySelector("#storyFoot .story-reply-input") && doc.querySelector("#storyFoot .story-reply-input").placeholder.indexOf("Reply to story") !== -1);

  // react: tap Like -> upsert + notify owner
  const upBefore = UPSERTS.filter((x) => x.table === "story_reactions").length;
  const notifBefore = INSERTS.filter((x) => x.table === "notifications").length;
  likeBtn.click();
  await sleep(600);
  const myUps = UPSERTS.filter((x) => x.table === "story_reactions");
  check("reaction tap upserts my like", myUps.length === upBefore + 1 && myUps[myUps.length - 1].row.type === "like" && myUps[myUps.length - 1].row.story_id === "st-sakib-friends",
    JSON.stringify(myUps[myUps.length - 1]));
  const myNotifs = INSERTS.filter((x) => x.table === "notifications");
  check("first reaction notifies the story owner", myNotifs.length === notifBefore + 1 && myNotifs[myNotifs.length - 1].row.type === "story_reaction" && myNotifs[myNotifs.length - 1].row.user_id === SAKIB.id && myNotifs[myNotifs.length - 1].row.detail === "like",
    JSON.stringify(myNotifs[myNotifs.length - 1]));
  const likeBtn2 = reactBtn(doc, "Like");
  check("like button is mine after tap, no viewer count (B3)", !!likeBtn2 && likeBtn2.classList.contains("mine") && likeBtn2.textContent.indexOf("1") === -1,
    likeBtn2 ? JSON.stringify(likeBtn2.textContent) : "missing");
  // react: tap Like again -> delete
  const delBefore = DELETES.filter((x) => x.table === "story_reactions").length;
  likeBtn2.click();
  await sleep(600);
  const myDels = DELETES.filter((x) => x.table === "story_reactions");
  check("second tap on my reaction deletes it", myDels.length === delBefore + 1 && myDels[myDels.length - 1].eqs.story_id === "st-sakib-friends" && myDels[myDels.length - 1].eqs.user_id === FAKE_USER.id,
    JSON.stringify(myDels[myDels.length - 1]));
  const likeBtn3 = reactBtn(doc, "Like");
  check("like button no longer mine after untap", !!likeBtn3 && !likeBtn3.classList.contains("mine"));

  // next story: Sakib's public one — my like is already there
  doc.getElementById("storyNext").click();
  await sleep(900);
  const likeBtn4 = reactBtn(doc, "Like");
  const loveBtn4 = reactBtn(doc, "Love");
  check("next story: my like is highlighted, no viewer count (B3)", !!likeBtn4 && likeBtn4.classList.contains("mine") && likeBtn4.textContent.indexOf("1") === -1,
    likeBtn4 ? JSON.stringify(likeBtn4.textContent) : "missing");
  check("next story: Rahim's love shows no viewer count (B3)", !!loveBtn4 && loveBtn4.textContent.indexOf("1") === -1,
    loveBtn4 ? JSON.stringify(loveBtn4.textContent) : "missing");

  // reply: type + send -> 1:1 message with story image
  const replyInput = doc.querySelector("#storyFoot .story-reply-input");
  replyInput.value = "Nice shot!";
  const msgBefore = INSERTS.filter((x) => x.table === "messages").length;
  const sendBtn = [...doc.querySelectorAll("#storyFoot .story-reply-row .btn")][0];
  sendBtn.click();
  await sleep(600);
  const myMsgs = INSERTS.filter((x) => x.table === "messages");
  check("reply sends a message to the story author", myMsgs.length === msgBefore + 1 && myMsgs[myMsgs.length - 1].row.receiver_id === SAKIB.id && myMsgs[myMsgs.length - 1].row.content === "Nice shot!",
    JSON.stringify(myMsgs[myMsgs.length - 1]));
  check("reply message carries the story image", myMsgs.length === msgBefore + 1 && myMsgs[myMsgs.length - 1].row.image_url === "https://example.com/st-sakib-public.jpg",
    myMsgs.length ? JSON.stringify(myMsgs[myMsgs.length - 1].row) : "no message");
  check("reply input cleared after send", replyInput.value === "");

  // ---------- viewer: my own story — seen-by + reaction summary + delete ----------
  doc.getElementById("storyCloseBtn").click();
  await sleep(600);
  const myCard = doc.querySelector("#storiesRow .story-card-create");
  myCard.click();
  await sleep(900);
  const footText = doc.getElementById("storyFoot").textContent;
  check("my story footer shows Seen by 2", footText.indexOf("Seen by 2") !== -1, JSON.stringify(footText));
  check("my story footer shows reaction summary (love + like)", footText.indexOf("❤️") !== -1 && footText.indexOf("👍") !== -1, JSON.stringify(footText));
  const delBtn = [...doc.querySelectorAll("#storyFoot .btn")].find((b) => b.textContent.indexOf("Delete story") !== -1);
  check("my story footer has Delete button", !!delBtn);
  if (delBtn) {
    const sdelBefore = DELETES.filter((x) => x.table === "stories").length;
    delBtn.click();
    await sleep(600);
    const sdel = DELETES.filter((x) => x.table === "stories");
    check("delete removes my story", sdel.length === sdelBefore + 1 && sdel[sdel.length - 1].eqs.id === "st-mine" && sdel[sdel.length - 1].eqs.user_id === FAKE_USER.id,
      JSON.stringify(sdel[sdel.length - 1]));
  }

  // ---------- report ----------
  console.log("=== STORIES PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
