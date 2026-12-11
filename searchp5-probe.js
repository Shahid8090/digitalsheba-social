#!/usr/bin/env node
/* P5 probe: search upgrades — recent searches, live suggestions, trending hashtags. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + String(e && e.message || e)));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_hasan", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const BANNED = { id: "33333333-4444-5555-6666-777777777777", name: "Sakib Banned", username: "sakib_banned", avatar_url: null, is_banned: true, created_at: new Date().toISOString() };
const now = Date.now();
function mkPost(id, content, extra) {
  return Object.assign({ id, user_id: PEER.id, content, image_url: null, video_url: null, audio_url: null,
    visibility: "public", status: "published", group_id: null, page_id: null,
    is_pinned: false, is_edited: false, profiles: { ...PEER }, likes: [],
    created_at: new Date(now - 3600000).toISOString() }, extra || {});
}
const DB = {
  profiles: [{ ...ME }, { ...PEER }, { ...BANNED }],
  posts: [
    mkPost("p1", "hello #Dhaka #food"),
    mkPost("p2", "again #dhaka day"),
    mkPost("p3", "private group #secrettag", { group_id: "g1" }),
    mkPost("p4", "only me #privatetag", { visibility: "only_me" }),
  ],
  groups: [{ id: "g1", name: "Sakib Group", privacy: "public", created_by: PEER.id, created_at: new Date(now).toISOString() }],
  pages: [{ id: "pg1", name: "Sakib Page", category: "Community", avatar_url: null, created_by: PEER.id, created_at: new Date(now).toISOString() }],
};
let seq = 100;
class Query {
  constructor(table) { this.table = table; this._f = []; this._in = null; this._neq = []; this._op = null; this._row = null; this._single = false; this._limit = null; this._order = null; }
  select() { return this; }
  eq(c, v) { this._f.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(c, v) { this._in = { col: c, vals: v }; return this; }
  order(c, o) { this._order = { col: c, asc: !o || o.ascending !== false }; return this; }
  limit(n) { this._limit = n; return this; }
  range() { return this; }
  gt() { return this; } lt() { return this; } gte() { return this; } lte() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { this._op = "insert"; this._row = row; return this; }
  update(row) { this._op = "update"; this._row = row; return this; }
  delete() { this._op = "delete"; return this; }
  upsert(row) { this._op = "upsert"; this._row = row; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  rows() { return DB[this.table] || (DB[this.table] = []); }
  apply(rows) {
    return rows.filter((r) => {
      for (const [c, v] of this._f) if (r[c] !== v) return false;
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      if (this._in && this._in.vals.indexOf(r[this._in.col]) === -1) return false;
      return true;
    });
  }
  then(res) {
    let data = [];
    if (this._op === "insert" || this._op === "upsert") {
      const row = { id: "new" + (seq++), created_at: new Date().toISOString(), ...this._row };
      this.rows().push(row);
      data = [row];
    } else if (this._op === "update") {
      data = this.apply(this.rows());
      data.forEach((x) => Object.assign(x, this._row));
    } else if (this._op === "delete") {
      data = this.apply(this.rows());
      DB[this.table] = this.rows().filter((x) => data.indexOf(x) === -1);
      // migration v62 trigger: unsave cleans collection items
      if (this.table === "saves") {
        data.forEach((s) => {
          DB.saved_collection_items = DB.saved_collection_items.filter(
            (x) => !(x.user_id === s.user_id && x.post_id === s.post_id));
        });
      }
      if (this.table === "saved_collections") {
        data.forEach((c) => {
          DB.saved_collection_items = DB.saved_collection_items.filter((x) => x.collection_id !== c.id);
        });
      }
    } else {
      data = this.apply(this.rows()).map((r) => ({ ...r }));
      if (this._order) {
        const c = this._order.col, asc = this._order.asc;
        data.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
      }
      if (this._limit) data = data.slice(0, this._limit);
      if (this._single) data = data[0] || null;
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
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1", currentAuthenticationMethods: [] }, error: null }),
      listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
    },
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
  check("client recent+suggest+trending", appSrc.includes("function getRecentSearches") &&
    appSrc.includes("function showSearchSuggest") && appSrc.includes("function getTrendingHashtags"));
  check("recent key per account", appSrc.includes('"ds_recent_searches_" + state.me.id'));
  check("trending excludes group posts", appSrc.includes("if (post.group_id) return"));
  check("css suggest", css.includes(".search-suggest {"));
  check("i18n en+bn", (appSrc.match(/recent_searches:/g) || []).length >= 2 &&
    (appSrc.match(/trending_hashtags:/g) || []).length >= 2);
  const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("version bumped", !!v && html.includes("styles.css?v=" + v));
  check("google verification intact", html.includes("google-site-verification"));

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

  const gs = doc.getElementById("globalSearch");
  // focus empty -> trending hashtags, no group/private tags
  gs.dispatchEvent(new window.Event("focus"));
  await sleep(700);
  let box = doc.getElementById("searchSuggest");
  check("trending shown on focus", !!box && box.textContent.includes("Trending hashtags") && box.textContent.includes("#dhaka"), box && box.innerHTML.slice(0, 500));
  check("trending count 2 for dhaka", !!box && /#dhaka\s*2 posts/.test(box.textContent.replace(/\s+/g, " ")), box && box.textContent);
  check("group/private tags excluded", !!box && !box.textContent.includes("secrettag") && !box.textContent.includes("privatetag"));

  // type -> live suggestions: search row, person (not banned), group, page
  gs.value = "sak";
  gs.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(800);
  box = doc.getElementById("searchSuggest");
  check("live suggestions", !!box && box.textContent.includes('Search for "sak"') &&
    box.textContent.includes("Sakib Hasan") && box.textContent.includes("Sakib Group") &&
    box.textContent.includes("Sakib Page"), box && box.textContent.slice(0, 300));
  check("banned excluded from suggestions", !!box && !box.textContent.includes("Sakib Banned"));
  check("username hidden in suggestions", !!box && !box.textContent.includes("sakib_hasan"));

  // Enter runs search + records recent
  gs.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await sleep(900);
  const recents = JSON.parse(window.localStorage.getItem("ds_recent_searches_" + ME.id) || "[]");
  check("recent recorded", recents[0] === "sak", JSON.stringify(recents));
  check("search page shown", !doc.getElementById("page-people").classList.contains("hidden"));

  // clear + focus people search -> recent + trending
  const ps = doc.getElementById("peopleSearch");
  ps.value = ""; gs.value = "";
  ps.dispatchEvent(new window.Event("focus"));
  await sleep(700);
  box = doc.getElementById("searchSuggest");
  check("recent shown", !!box && box.textContent.includes("Recent searches") && box.textContent.includes("sak"), box && box.innerHTML.slice(0, 500));

  // remove the recent entry
  const rm = box.querySelector(".search-suggest-remove");
  check("remove button exists", !!rm);
  rm.dispatchEvent(new window.Event("mousedown", { bubbles: true, cancelable: true }));
  await sleep(500);
  const recents2 = JSON.parse(window.localStorage.getItem("ds_recent_searches_" + ME.id) || "[]");
  check("recent removed", recents2.length === 0, JSON.stringify(recents2));

  // hashtag suggestion click records + navigates
  ps.value = "dha";
  ps.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(900);
  box = doc.getElementById("searchSuggest");
  const tagRow = box && [...box.querySelectorAll(".search-suggest-item")].find((b) => b.textContent.includes("#dhaka"));
  check("hashtag live suggestion", !!tagRow, box && box.innerHTML.slice(0, 500));
  if (tagRow) {
    tagRow.dispatchEvent(new window.Event("mousedown", { bubbles: true, cancelable: true }));
    await sleep(900);
    const recents3 = JSON.parse(window.localStorage.getItem("ds_recent_searches_" + ME.id) || "[]");
    check("hashtag click recorded", recents3[0] === "#dhaka", JSON.stringify(recents3));
    check("hashtag page shown", !doc.getElementById("page-hashtag").classList.contains("hidden"));
  }

  if (errors.length) { console.log("ERRORS:\n" + errors.join("\n")); process.exit(1); }
  console.log("searchp5-probe PASS");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
