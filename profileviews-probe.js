#!/usr/bin/env node
/* DigitalSheba — Profile views functional probe (batch-2 item 4, v7.6).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - visiting another user's profile writes ONE profile_views upsert
 *    (viewer=me, profile=them, view_day=today UTC, onConflict
 *    viewer_id,profile_id,view_day) — and never for your own profile
 *  - the Viewers tab is hidden on other people's profiles, visible on mine
 *  - on my own profile the tab label shows the total view count
 *  - the Viewers view shows "N views · M people" and dedupes repeat views:
 *    one row per viewer, latest view first, with a relative time
 * Also checks the static files (migration v14, viewers markup, CSS reuse).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node profileviews-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v14.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v14.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const FAKE_POST = {
  id: "post-123", user_id: OTHER.id, content: "Hello world",
  image_url: null, video_url: null, created_at: new Date().toISOString(), visibility: "public",
  shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null,
  bg_color: null, is_poll: false, group_id: null,
  poll_options: [], poll_votes: [], profiles: { ...OTHER }, likes: [], comments: [{ id: "c1" }],
};
// My profile's viewers: Rahim 30m ago, Sakib 2h ago, Sakib again 26h ago
// (3 view-days, 2 distinct people — dedupe must show 2 rows).
const PROFILE_VIEWS = [
  { viewer_id: THIRD.id, viewed_at: new Date(NOW - 30 * 60000).toISOString() },
  { viewer_id: OTHER.id, viewed_at: new Date(NOW - 2 * 3600000).toISOString() },
  { viewer_id: OTHER.id, viewed_at: new Date(NOW - 26 * 3600000).toISOString() },
];
const UPSERTS = []; // every sb upsert: { table, row, opts }

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._inserted = false; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._inserted = true; return this; }
  update() { return this; } delete() { return this; }
  upsert(row, opts) { UPSERTS.push({ table: this.table, row: row || null, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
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
    } else if (this.table === "posts") data = [{ ...FAKE_POST }];
    else if (this.table === "profile_views") data = PROFILE_VIEWS.map((v) => ({ ...v }));
    else data = [];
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

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("viewers markup in index.html", html.indexOf('id="profViewersTab"') !== -1 && html.indexOf('id="profViewViewers"') !== -1 &&
    html.indexOf('id="profileViewers"') !== -1 && html.indexOf('id="profileViewersEmpty"') !== -1 && html.indexOf('id="viewersSummary"') !== -1);
  check("viewers tab is a profile sub-tab (data-ptab-view)", html.indexOf('data-ptab-view="viewers"') !== -1);
  check("app.js has profile-view code", appSrc.indexOf("logProfileView") !== -1 && appSrc.indexOf("loadProfileViewers") !== -1 &&
    appSrc.indexOf("profile_views") !== -1 && appSrc.indexOf('onConflict: "viewer_id,profile_id,view_day"') !== -1);
  check("i18n keys for viewers (en+bn)", appSrc.indexOf('viewers_tab: "Viewers"') !== -1 && appSrc.indexOf('viewers_summary: "{v} views') !== -1 &&
    appSrc.indexOf('viewers_tab: "দর্শক"') !== -1);
  check("migration-v14.sql: profile_views table + per-day unique + RLS",
    migration.indexOf("profile_views") !== -1 &&
    migration.indexOf("profile_views_unique_day") !== -1 &&
    migration.indexOf("viewer_id, profile_id, view_day") !== -1 &&
    migration.indexOf("profile_views_not_self") !== -1 &&
    migration.indexOf("profile_views_select_own_or_owner") !== -1 &&
    migration.indexOf("profile_views_insert_own") !== -1 &&
    migration.indexOf("profile_views_update_own") !== -1 &&
    migration.indexOf("enable row level security") !== -1);
  check("viewers view reuses existing CSS (no new classes)", css.indexOf(".person-row") !== -1 && css.indexOf(".strip-count") !== -1);

  // ---------- boot + visit another profile ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  const todayUTC = new Date().toISOString().slice(0, 10);
  w.location.hash = "#profile/" + OTHER.id;
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("other profile: page visible", !doc.getElementById("page-profile").classList.contains("hidden"));
  check("other profile: profUsername is @sakib_test", doc.getElementById("profUsername").textContent === "@sakib_test", doc.getElementById("profUsername").textContent);
  check("other profile: Viewers tab hidden", doc.getElementById("profViewersTab").classList.contains("hidden"));
  const viewUpserts = UPSERTS.filter((x) => x.table === "profile_views");
  check("other profile: exactly one profile_views upsert", viewUpserts.length === 1, JSON.stringify(UPSERTS.map((x) => x.table)));
  if (viewUpserts.length === 1) {
    const row = viewUpserts[0].row;
    check("upsert: viewer is me", row.viewer_id === FAKE_USER.id, JSON.stringify(row));
    check("upsert: profile is the visited user", row.profile_id === OTHER.id, JSON.stringify(row));
    check("upsert: view_day is today (UTC)", row.view_day === todayUTC, JSON.stringify(row));
    check("upsert: viewed_at is a timestamp", typeof row.viewed_at === "string" && row.viewed_at.indexOf("T") !== -1, JSON.stringify(row));
    check("upsert: onConflict is the per-day key", viewUpserts[0].opts && viewUpserts[0].opts.onConflict === "viewer_id,profile_id,view_day", JSON.stringify(viewUpserts[0].opts));
  }

  // ---------- own profile: no view logged, tab visible with count ----------
  w.location.hash = "#profile/" + FAKE_USER.id;
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("own profile: page visible", !doc.getElementById("page-profile").classList.contains("hidden"));
  check("own profile: Viewers tab visible", !doc.getElementById("profViewersTab").classList.contains("hidden"));
  check("own profile: tab label shows total view count", doc.getElementById("profViewersTab").textContent.indexOf("(3)") !== -1, JSON.stringify(doc.getElementById("profViewersTab").textContent));
  check("own profile: no profile_views upsert for self", UPSERTS.filter((x) => x.table === "profile_views").length === 1,
    "upserts=" + UPSERTS.filter((x) => x.table === "profile_views").length);

  // ---------- Viewers view: count + deduped recent viewers ----------
  const vTab = doc.querySelector('#profTabs [data-ptab-view="viewers"]');
  check("viewers tab button exists", !!vTab);
  vTab.click();
  await sleep(900);
  check("viewers view opens", !doc.getElementById("profViewViewers").classList.contains("hidden"));
  check("viewers summary: 3 views · 2 people", doc.getElementById("viewersSummary").textContent.indexOf("3 views") !== -1 &&
    doc.getElementById("viewersSummary").textContent.indexOf("2 people") !== -1, JSON.stringify(doc.getElementById("viewersSummary").textContent));
  const rows = [...doc.querySelectorAll("#profileViewers .person-row")];
  check("viewers list: 2 rows (Sakib deduped)", rows.length === 2, "rows=" + rows.length);
  if (rows.length === 2) {
    check("viewers list: latest viewer first (Rahim, 30m)", rows[0].textContent.indexOf("Rahim Uddin") !== -1 && rows[0].textContent.indexOf("30m") !== -1, rows[0].textContent);
    check("viewers list: second row is Sakib (2h)", rows[1].textContent.indexOf("Sakib Hasan") !== -1 && rows[1].textContent.indexOf("2h") !== -1, rows[1].textContent);
    check("viewers list: usernames shown", rows[0].textContent.indexOf("@rahim_test") !== -1 && rows[1].textContent.indexOf("@sakib_test") !== -1);
  }
  check("viewers empty state hidden when rows exist", doc.getElementById("profileViewersEmpty").classList.contains("hidden"));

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
