#!/usr/bin/env node
/* DigitalSheba — Story highlights probe (batch-3 item 10, v8.17).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - profile highlights row: own profile shows my highlight bubbles + a
 *    "New" bubble; a private account I follow shows their highlights;
 *    a private account I don't follow shows the locked card, no row
 *  - viewer: plays the highlight's items in order (snapshot image even
 *    for an expired story), segments per item, only_me items hidden
 *    from non-owners, owner footer has Remove + Delete buttons
 *  - remove: removing the first item moves the cover to the next item
 *    (highlights UPDATE cover_url); removing the last item deletes the
 *    highlight itself (no empty highlights)
 *  - add from my story viewer: picker lists my highlights, adding
 *    snapshots image/audience/created_at; adding the same story twice
 *    is refused (already_in_highlight, no second insert)
 *  - create from profile: "New" opens a picker of my stories INCLUDING
 *    expired ones still in the DB; creating inserts the highlight + one
 *    item per checked story (oldest first)
 * Also checks the static files (migration v34, markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node highlight-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v34.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v34.sql"), "utf8") : "";

const errors = [];
const jsErrors = []; // শুধু jsdom/window এরর — স্ট্যাটিক চেকের ব্যর্থতা এখানে নয়
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => { const m = "jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e)); errors.push(m); jsErrors.push(m); });
virtualConsole.on("error", (...a) => { const m = "console.error: " + a.map(String).join(" "); errors.push(m); jsErrors.push(m); });

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: false, show_active: true, created_at: new Date().toISOString() };
const SAKIB = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
const RAHIM = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, is_private: true, show_active: true, last_seen: new Date().toISOString(), created_at: new Date().toISOString() };
let ALL_PROFILES = [ME, SAKIB, RAHIM];
const FAKE_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
const NOW = Date.now();
const H = 3600 * 1000;
function story(id, user, audience, hoursAgo) {
  return { id: id, user_id: user.id, image_url: "https://example.com/" + id + ".jpg", audience: audience, created_at: new Date(NOW - hoursAgo * H).toISOString(), profiles: { id: user.id, name: user.name, username: user.username, avatar_url: user.avatar_url, verified: false, is_private: user.is_private } };
}
let FAKE_STORIES = [
  story("st-mine", ME, "friends", 1),
  story("st-mine-old", ME, "friends", 30), // মেয়াদোত্তীর্ণ, তবু ডাটাবেজে আছে
  story("st-sakib-public", SAKIB, "public", 2),
  story("st-sakib-only", SAKIB, "only_me", 1),
  story("st-rahim-public", RAHIM, "public", 1),
];
let FAKE_HIGHLIGHTS = [
  { id: "hl-mine", user_id: ME.id, title: "Dhaka Trip", cover_url: "https://example.com/st-mine.jpg", created_at: new Date(NOW - 2 * H).toISOString() },
  { id: "hl-sakib", user_id: SAKIB.id, title: "Food", cover_url: "https://example.com/st-sakib-public.jpg", created_at: new Date(NOW - 3 * H).toISOString() },
];
function hlItem(id, hlId, storyObj, hoursAgo) {
  return { id: id, highlight_id: hlId, story_id: storyObj.id, image_url: storyObj.image_url, audience: storyObj.audience, story_created_at: storyObj.created_at, created_at: new Date(NOW - hoursAgo * H).toISOString() };
}
let FAKE_HL_ITEMS = [
  hlItem("hi-1", "hl-mine", FAKE_STORIES[0], 2),
  hlItem("hi-2", "hl-mine", FAKE_STORIES[1], 2),
  hlItem("hi-3", "hl-sakib", FAKE_STORIES[2], 3),
  hlItem("hi-4", "hl-sakib", FAKE_STORIES[3], 3),
];
const FAKE_VIEWS = {};
const FAKE_STORY_VIEWERS = { "st-mine": [SAKIB.id, RAHIM.id] };
const FAKE_STORY_REACTIONS = [];
let HL_SEQ = 100, HI_SEQ = 100;
const INSERTS = [];
const UPDATES = [];
const DELETES = [];
const CHANNELS = [];

function resetState() {
  ALL_PROFILES = [ME, SAKIB, RAHIM].map((p) => ({ ...p }));
  FAKE_STORIES = [
    story("st-mine", ME, "friends", 1),
    story("st-mine-old", ME, "friends", 30),
    story("st-sakib-public", SAKIB, "public", 2),
    story("st-sakib-only", SAKIB, "only_me", 1),
    story("st-rahim-public", RAHIM, "public", 1),
  ];
  FAKE_HIGHLIGHTS = [
    { id: "hl-mine", user_id: ME.id, title: "Dhaka Trip", cover_url: "https://example.com/st-mine.jpg", created_at: new Date(NOW - 2 * H).toISOString() },
    { id: "hl-sakib", user_id: SAKIB.id, title: "Food", cover_url: "https://example.com/st-sakib-public.jpg", created_at: new Date(NOW - 3 * H).toISOString() },
  ];
  FAKE_HL_ITEMS = [
    hlItem("hi-1", "hl-mine", FAKE_STORIES[0], 2),
    hlItem("hi-2", "hl-mine", FAKE_STORIES[1], 2),
    hlItem("hi-3", "hl-sakib", FAKE_STORIES[2], 3),
    hlItem("hi-4", "hl-sakib", FAKE_STORIES[3], 3),
  ];
  HL_SEQ = 100; HI_SEQ = 100;
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._gt = null; this._order = null; this._deleted = false; this._insertedRow = null; }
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
    if (this.table === "highlights") { r.id = r.id || ("hl-new-" + (HL_SEQ++)); r.created_at = r.created_at || new Date().toISOString(); FAKE_HIGHLIGHTS.push(r); this._insertedRow = r; }
    else if (this.table === "highlight_items") { r.id = r.id || ("hi-new-" + (HI_SEQ++)); r.created_at = r.created_at || new Date().toISOString(); FAKE_HL_ITEMS.push(r); this._insertedRow = r; }
    INSERTS.push({ table: this.table, row: r });
    return this;
  }
  update(row) {
    this._updateRow = Object.assign({}, row || {});
    UPDATES.push({ table: this.table, row: Object.assign({}, row || {}), eqs: Object.assign({}, this._eqs) });
    if (this.table === "highlights") {
      FAKE_HIGHLIGHTS.forEach((h) => { if (!this._eqs.id || h.id === this._eqs.id) Object.assign(h, row || {}); });
    }
    return this;
  }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) { INSERTS.push({ table: this.table, row: row || null, upsert: true, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let deletedRows = null;
    if (this._deleted) {
      deletedRows = [];
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
      if (this.table === "highlight_items") {
        for (let i = FAKE_HL_ITEMS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_HL_ITEMS[i].id === this._eqs.id) deletedRows.push(...FAKE_HL_ITEMS.splice(i, 1));
        }
      } else if (this.table === "highlights") {
        for (let i = FAKE_HIGHLIGHTS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_HIGHLIGHTS[i].id === this._eqs.id) deletedRows.push(...FAKE_HIGHLIGHTS.splice(i, 1));
        }
        for (let i = FAKE_HL_ITEMS.length - 1; i >= 0; i--) {
          if (this._eqs.id && FAKE_HL_ITEMS[i].highlight_id === this._eqs.id) FAKE_HL_ITEMS.splice(i, 1);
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
      if (this.table === "profiles" && this._updateRow) {
        const prof = ALL_PROFILES.find((p) => p.id === this._eqs.id) || ME;
        Object.assign(prof, this._updateRow);
        data = { ...prof };
      } else if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...ME };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "stories") {
      data = FAKE_STORIES.map((s) => ({ ...s }));
      data = applyEqs(data);
      if (this._gt) data = data.filter((s) => this._gt.op === "gt" ? s.created_at > this._gt.val : s.created_at >= this._gt.val);
      data = applyOrder(data);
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
    if (deletedRows) data = deletedRows;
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
    rpc: async () => ({ data: null, error: null }),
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
function hlBubbles(doc) { return [...doc.querySelectorAll("#profHighlights .hl-bubble")]; }
function hlBubbleByName(doc, name) { return hlBubbles(doc).find((b) => b.textContent.indexOf(name) !== -1); }
function footBtn(doc, label) { return [...doc.querySelectorAll("#storyFoot .btn")].find((b) => b.textContent.indexOf(label) !== -1); }

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("profile highlights row markup", html.indexOf('id="profHighlights"') !== -1 && html.indexOf("hl-row") !== -1);
  check("hl picker + create modal markup",
    html.indexOf('id="hlPickerModal"') !== -1 && html.indexOf('id="hlPickerList"') !== -1 &&
    html.indexOf('id="hlPickerNewTitle"') !== -1 && html.indexOf('id="hlPickerCreateBtn"') !== -1 &&
    html.indexOf('id="hlCreateModal"') !== -1 && html.indexOf('id="hlCreateForm"') !== -1 &&
    html.indexOf('id="hlCreateTitle"') !== -1 && html.indexOf('id="hlCreateStories"') !== -1 &&
    html.indexOf('id="hlCreateSubmit"') !== -1);
  check("app.js has highlights code",
    appSrc.indexOf("canViewHighlightsOf") !== -1 && appSrc.indexOf("canViewHighlightItem") !== -1 &&
    appSrc.indexOf("fetchHighlights") !== -1 && appSrc.indexOf("loadHighlights") !== -1 &&
    appSrc.indexOf("renderHighlightsRow") !== -1 && appSrc.indexOf("openHighlightViewer") !== -1 &&
    appSrc.indexOf("showHighlightItem") !== -1 && appSrc.indexOf("removeHighlightItem") !== -1 &&
    appSrc.indexOf("deleteHighlight") !== -1 && appSrc.indexOf("openHlPicker") !== -1 &&
    appSrc.indexOf("addStoryToHighlight") !== -1 && appSrc.indexOf("openHlCreate") !== -1 &&
    appSrc.indexOf("submitHlCreate") !== -1 && appSrc.indexOf("highlight_items") !== -1 &&
    appSrc.indexOf("hlViewState") !== -1 && appSrc.indexOf("loadHighlights(userId, p)") !== -1);
  check("i18n highlight keys (en+bn)",
    appSrc.indexOf('highlights: "Highlights"') !== -1 && appSrc.indexOf('highlights: "হাইলাইট"') !== -1 &&
    appSrc.indexOf('add_to_highlight: "Add to highlight"') !== -1 && appSrc.indexOf('add_to_highlight: "হাইলাইটে যোগ করুন"') !== -1 &&
    appSrc.indexOf('create_highlight: "Create highlight"') !== -1 && appSrc.indexOf('create_highlight: "হাইলাইট তৈরি করুন"') !== -1 &&
    appSrc.indexOf('remove_from_highlight: "Remove from highlight"') !== -1 &&
    appSrc.indexOf('delete_highlight: "Delete highlight"') !== -1 &&
    appSrc.indexOf('already_in_highlight: "This story is already in that highlight"') !== -1 &&
    appSrc.indexOf('highlight_created: "Highlight created"') !== -1);
  check("CSS: highlight row/bubble/picker/story-pick/view-title",
    css.indexOf(".hl-row") !== -1 && css.indexOf(".hl-bubble") !== -1 && css.indexOf(".hl-cover") !== -1 &&
    css.indexOf(".hl-name") !== -1 && css.indexOf(".hl-add-pill") !== -1 && appSrc.indexOf("hl-add-bubble") === -1 &&
    css.indexOf(".hl-modal-list") !== -1 && css.indexOf(".hl-pick-row") !== -1 &&
    css.indexOf(".hl-story-list") !== -1 && css.indexOf(".hl-story-pick") !== -1 &&
    css.indexOf(".hl-view-title") !== -1);
  check("migration-v34.sql: tables + snapshot + RLS + cleanup skip",
    migration.indexOf("create table if not exists public.highlights") !== -1 &&
    migration.indexOf("create table if not exists public.highlight_items") !== -1 &&
    migration.indexOf("highlight_items_one_story") !== -1 &&
    migration.indexOf("check (char_length(title) between 1 and 30)") !== -1 &&
    migration.indexOf("on delete set null") !== -1 &&
    migration.indexOf("highlights_select_visible") !== -1 &&
    migration.indexOf("highlights_insert_own") !== -1 &&
    migration.indexOf("highlights_delete_own_or_admin") !== -1 &&
    migration.indexOf("highlight_items_select_visible") !== -1 &&
    migration.indexOf("highlight_items_insert_own") !== -1 &&
    migration.indexOf("highlight_items_delete_own") !== -1 &&
    migration.indexOf("cleanup_expired_stories") !== -1 &&
    migration.indexOf("not exists (\n        select 1 from public.highlight_items hi where hi.story_id = public.stories.id\n      )") !== -1 &&
    migration.indexOf("policyname") !== -1);

  // ---------- boot A: own profile ----------
  resetState();
  const w = await boot();
  const doc = w.document;
  check("boot A: no window errors", jsErrors.length === 0, jsErrors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  await gotoProfile(w, ME.id);
  let bubbles = hlBubbles(doc);
  check("own profile: highlights row visible with my bubble (no dashed New circle)",
    !doc.getElementById("profHighlights").classList.contains("hidden") && bubbles.length === 1,
    "bubbles=" + bubbles.length + " text=" + bubbles.map((b) => b.textContent.trim()).join("|"));
  check("own profile: Dhaka Trip bubble present", !!hlBubbleByName(doc, "Dhaka Trip"));
  check("own profile: New highlight pill present", !!doc.querySelector("#profHighlights .hl-add-pill"));
  // urgent 6b: status speech bubble above avatar
  const note = doc.getElementById("profNote");
  check("own profile: status bubble shows add status...", !note.classList.contains("hidden") && note.textContent.trim() === "add status...", JSON.stringify(note.textContent));
  note.click(); await sleep(400);
  check("status bubble tap opens editor", !doc.getElementById("statusModal").classList.contains("hidden"));
  doc.getElementById("statusInput").value = "Hello status";
  doc.getElementById("statusForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(800);
  check("status save updates profiles.status_note", UPDATES.some((x) => x.table === "profiles" && x.row.status_note === "Hello status"), JSON.stringify(UPDATES.slice(-2)));
  check("status bubble now shows the status", note.textContent.trim() === "Hello status", JSON.stringify(note.textContent));
  note.click(); await sleep(400);
  check("status editor shows Clear when set", !doc.getElementById("statusClearBtn").classList.contains("hidden"));
  doc.getElementById("statusClearBtn").click(); await sleep(800);
  check("status clear sets null + bubble back to add status...", UPDATES.some((x) => x.table === "profiles" && x.row.status_note === null) && note.textContent.trim() === "add status...", JSON.stringify(note.textContent));
  check("counts one-line followers/following/posts present", !!doc.getElementById("profFollowerCount") && !!doc.getElementById("profFollowingCount") && !!doc.getElementById("profPostCount"));

  // ---------- viewer: my highlight, 2 items ----------
  hlBubbleByName(doc, "Dhaka Trip").click();
  await sleep(800);
  const viewer = doc.getElementById("storyViewer");
  check("highlight viewer opens", !viewer.classList.contains("hidden"));
  check("viewer shows first item image (st-mine)",
    doc.getElementById("storyImg").getAttribute("src") === "https://example.com/st-mine.jpg",
    doc.getElementById("storyImg").getAttribute("src"));
  check("viewer author line has highlight title",
    doc.getElementById("storyAuthor").textContent.indexOf("Dhaka Trip") !== -1,
    JSON.stringify(doc.getElementById("storyAuthor").textContent));
  check("viewer shows 2 segments", doc.querySelectorAll("#storySegments .story-segment").length === 2);
  check("owner footer has Remove + Delete buttons",
    !!footBtn(doc, "Remove from highlight") && !!footBtn(doc, "Delete highlight"));

  // next item: expired story snapshot still plays
  doc.getElementById("storyNext").click();
  await sleep(800);
  check("next item shows expired story snapshot image (st-mine-old)",
    doc.getElementById("storyImg").getAttribute("src") === "https://example.com/st-mine-old.jpg",
    doc.getElementById("storyImg").getAttribute("src"));

  // back, then remove first item -> cover moves to next item
  doc.getElementById("storyPrev").click();
  await sleep(800);
  const updBefore = UPDATES.filter((x) => x.table === "highlights").length;
  const delBefore = DELETES.filter((x) => x.table === "highlight_items").length;
  footBtn(doc, "Remove from highlight").click();
  await sleep(800);
  const myDels = DELETES.filter((x) => x.table === "highlight_items");
  check("remove deletes the first item (hi-1)",
    myDels.length === delBefore + 1 && myDels[myDels.length - 1].eqs.id === "hi-1",
    JSON.stringify(myDels[myDels.length - 1]));
  const myUpds = UPDATES.filter((x) => x.table === "highlights");
  check("cover moves to next item (update cover_url to st-mine-old)",
    myUpds.length === updBefore + 1 && myUpds[myUpds.length - 1].row.cover_url === "https://example.com/st-mine-old.jpg",
    JSON.stringify(myUpds[myUpds.length - 1]));
  check("viewer still open showing the remaining item",
    !viewer.classList.contains("hidden") &&
    doc.getElementById("storyImg").getAttribute("src") === "https://example.com/st-mine-old.jpg",
    doc.getElementById("storyImg").getAttribute("src"));

  // remove the last item -> highlight itself is deleted, viewer closes
  const hlDelBefore = DELETES.filter((x) => x.table === "highlights").length;
  footBtn(doc, "Remove from highlight").click();
  await sleep(900);
  const hlDels = DELETES.filter((x) => x.table === "highlights");
  check("removing last item deletes the highlight too",
    hlDels.length === hlDelBefore + 1 && hlDels[hlDels.length - 1].eqs.id === "hl-mine",
    JSON.stringify(hlDels[hlDels.length - 1]));
  check("viewer closes after last item removed", viewer.classList.contains("hidden"));
  await gotoProfile(w, ME.id);
  check("own profile: highlight gone, only New highlight pill left",
    hlBubbles(doc).length === 0 && !!doc.querySelector("#profHighlights .hl-add-pill"),
    "bubbles=" + hlBubbles(doc).length);

  // ---------- add from my story viewer (picker) ----------
  navTo(w, "#feed");
  await sleep(600);
  const myCard = doc.querySelector("#storiesRow .story-card-create");
  myCard.click();
  await sleep(900);
  check("my story viewer opens from feed", !viewer.classList.contains("hidden"));
  const addBtn = footBtn(doc, "Add to highlight");
  check("my story footer has Add to highlight button", !!addBtn);
  addBtn.click();
  await sleep(900);
  const picker = doc.getElementById("hlPickerModal");
  check("picker modal opens", !picker.classList.contains("hidden"));
  check("picker list empty (no highlights left)",
    doc.querySelectorAll("#hlPickerList .hl-pick-row").length === 0);
  doc.getElementById("hlPickerNewTitle").value = "Dhaka Trip";
  const hiBefore = INSERTS.filter((x) => x.table === "highlight_items").length;
  const hlBefore = INSERTS.filter((x) => x.table === "highlights").length;
  doc.getElementById("hlPickerCreateBtn").click();
  await sleep(900);
  const hlIns = INSERTS.filter((x) => x.table === "highlights");
  const hiIns = INSERTS.filter((x) => x.table === "highlight_items");
  check("picker create inserts a highlight",
    hlIns.length === hlBefore + 1 && hlIns[hlIns.length - 1].row.title === "Dhaka Trip" &&
    hlIns[hlIns.length - 1].row.user_id === ME.id &&
    hlIns[hlIns.length - 1].row.cover_url === "https://example.com/st-mine.jpg",
    JSON.stringify(hlIns[hlIns.length - 1]));
  check("picker create inserts the story as an item with snapshot fields",
    hiIns.length === hiBefore + 1 && hiIns[hiIns.length - 1].row.story_id === "st-mine" &&
    hiIns[hiIns.length - 1].row.image_url === "https://example.com/st-mine.jpg" &&
    hiIns[hiIns.length - 1].row.audience === "friends" && !!hiIns[hiIns.length - 1].row.story_created_at,
    JSON.stringify(hiIns[hiIns.length - 1]));
  check("picker closes after create", picker.classList.contains("hidden"));

  // reopen picker -> same story again is refused
  footBtn(doc, "Add to highlight").click();
  await sleep(900);
  check("picker lists the new highlight",
    doc.querySelectorAll("#hlPickerList .hl-pick-row").length === 1 &&
    doc.querySelector("#hlPickerList .hl-pick-row").textContent.indexOf("Dhaka Trip") !== -1);
  const hiBefore2 = INSERTS.filter((x) => x.table === "highlight_items").length;
  doc.querySelector("#hlPickerList .hl-pick-row").click();
  await sleep(900);
  check("adding the same story twice inserts nothing (dedupe)",
    INSERTS.filter((x) => x.table === "highlight_items").length === hiBefore2);
  doc.getElementById("hlPickerClose").click();
  await sleep(400);
  check("picker closes via close button", picker.classList.contains("hidden"));
  doc.getElementById("storyCloseBtn").click();
  await sleep(600);

  // ---------- create from profile: New bubble, expired stories listed ----------
  await gotoProfile(w, ME.id);
  doc.querySelector("#profHighlights .hl-add-pill").click();
  await sleep(900);
  const createModal = doc.getElementById("hlCreateModal");
  check("create modal opens", !createModal.classList.contains("hidden"));
  const pickRows = [...doc.querySelectorAll("#hlCreateStories .hl-story-pick")];
  check("create modal lists my stories incl. expired (2 rows)",
    pickRows.length === 2, "rows=" + pickRows.length);
  pickRows.forEach((r) => { r.querySelector("input[type=checkbox]").checked = true; });
  doc.getElementById("hlCreateTitle").value = "Trip 2";
  const hlBefore2 = INSERTS.filter((x) => x.table === "highlights").length;
  const hiBefore3 = INSERTS.filter((x) => x.table === "highlight_items").length;
  doc.getElementById("hlCreateForm").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(1000);
  const hlIns2 = INSERTS.filter((x) => x.table === "highlights");
  const hiIns2 = INSERTS.filter((x) => x.table === "highlight_items");
  check("create inserts one highlight (Trip 2)",
    hlIns2.length === hlBefore2 + 1 && hlIns2[hlIns2.length - 1].row.title === "Trip 2",
    JSON.stringify(hlIns2[hlIns2.length - 1]));
  check("create inserts one item per checked story (2, oldest first)",
    hiIns2.length === hiBefore3 + 2 &&
    hiIns2[hiIns2.length - 2].row.story_id === "st-mine-old" &&
    hiIns2[hiIns2.length - 1].row.story_id === "st-mine",
    JSON.stringify(hiIns2.slice(-2)));
  check("create modal closes after submit", createModal.classList.contains("hidden"));
  check("profile row now shows Trip 2 bubble", !!hlBubbleByName(doc, "Trip 2"));

  // ---------- boot B: Sakib's profile (private, I follow) ----------
  await gotoProfile(w, SAKIB.id);
  check("Sakib profile: not locked (I follow)", doc.getElementById("profLocked").classList.contains("hidden"));
  check("Sakib profile: Food bubble shown",
    !doc.getElementById("profHighlights").classList.contains("hidden") && !!hlBubbleByName(doc, "Food"));
  hlBubbleByName(doc, "Food").click();
  await sleep(800);
  check("Sakib viewer: only the public item plays (only_me filtered, 1 segment)",
    !viewer.classList.contains("hidden") &&
    doc.querySelectorAll("#storySegments .story-segment").length === 1 &&
    doc.getElementById("storyImg").getAttribute("src") === "https://example.com/st-sakib-public.jpg",
    "segments=" + doc.querySelectorAll("#storySegments .story-segment").length +
    " src=" + doc.getElementById("storyImg").getAttribute("src"));
  check("Sakib viewer: title chip shown, no owner buttons",
    !!doc.querySelector("#storyFoot .hl-view-title") &&
    !footBtn(doc, "Remove from highlight") && !footBtn(doc, "Delete highlight"));
  doc.getElementById("storyCloseBtn").click();
  await sleep(600);

  // ---------- boot C: Rahim's profile (private, stranger) ----------
  await gotoProfile(w, RAHIM.id);
  check("Rahim profile: locked card shown",
    !doc.getElementById("profLocked").classList.contains("hidden"));
  check("Rahim profile: highlights row hidden",
    doc.getElementById("profHighlights").classList.contains("hidden"));

  // ---------- report ----------
  console.log("=== HIGHLIGHT PROBE ===");
  console.log("checks failed: " + errors.length);
  errors.forEach((e) => console.log(" * " + String(e).split("\n")[0].slice(0, 220)));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  w.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
