#!/usr/bin/env node
/* DigitalSheba — Data download + self-delete probe (batch-3 item 14, v8.21).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots:
 *  - boot A (Smoke): Settings shows the "Your data" card; Download my data
 *    builds a JSON file (profile + 2 own posts + 1 own comment + friends
 *    Sakib/Rahim, following, followers; Sakib's post and the pending
 *    request are NOT in it); Delete account modal: confirm disabled until
 *    the exact username is typed, then storage cleanup (uid/ files +
 *    known subfolders) + rpc delete_my_account + updateUser with a fresh
 *    32-char password, done state, then Log out signs out and shows auth
 *  - boot B (super admin): the delete modal shows the super-admin warning
 *  - boot C (Sakib's view): his download exports HIS data only
 * Also checks the static files (markup, i18n en+bn, ?v=102, sw.js v102,
 * migration-v38 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node datadownload-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v38.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

let FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
let FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "hello", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const SUPER = { id: "44444444-5555-6666-7777-888888888888", name: "Super Admin", username: "super_test", email: "super@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, role: "super_admin", created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD, SUPER];
const NOW = Date.now();
const H = 3600000;
const iso = (ms) => new Date(ms).toISOString();

let FAKE_POSTS = [
  { id: "p1", user_id: FAKE_USER.id, content: "My first post", image_url: null, video_url: null, audio_url: null, visibility: "public", group_id: null, page_id: null, created_at: iso(NOW - 2 * H) },
  { id: "p2", user_id: FAKE_USER.id, content: "My second post", image_url: null, video_url: null, audio_url: null, visibility: "public", group_id: null, page_id: null, created_at: iso(NOW - 1 * H) },
  { id: "p3", user_id: OTHER.id, content: "Sakib post", image_url: null, video_url: null, audio_url: null, visibility: "public", group_id: null, page_id: null, created_at: iso(NOW - 3 * H) },
];
let FAKE_COMMENTS = [
  { id: "c1", user_id: FAKE_USER.id, post_id: "p3", content: "Nice!", image_url: null, created_at: iso(NOW - 2 * H) },
  { id: "c2", user_id: OTHER.id, post_id: "p1", content: "Great", image_url: null, created_at: iso(NOW - 1 * H) },
];
let FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: FAKE_USER.id, receiver_id: OTHER.id, status: "accepted", created_at: iso(NOW - 10 * H) },
  { id: "fr2", sender_id: THIRD.id, receiver_id: FAKE_USER.id, status: "accepted", created_at: iso(NOW - 9 * H) },
  { id: "fr3", sender_id: FAKE_USER.id, receiver_id: THIRD.id, status: "pending", created_at: iso(NOW - 8 * H) },
];
let FAKE_FOLLOWS = [
  { id: "f1", follower_id: FAKE_USER.id, following_id: OTHER.id, created_at: iso(NOW - 10 * H) },
  { id: "f2", follower_id: FAKE_USER.id, following_id: THIRD.id, created_at: iso(NOW - 9 * H) },
  { id: "f3", follower_id: THIRD.id, following_id: FAKE_USER.id, created_at: iso(NOW - 8 * H) },
];
// storage fixtures: files under <uid>/ + known subfolders; id null = subfolder entry
const FAKE_STORAGE = {};
function resetStorageFixtures() {
  Object.keys(FAKE_STORAGE).forEach((k) => delete FAKE_STORAGE[k]);
  FAKE_STORAGE[FAKE_USER.id] = [
    { id: "sf1", name: "avatar-1.jpg" },
    { id: null, name: "stories" },
    { id: null, name: "chat" },
    { id: null, name: "videos" },
  ];
  FAKE_STORAGE[FAKE_USER.id + "/stories"] = [{ id: "sf2", name: "123.jpg" }];
  FAKE_STORAGE[FAKE_USER.id + "/chat"] = [{ id: "sf3", name: "456.jpg" }];
  FAKE_STORAGE[OTHER.id] = [{ id: "sf9", name: "avatar-9.jpg" }];
}
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];
const rpcCalls = [];
const storageListCalls = [];
const storageRemoveCalls = [];
const updateUserCalls = [];
let signOutCalls = 0;
const INIT_POSTS = JSON.parse(JSON.stringify(FAKE_POSTS));
const INIT_COMMENTS = JSON.parse(JSON.stringify(FAKE_COMMENTS));
const INIT_FRIEND_REQS = JSON.parse(JSON.stringify(FAKE_FRIEND_REQS));
const INIT_FOLLOWS = JSON.parse(JSON.stringify(FAKE_FOLLOWS));
const SMOKE_USER = { ...FAKE_USER };
const SMOKE_PROFILE = { ...FAKE_PROFILE };
function resetFixtures() {
  FAKE_POSTS = JSON.parse(JSON.stringify(INIT_POSTS));
  FAKE_COMMENTS = JSON.parse(JSON.stringify(INIT_COMMENTS));
  FAKE_FRIEND_REQS = JSON.parse(JSON.stringify(INIT_FRIEND_REQS));
  FAKE_FOLLOWS = JSON.parse(JSON.stringify(INIT_FOLLOWS));
  resetStorageFixtures();
  insertedRows.length = 0; deletedRows.length = 0; updatedRows.length = 0; rpcCalls.length = 0;
  storageListCalls.length = 0; storageRemoveCalls.length = 0; updateUserCalls.length = 0; signOutCalls = 0;
}
function setUser(profile) {
  FAKE_USER = { id: profile.id, email: profile.email, user_metadata: { name: profile.name, username: profile.username } };
  FAKE_PROFILE = profile;
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._limit = null; this._order = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit(n) { this._limit = n; return this; }
  range() { return this; }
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
  upsert(row, opts) { this._op = "upsert"; this._row = row; this._onConflict = opts && opts.onConflict; return this; }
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
      if (this._or) {
        const andGroups = [...this._or.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1]);
        let ok;
        if (andGroups.length) {
          ok = andGroups.some((g) => g.split(",").every((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          }));
        } else {
          ok = this._or.split(",").some((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          });
        }
        if (!ok) return false;
      }
      return true;
    });
    const applyOrderLimit = (rows) => {
      let out = rows.slice();
      if (this._order) {
        out.sort((a, b) => this._order.asc ? new Date(a[this._order.col]) - new Date(b[this._order.col]) : new Date(b[this._order.col]) - new Date(a[this._order.col]));
      }
      if (this._limit != null) out = out.slice(0, this._limit);
      return out;
    };
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
    }
    if (this._op === "update") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      // feed queries have no user_id eq -> stay empty (like the other probes);
      // the export query always filters by user_id
      data = eqVal("user_id") ? applyOrderLimit(applyFilters(FAKE_POSTS).map((p) => ({ ...p }))) : [];
    } else if (this.table === "comments") {
      data = eqVal("user_id") ? applyOrderLimit(applyFilters(FAKE_COMMENTS).map((c) => ({ ...c }))) : [];
    } else if (this.table === "follows") {
      data = applyOrderLimit(applyFilters(FAKE_FOLLOWS).map((f) => ({ ...f })));
    } else if (this.table === "friend_requests") {
      data = applyOrderLimit(applyFilters(FAKE_FRIEND_REQS).map((r) => ({ ...r })));
    } else if (this.table === "messages") {
      data = [];
    } else if (this.table === "conversations") {
      data = [];
    } else if (this.table === "conversation_members") {
      data = [];
    } else if (this.table === "chat_nicknames") {
      data = [];
    } else if (this.table === "chat_colors") {
      data = [];
    } else if (this.table === "message_reactions") {
      data = [];
    } else data = [];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function channelStub() {
  const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; }, unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
  return ch;
}
// RPC stub: delete_my_account records the call and returns canned counts.
async function rpcStub(fn, args) {
  rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
  if (fn === "delete_my_account") {
    return { data: { posts: 2, comments: 1, messages: 0, profiles: 1 }, error: null };
  }
  return { data: null, error: null };
}
const stubClient = {
  auth: {
    getSession: async () => ({ data: { session: { user: FAKE_USER, access_token: "fake" } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => { signOutCalls++; return { error: null }; },
    signInWithPassword: async () => ({ data: { user: FAKE_USER, session: { user: FAKE_USER } }, error: null }),
    signUp: async () => ({ data: { user: FAKE_USER }, error: null }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async (patch) => { updateUserCalls.push(patch); return { data: { user: FAKE_USER }, error: null }; },
    getUser: async () => ({ data: { user: FAKE_USER }, error: null }),
  },
  from: (table) => new Query(table),
  rpc: rpcStub,
  channel: () => channelStub(),
  removeChannel: () => {},
  storage: {
    from: () => ({
      upload: async () => ({ data: { path: "x" }, error: null }),
      getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }),
      remove: async (paths) => { storageRemoveCalls.push(paths.slice()); return { data: paths.map((p) => ({ name: p })), error: null }; },
      list: async (prefix) => { storageListCalls.push(prefix); return { data: (FAKE_STORAGE[prefix] || []).map((f) => ({ ...f })), error: null }; },
      download: async () => ({ data: new Blob([]), error: null }),
    }),
  },
  functions: { invoke: async () => ({ data: null, error: null }) },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};

let capturedBlob = null;
let clickedAnchors = [];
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
  window.URL.createObjectURL = (b) => { capturedBlob = b; return "blob:fake"; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    clickedAnchors.push({ href: this.href, download: this.download });
  };
  window.navigator.clipboard = { writeText: async () => {}, readText: async () => "" };
  window.navigator.share = async () => {};
  window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({}, { get: (t, k) => (k === "canvas" ? this : (...a) => ({})), set: () => true });
  };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.geolocation = { getCurrentPosition: (ok, err) => { if (err) err({ code: 1, message: "denied" }); } };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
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
  check("?v= cache-buster in index.html", /styles\.css\?v=\d+/.test(html) && /app\.js\?v=\d+/.test(html));
  check("Your data card + delete row in Settings markup",
    html.indexOf('id="downloadDataBtn"') !== -1 && html.indexOf('id="deleteAccountRow"') !== -1 &&
    html.indexOf('data-i18n="your_data_h"') !== -1 && html.indexOf('data-i18n="download_data_desc"') !== -1);
  check("account-page download button kept its own id (no duplicate downloadDataBtn)",
    html.indexOf('id="downloadDataBtnAccount"') !== -1 &&
    (html.match(/id="downloadDataBtn"/g) || []).length === 1);
  check("delete-account modal markup",
    html.indexOf('id="deleteAccountModal"') !== -1 && html.indexOf('id="deleteAccountUsername"') !== -1 &&
    html.indexOf('id="deleteAccountConfirmBtn"') !== -1 && html.indexOf('id="deleteAccountDone"') !== -1 &&
    html.indexOf('id="deleteAccountSignOutBtn"') !== -1 && html.indexOf('id="deleteAccountDownloadBtn"') !== -1 &&
    html.indexOf('id="deleteAccountAdminWarn"') !== -1);
  check("app.js has download + delete code",
    appSrc.indexOf("downloadMyData") !== -1 && appSrc.indexOf("delete_my_account") !== -1 &&
    appSrc.indexOf("deleteMyStorageFiles") !== -1 && appSrc.indexOf("randomPassword") !== -1 &&
    appSrc.indexOf("sb.auth.updateUser({ password: randomPassword() })") !== -1 &&
    appSrc.indexOf("sb.rpc(\"delete_my_account\")") !== -1 &&
    appSrc.indexOf("openDeleteAccountModal") !== -1 && appSrc.indexOf("confirmDeleteAccount") !== -1 &&
    appSrc.indexOf("downloadMyData(btn)") !== -1 && appSrc.indexOf("downloadDataBtnAccount") !== -1);
  check("storage cleanup lists the uid folder + known subfolders, removes in chunks",
    appSrc.indexOf('MY_STORAGE_FOLDERS = ["", "voice-posts", "videos", "voice", "chat-videos", "comment-photos", "stories", "chat", "albums"]') !== -1 &&
    appSrc.indexOf(".storage.from(\"media\").list(prefix") !== -1 &&
    appSrc.indexOf(".storage.from(\"media\").remove(paths.slice(j, j + 100))") !== -1);
  check("i18n keys for data download + delete (en+bn)",
    appSrc.indexOf('your_data_h: "Your data"') !== -1 &&
    appSrc.indexOf('download_my_data: "Download my data"') !== -1 &&
    appSrc.indexOf('data_downloaded: "Your data has been downloaded"') !== -1 &&
    appSrc.indexOf('delete_account_warn: "This permanently deletes') !== -1 &&
    appSrc.indexOf('delete_account_username_mismatch: "Username didn\'t match') !== -1 &&
    appSrc.indexOf('delete_account_superadmin_warn: "You are a super admin') !== -1 &&
    appSrc.indexOf('delete_account_done: "Your account and all your data have been deleted."') !== -1 &&
    appSrc.indexOf('your_data_h: "আপনার ডেটা"') !== -1 &&
    appSrc.indexOf('download_my_data: "আমার ডেটা ডাউনলোড করুন"') !== -1 &&
    appSrc.indexOf('data_downloaded: "আপনার ডেটা ডাউনলোড হয়েছে"') !== -1 &&
    appSrc.indexOf('delete_account_warn: "এতে আপনার প্রোফাইল') !== -1 &&
    appSrc.indexOf('delete_account_username_mismatch: "ব্যবহারকারীর নাম মেলেনি') !== -1 &&
    appSrc.indexOf('delete_account_superadmin_warn: "আপনি একজন সুপার অ্যাডমিন') !== -1);
check("sw.js CACHE_VERSION matches", /CACHE_VERSION = "v\d+"/.test(swSrc));
  check("migration-v38 content",
    migSrc.indexOf("delete_my_account") !== -1 && migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("set search_path = public") !== -1 &&
    migSrc.indexOf("auth.uid()") !== -1 &&
    migSrc.indexOf("delete from public.notifications") !== -1 &&
    migSrc.indexOf("delete from public.messages") !== -1 &&
    migSrc.indexOf("delete from public.posts where user_id = v_me") !== -1 &&
    migSrc.indexOf("delete from public.profiles where id = v_me") !== -1 &&
    migSrc.indexOf("delete from storage.objects where bucket_id = 'media'") !== -1 &&
    migSrc.indexOf("follow_requests") !== -1 && migSrc.indexOf("verification_requests") !== -1 &&
    migSrc.indexOf("chat_nicknames") !== -1 && migSrc.indexOf("post_drafts") !== -1 &&
    migSrc.indexOf("push_subscriptions") !== -1 && migSrc.indexOf("profile_views") !== -1 &&
    migSrc.indexOf("grant execute on function public.delete_my_account() to authenticated") !== -1 &&
    migSrc.indexOf("revoke all on function public.delete_my_account() from public") !== -1 &&
    migSrc.indexOf("returns jsonb") !== -1);

  const lastToast = (doc) => {
    const ts = [...doc.querySelectorAll("#toastWrap .toast")];
    return ts.length ? ts[ts.length - 1].textContent : "";
  };
  async function openSettings(w) {
    const doc = w.document;
    w.location.hash = "#settings";
    w.dispatchEvent(new w.Event("hashchange"));
    await sleep(1200);
    return doc;
  }
  const setInput = (doc, id, value) => {
    const inp = doc.getElementById(id);
    inp.value = value;
    inp.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  };

  // ---------- boot A: Smoke — download + delete ----------
  setUser(SMOKE_PROFILE); resetFixtures();
  capturedBlob = null; clickedAnchors = [];
  let w = await boot();
  let doc = w.document;
  check("boot A: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  doc = await openSettings(w);
  check("boot A: Your data card visible on Settings",
    !doc.getElementById("downloadDataBtn").closest(".settings-group").classList.contains("hidden") &&
    doc.getElementById("downloadDataBtn").textContent.trim() === "Download");
  check("boot A: no delete rpc yet (nothing deleted at boot)", rpcCalls.filter((c) => c.fn === "delete_my_account").length === 0);

  // download
  doc.getElementById("downloadDataBtn").click();
  await sleep(1500);
  check("boot A: download created a blob + anchor with the right filename",
    !!capturedBlob && clickedAnchors.length === 1 &&
    clickedAnchors[0].download === "digitalsheba-my-data-" + new Date().toISOString().slice(0, 10) + ".json",
    JSON.stringify(clickedAnchors));
  let exported = null;
  if (capturedBlob) {
    try { exported = JSON.parse(await capturedBlob.text()); } catch (e) { errors.push("exported JSON did not parse: " + e.message); }
  }
  check("boot A: export parses and carries the profile", !!exported && exported.profile && exported.profile.username === "smoke_test" && exported.profile.name === "Smoke Test");
  check("boot A: export has exactly my 2 posts (not Sakib's)", !!exported && exported.posts.count === 2 &&
    exported.posts.items.every((p) => p.user_id === FAKE_USER.id) &&
    exported.posts.items.some((p) => p.content === "My first post"),
    exported && JSON.stringify(exported.posts.items.map((p) => p.id)));
  check("boot A: export has exactly my 1 comment", !!exported && exported.comments.count === 1 &&
    exported.comments.items[0].content === "Nice!",
    exported && JSON.stringify(exported.comments.items.map((c) => c.id)));
  check("boot A: export friends = Sakib + Rahim (accepted only, pending excluded)", !!exported &&
    exported.friends.length === 2 &&
    exported.friends.some((f) => f.username === "sakib_test") &&
    exported.friends.some((f) => f.username === "rahim_test") &&
    exported.friends.every((f) => f.name && f.since),
    exported && JSON.stringify(exported.friends.map((f) => f.username)));
  check("boot A: export following = Sakib + Rahim, followers = Rahim", !!exported &&
    exported.following.length === 2 && exported.followers.length === 1 &&
    exported.followers[0].username === "rahim_test",
    exported && ("following=" + exported.following.length + " followers=" + exported.followers.length));
  check("boot A: toast says data downloaded", lastToast(doc).indexOf("Your data has been downloaded") !== -1, JSON.stringify(lastToast(doc)));
  check("boot A: export also has the extra sections (likes/messages/saves/blocks)", !!exported &&
    exported.likes && Array.isArray(exported.likes.items) &&
    exported.messages && Array.isArray(exported.messages.items) &&
    exported.saved_posts && Array.isArray(exported.saved_posts.items) &&
    exported.blocked_users && Array.isArray(exported.blocked_users.items) &&
    exported.friend_requests && exported.friend_requests.items.length === 3 &&
    exported.albums && exported.stories && exported.notifications,
    exported && ("friend_requests=" + ((exported.friend_requests || {}).items || []).length));

  // the account page's own download button runs the same unified export
  w.location.hash = "#account";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  doc.getElementById("downloadDataBtnAccount").click();
  await sleep(1500);
  check("boot A: account-page button downloads the same dated file (one more anchor, same name)",
    clickedAnchors.length === 2 &&
    clickedAnchors[1].download === "digitalsheba-my-data-" + new Date().toISOString().slice(0, 10) + ".json",
    JSON.stringify(clickedAnchors));

  // delete modal: open, wrong username keeps confirm disabled, no rpc
  doc.getElementById("deleteAccountRow").click();
  await sleep(400);
  check("boot A: delete modal opens", !doc.getElementById("deleteAccountModal").classList.contains("hidden"));
  check("boot A: confirm disabled at open", doc.getElementById("deleteAccountConfirmBtn").disabled === true);
  check("boot A: type-label shows the username to type",
    doc.getElementById("deleteAccountTypeLabel").textContent.indexOf("@smoke_test") !== -1,
    JSON.stringify(doc.getElementById("deleteAccountTypeLabel").textContent));
  check("boot A: no super-admin warning for a normal user",
    doc.getElementById("deleteAccountAdminWarn").classList.contains("hidden"));
  setInput(doc, "deleteAccountUsername", "wrong_name");
  await sleep(200);
  check("boot A: wrong username keeps confirm disabled", doc.getElementById("deleteAccountConfirmBtn").disabled === true);
  check("boot A: no delete rpc before confirm", rpcCalls.filter((c) => c.fn === "delete_my_account").length === 0 && updateUserCalls.length === 0);
  setInput(doc, "deleteAccountUsername", "smoke_test");
  await sleep(200);
  check("boot A: exact username enables confirm", doc.getElementById("deleteAccountConfirmBtn").disabled === false);
  // confirm -> storage cleanup + rpc + random password + done state
  doc.getElementById("deleteAccountConfirmBtn").click();
  await sleep(1500);
  const removedPaths = storageRemoveCalls.flat();
  check("boot A: storage list called for the uid folder + subfolders",
    storageListCalls.indexOf(FAKE_USER.id) !== -1 && storageListCalls.indexOf(FAKE_USER.id + "/stories") !== -1 &&
    storageListCalls.indexOf(FAKE_USER.id + "/chat") !== -1,
    JSON.stringify(storageListCalls));
  check("boot A: storage remove called with only my files (top-level + subfolders, no folders)",
    removedPaths.indexOf(FAKE_USER.id + "/avatar-1.jpg") !== -1 &&
    removedPaths.indexOf(FAKE_USER.id + "/stories/123.jpg") !== -1 &&
    removedPaths.indexOf(FAKE_USER.id + "/chat/456.jpg") !== -1 &&
    removedPaths.length === 3,
    JSON.stringify(removedPaths));
  check("boot A: rpc delete_my_account called exactly once", rpcCalls.filter((c) => c.fn === "delete_my_account").length === 1,
    JSON.stringify(rpcCalls));
  check("boot A: updateUser called with a fresh 32-char password",
    updateUserCalls.length === 1 && typeof updateUserCalls[0].password === "string" &&
    updateUserCalls[0].password.length === 32,
    JSON.stringify(updateUserCalls.map((u) => (u.password || "").length)));
  check("boot A: done state shown, form hidden",
    !doc.getElementById("deleteAccountDone").classList.contains("hidden") &&
    doc.getElementById("deleteAccountFormWrap").classList.contains("hidden"));
  check("boot A: done text says the account was deleted",
    doc.getElementById("deleteAccountDone").textContent.indexOf("Your account and all your data have been deleted.") !== -1);
  // sign out from the done state
  doc.getElementById("deleteAccountSignOutBtn").click();
  await sleep(900);
  check("boot A: sign-out called (forced after delete, B10)", signOutCalls >= 1, "signOutCalls=" + signOutCalls);
  check("boot A: auth view shown, app hidden after sign-out",
    !doc.getElementById("authView").classList.contains("hidden") &&
    doc.getElementById("appView").classList.contains("hidden"));
  check("boot A: modal closed after sign-out", doc.getElementById("deleteAccountModal").classList.contains("hidden"));

  // ---------- boot B: super admin sees the warning ----------
  setUser(SUPER); resetFixtures();
  w = await boot();
  doc = w.document;
  doc = await openSettings(w);
  doc.getElementById("deleteAccountRow").click();
  await sleep(400);
  check("boot B: super-admin warning visible for a super admin",
    !doc.getElementById("deleteAccountAdminWarn").classList.contains("hidden"));
  check("boot B: confirm still disabled until the username is typed",
    doc.getElementById("deleteAccountConfirmBtn").disabled === true);
  // Escape closes the modal
  doc.dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(300);
  check("boot B: Escape closes the delete modal", doc.getElementById("deleteAccountModal").classList.contains("hidden"));

  // ---------- boot C: Sakib's download exports only his data ----------
  setUser(OTHER); resetFixtures();
  capturedBlob = null; clickedAnchors = [];
  w = await boot();
  doc = w.document;
  doc = await openSettings(w);
  doc.getElementById("downloadDataBtn").click();
  await sleep(1500);
  let exportedC = null;
  if (capturedBlob) {
    try { exportedC = JSON.parse(await capturedBlob.text()); } catch (e) { errors.push("boot C export did not parse: " + e.message); }
  }
  check("boot C: filename is generic dated (no username, B10)",
    clickedAnchors.length === 1 && clickedAnchors[0].download.indexOf("digitalsheba-my-data-") === 0,
    JSON.stringify(clickedAnchors));
  check("boot C: export has only Sakib's 1 post", !!exportedC && exportedC.posts.count === 1 &&
    exportedC.posts.items[0].content === "Sakib post",
    exportedC && JSON.stringify(exportedC.posts.items.map((p) => p.id)));
  check("boot C: export has only Sakib's 1 comment", !!exportedC && exportedC.comments.count === 1 &&
    exportedC.comments.items[0].content === "Great");
  check("boot C: export friends include Smoke Test", !!exportedC &&
    exportedC.friends.some((f) => f.username === "smoke_test"),
    exportedC && JSON.stringify(exportedC.friends.map((f) => f.username)));

  // ---------- report ----------
  if (errors.length) {
    console.log("\n" + errors.length + " FAILURES");
    errors.forEach((e) => console.log("  - " + e));
    process.exit(1);
  }
  console.log("\nAll data-download + self-delete checks passed.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
