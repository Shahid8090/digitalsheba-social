#!/usr/bin/env node
/* P4 probe: saved collections — behavioural via jsdom + static migration v62. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(DIR, "migration-v62.sql"), "utf8");
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + String(e && e.message || e)));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const now = Date.now();
function mkPost(id, content, ago) {
  return { id, user_id: PEER.id, content, image_url: null, video_url: null, audio_url: null,
    visibility: "public", status: "published", is_pinned: false, is_edited: false,
    profiles: { ...PEER }, likes: [], created_at: new Date(now - ago).toISOString() };
}
const DB = {
  profiles: [{ ...ME }, { ...PEER }],
  posts: [mkPost("p1", "recipe post alpha", 3000), mkPost("p2", "funny post beta", 2000), mkPost("p3", "unsaved post gamma", 1000)],
  saves: [
    { user_id: ME.id, post_id: "p1", created_at: new Date(now - 2500).toISOString() },
    { user_id: ME.id, post_id: "p2", created_at: new Date(now - 1500).toISOString() },
  ],
  saved_collections: [
    { id: "c1", user_id: ME.id, name: "Recipes", created_at: new Date(now - 9000).toISOString() },
  ],
  saved_collection_items: [
    { collection_id: "c1", post_id: "p1", user_id: ME.id, created_at: new Date(now - 8000).toISOString() },
  ],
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
  // static: migration v62
  check("migration collections table", mig.includes("create table if not exists public.saved_collections"));
  check("migration items table", mig.includes("create table if not exists public.saved_collection_items"));
  check("migration own-only RLS", mig.includes('"saved_collections_select_own"') && mig.includes('"saved_collection_items_insert_own"') && !mig.includes("is_admin"));
  check("migration name unique per user (ci)", mig.includes("lower(btrim(name))"));
  check("migration item needs saved post", mig.includes("post must be saved before adding to a collection"));
  check("migration unsave cleanup trigger", mig.includes("trg_saves_cleanup_collections"));
  check("migration cascade on profile/post", (mig.match(/on delete cascade/g) || []).length >= 4);
  check("client picker + editor", appSrc.includes("function openCollectionPicker") && appSrc.includes("function openCollectionEditor") &&
    html.includes('id="collectionPickerModal"') && html.includes('id="collectionModal"'));
  check("client post-menu entry", appSrc.includes('data-collection-menu'));
  check("data download includes collections", appSrc.includes('saved_collections: await section(byUser("saved_collections"))'));
  check("i18n en+bn", (appSrc.match(/new_collection:/g) || []).length >= 2 && (appSrc.match(/add_to_collection:/g) || []).length >= 2);
  check("no leftover junk helpers", !appSrc.includes("window.loadCollections"));
  check("picker create-new + auto-save paths", appSrc.includes("collectionPickerCreateBtn") && (appSrc.match(/ensureSavedForCollection\(p\)/g) || []).length >= 2);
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

  // saved page: both saved posts + Recipes chip with count 1
  window.location.hash = "#saved";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(900);
  const savedText = () => doc.getElementById("savedList").textContent;
  check("saved page shows both posts", savedText().includes("recipe post alpha") && savedText().includes("funny post beta"), savedText().slice(0, 200));
  const chip = doc.querySelector('[data-collection-chip="c1"]');
  check("collection chip with count", !!chip && chip.textContent.includes("Recipes") && chip.textContent.includes("1"), chip && chip.textContent);

  // filter to Recipes: only p1
  chip.click();
  await sleep(900);
  check("filter shows only collection post", savedText().includes("recipe post alpha") && !savedText().includes("funny post beta"));
  check("collection actions bar visible", !doc.getElementById("collectionActions").classList.contains("hidden") &&
    doc.getElementById("collectionActionsName").textContent === "Recipes");

  // create new collection from saved page
  doc.getElementById("newCollectionBtn").click();
  await sleep(200);
  check("editor opens", !doc.getElementById("collectionModal").classList.contains("hidden"));
  doc.getElementById("collectionNameInput").value = "Funny";
  doc.getElementById("collectionForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  const funny = DB.saved_collections.find((c) => c.name === "Funny");
  check("collection created in DB", !!funny && funny.user_id === ME.id, JSON.stringify(DB.saved_collections));
  check("editor closed", doc.getElementById("collectionModal").classList.contains("hidden"));

  // duplicate name rejected client-side
  doc.getElementById("newCollectionBtn").click();
  await sleep(200);
  doc.getElementById("collectionNameInput").value = "funny";
  doc.getElementById("collectionForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(400);
  check("duplicate name rejected", DB.saved_collections.filter((c) => c.name.toLowerCase() === "funny").length === 1);
  doc.getElementById("collectionCancelBtn").click();
  await sleep(200);

  // back to All, open picker from p2 menu, add p2 to Funny
  const allChip = [...doc.querySelectorAll(".collection-chip")].find((b) => b.textContent.includes("All saved"));
  allChip.click();
  await sleep(900);
  const card2 = doc.querySelector('[data-post-id="p2"]');
  check("p2 card back in All", !!card2);
  const menuItem = card2.querySelector("[data-collection-menu]");
  check("post menu has Add to collection", !!menuItem && menuItem.textContent.includes("Add to collection"));
  menuItem.click();
  await sleep(700);
  check("picker opens", !doc.getElementById("collectionPickerModal").classList.contains("hidden"));
  const funnyBtn = doc.querySelector('[data-collection-toggle="' + funny.id + '"]');
  check("picker lists Funny as Add", !!funnyBtn && funnyBtn.textContent.includes("Add"));
  funnyBtn.click();
  await sleep(900);
  check("item added in DB", DB.saved_collection_items.some((x) => x.collection_id === funny.id && x.post_id === "p2" && x.user_id === ME.id));
  const funnyBtn2 = doc.querySelector('[data-collection-toggle="' + funny.id + '"]');
  check("picker now shows In this collection", !!funnyBtn2 && funnyBtn2.textContent.includes("In this collection"));
  // toggle off again
  funnyBtn2.click();
  await sleep(900);
  check("item removed in DB", !DB.saved_collection_items.some((x) => x.collection_id === funny.id && x.post_id === "p2"));
  doc.getElementById("collectionPickerCloseBtn").click();
  await sleep(200);

  // rename Recipes -> Khabar via actions bar
  doc.querySelector('[data-collection-chip="c1"]').click();
  await sleep(900);
  doc.getElementById("collectionRenameBtn").click();
  await sleep(200);
  check("rename editor prefilled", doc.getElementById("collectionNameInput").value === "Recipes");
  doc.getElementById("collectionNameInput").value = "Khabar";
  doc.getElementById("collectionForm").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(900);
  check("renamed in DB", DB.saved_collections.find((c) => c.id === "c1").name === "Khabar");

  // delete Khabar: collection gone, saved post stays
  doc.getElementById("collectionDeleteBtn").click();
  await sleep(900);
  check("collection deleted", !DB.saved_collections.some((c) => c.id === "c1"));
  check("items cascaded", !DB.saved_collection_items.some((x) => x.collection_id === "c1"));
  check("saved post itself stays", DB.saves.some((s) => s.post_id === "p1") && savedText().includes("recipe post alpha"));

  console.log("--- unique errors (" + errors.length + ") ---");
  [...new Set(errors.map((e) => String(e).split("\n")[0].slice(0, 220)))].forEach((e) => console.log(" * " + e));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
