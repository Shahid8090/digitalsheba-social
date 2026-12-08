#!/usr/bin/env node
/* DigitalSheba smoke harness — loads index.html + config.js + app.js in jsdom
 * with a stubbed Supabase client, boots as a logged-in user, then visits
 * every page (hash routing + [data-nav] clicks) and reports any uncaught
 * ReferenceError/TypeError or other window error.
 * Usage: node smoke-test.js [dir]   (default: dir of this script)
 * NOTE: reads config.js locally (contains the anon key) — never prints it.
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
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };

// ---- chainable Supabase query stub ----
class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; }
  select() { return this; }
  eq() { return this; } neq() { return this; } in() { return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert() { return this; } update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }];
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

  // ---- browser API stubs jsdom lacks ----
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
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  // ---- boot the app ----
  window.eval(configSrc); // sets window.APP_CONFIG (contains anon key — never printed)
  window.eval(appSrc);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(1500);

  const results = [];
  function snapshot(tag) {
    results.push({ tag, errors: errors.length, appVisible: !window.document.getElementById("appView").classList.contains("hidden") });
  }
  snapshot("boot");

  // ---- visit every page via hash routing ----
  const routes = ["feed", "post/p1", "profile/" + FAKE_USER.id, "people", "people/requests", "people/friends", "people/suggest",
    "notifications", "messages", "settings", "menu", "saved", "memories", "help",
    "legal/terms", "legal/privacy", "legal/standards", "activity", "blocks", "account", "security", "gallery", "reels", "watch", "composer", "hashtag/Dhaka", "explore", "events", "event/e1", "pages", "page/p1"];
  for (const r of routes) {
    const before = errors.length;
    window.location.hash = "#" + r;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(350);
    const pageEl = window.document.getElementById("page-" + r.split("/")[0]);
    const visible = pageEl ? !pageEl.classList.contains("hidden") : null;
    results.push({ tag: "route:" + r, errors: errors.length - before, pageVisible: visible });
  }

  // ---- click every [data-nav] button ----
  const navBtns = [...window.document.querySelectorAll("[data-nav]")];
  let clickErrs = 0;
  for (const b of navBtns) {
    const before = errors.length;
    try { b.click(); } catch (e) { errors.push("click throw " + b.getAttribute("data-nav") + ": " + e.message); }
    await sleep(120);
    clickErrs += errors.length - before;
  }
  results.push({ tag: "data-nav clicks (" + navBtns.length + " buttons)", errors: clickErrs });

  // ---- composer / create-menu probes ----
  try {
    const qpb = window.document.getElementById("quickPostBtn");
    if (qpb) { qpb.click(); await sleep(200); }
    for (const b of [...window.document.querySelectorAll("#createMenu [data-create]")]) { b.click(); await sleep(250); }
    const pill = window.document.getElementById("composerPill") || window.document.querySelector("[data-open-composer]");
    if (pill) { pill.click(); await sleep(250); }
  } catch (e) { errors.push("composer probe: " + e.message); }
  results.push({ tag: "composer probes", errors: errors.length });

  // ---- notifications filter-tab probe (Watch + notif tabs are this run's features) ----
  try {
    window.location.hash = "#notifications";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(400);
    const unreadBtn = window.document.querySelector('#notifTabs [data-ntab="unread"]');
    const allBtn = window.document.querySelector('#notifTabs [data-ntab="all"]');
    if (!unreadBtn || !allBtn) throw new Error("notif tab buttons missing");
    unreadBtn.click(); await sleep(150);
    const h = window.document.querySelector("#notifEmpty h3");
    if (!h || h.textContent !== "No unread notifications") throw new Error("unread tab empty text wrong: " + (h && h.textContent));
    if (!unreadBtn.classList.contains("active")) throw new Error("unread tab did not become active");
    allBtn.click(); await sleep(150);
    if (!allBtn.classList.contains("active")) throw new Error("all tab did not become active");
    const watchBtn = window.document.querySelector('[data-nav="watch"]');
    if (!watchBtn) throw new Error("watch nav button missing");
    watchBtn.click(); await sleep(400);
    if (window.document.getElementById("page-watch").classList.contains("hidden")) throw new Error("watch page did not open");
  } catch (e) { errors.push("feature probe: " + e.message); }
  results.push({ tag: "feature probes (notif tabs + watch)", errors: errors.length });

  // ---- profile About tab probe ----
  try {
    window.location.hash = "#profile/" + FAKE_USER.id;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    const aboutTab = window.document.querySelector('#profTabs [data-ptab-view="about"]');
    if (!aboutTab) throw new Error("about tab button missing");
    aboutTab.click(); await sleep(150);
    if (window.document.getElementById("profViewAbout").classList.contains("hidden")) throw new Error("about view did not open");
    const aboutRows = window.document.querySelectorAll("#aboutRows .info-row");
    if (aboutRows.length < 5) throw new Error("about rows too few: " + aboutRows.length);
    const editBtn = window.document.getElementById("aboutEditBtn");
    if (!editBtn || editBtn.classList.contains("hidden")) throw new Error("about Edit button missing on own profile");
    editBtn.click(); await sleep(150);
    if (window.document.getElementById("editModal").classList.contains("hidden")) throw new Error("edit modal did not open from About");
    window.document.getElementById("editCancelBtn").click(); await sleep(150);
  } catch (e) { errors.push("about probe: " + e.message); }
  results.push({ tag: "feature probes (profile about)", errors: errors.length });

  // ---- profile Viewers tab probe (batch-2 item 4) ----
  try {
    window.location.hash = "#profile/" + FAKE_USER.id;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    const vTab = window.document.querySelector('#profTabs [data-ptab-view="viewers"]');
    if (!vTab) throw new Error("viewers tab button missing");
    if (vTab.classList.contains("hidden")) throw new Error("viewers tab hidden on own profile");
    vTab.click(); await sleep(400);
    if (window.document.getElementById("profViewViewers").classList.contains("hidden")) throw new Error("viewers view did not open");
    const vEmpty = window.document.getElementById("profileViewersEmpty");
    if (vEmpty.classList.contains("hidden")) throw new Error("viewers empty state should show with no stub rows");
    const vSum = window.document.getElementById("viewersSummary").textContent;
    if (vSum.indexOf("0 views") === -1) throw new Error("viewers summary wrong with no stub rows: " + vSum);
  } catch (e) { errors.push("viewers probe: " + e.message); }
  results.push({ tag: "feature probes (profile viewers)", errors: errors.length });

  // ---- Explore page probe (batch-2 item 6) — stub returns no posts ----
  try {
    window.location.hash = "#explore";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-explore").classList.contains("hidden")) throw new Error("explore page did not open");
    const exEmpty = window.document.getElementById("exploreEmpty");
    if (exEmpty.classList.contains("hidden")) throw new Error("explore empty state should show with no stub posts");
    const exCount = window.document.getElementById("exploreCount").textContent;
    if (exCount.indexOf("0 trending posts") === -1) throw new Error("explore count wrong with no stub posts: " + exCount);
    const exPhotosEmpty = window.document.getElementById("explorePhotosEmpty");
    if (exPhotosEmpty.classList.contains("hidden")) throw new Error("explore no-photos state should show with no stub posts");
    const exBtn = window.document.querySelector('[data-nav="explore"]');
    if (!exBtn) throw new Error("explore nav button missing");
  } catch (e) { errors.push("explore probe: " + e.message); }
  results.push({ tag: "feature probes (explore)", errors: errors.length });

  // ---- Events page probe (batch-2 item 7) — stub returns no events ----
  try {
    window.location.hash = "#events";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-events").classList.contains("hidden")) throw new Error("events page did not open");
    const evEmpty = window.document.getElementById("upcomingEventsEmpty");
    if (evEmpty.classList.contains("hidden")) throw new Error("upcoming empty state should show with no stub events");
    const pastEmpty = window.document.getElementById("pastEventsEmpty");
    if (pastEmpty.classList.contains("hidden")) throw new Error("past empty state should show with no stub events");
    const evBtn = window.document.querySelector('[data-nav="events"]');
    if (!evBtn) throw new Error("events nav button missing");
    const createBtn = window.document.getElementById("createEventBtn");
    if (!createBtn) throw new Error("create event button missing");
    createBtn.click(); await sleep(150);
    if (window.document.getElementById("eventCreateForm").classList.contains("hidden")) throw new Error("event create form did not open");
    window.document.getElementById("eventCreateCancel").click(); await sleep(150);
    if (!window.document.getElementById("eventCreateForm").classList.contains("hidden")) throw new Error("event create form did not close on cancel");
  } catch (e) { errors.push("events probe: " + e.message); }
  results.push({ tag: "feature probes (events)", errors: errors.length });

  // ---- Group chat probe (batch-2 item 8) — stub returns no chats ----
  try {
    window.location.hash = "#messages";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-messages").classList.contains("hidden")) throw new Error("messages page did not open");
    const convEmpty = window.document.getElementById("convEmpty");
    if (convEmpty.classList.contains("hidden")) throw new Error("conv empty state should show with no stub chats");
    const ngBtn = window.document.getElementById("newGroupBtn");
    if (!ngBtn) throw new Error("new group button missing");
    ngBtn.click(); await sleep(300);
    if (window.document.getElementById("newGroupModal").classList.contains("hidden")) throw new Error("new group modal did not open");
    const ngEmpty = window.document.getElementById("newGroupEmpty");
    if (ngEmpty.classList.contains("hidden")) throw new Error("new group empty state should show with no stub friends");
    window.document.getElementById("newGroupCancelBtn").click(); await sleep(150);
    if (!window.document.getElementById("newGroupModal").classList.contains("hidden")) throw new Error("new group modal did not close on cancel");
  } catch (e) { errors.push("group chat probe: " + e.message); }
  results.push({ tag: "feature probes (group chat)", errors: errors.length });

  // ---- Pages probe (batch-2 item 11) — stub returns no pages ----
  try {
    window.location.hash = "#pages";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-pages").classList.contains("hidden")) throw new Error("pages page did not open");
    const myEmpty = window.document.getElementById("myPagesEmpty");
    if (myEmpty.classList.contains("hidden")) throw new Error("my pages empty state should show with no stub pages");
    const allEmpty = window.document.getElementById("allPagesEmpty");
    if (allEmpty.classList.contains("hidden")) throw new Error("discover empty state should show with no stub pages");
    const pgBtn = window.document.querySelector('[data-nav="pages"]');
    if (!pgBtn) throw new Error("pages nav button missing");
    const createBtn = window.document.getElementById("createPageBtn");
    if (!createBtn) throw new Error("create page button missing");
    createBtn.click(); await sleep(150);
    if (window.document.getElementById("pageCreateForm").classList.contains("hidden")) throw new Error("page create form did not open");
    window.document.getElementById("pageCreateCancel").click(); await sleep(150);
    if (!window.document.getElementById("pageCreateForm").classList.contains("hidden")) throw new Error("page create form did not close on cancel");
    // single page route with no stub page: the not-found path must toast and
    // send the user back to the pages list (no crash, no stuck page)
    window.location.hash = "#page/p1";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-pages").classList.contains("hidden")) throw new Error("missing page should fall back to the pages list");
  } catch (e) { errors.push("pages probe: " + e.message); }
  results.push({ tag: "feature probes (pages)", errors: errors.length });

  // ---- Feed + posts probe (batch-2 item 12) — stub returns no posts ----
  try {
    window.location.hash = "#feed";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-feed").classList.contains("hidden")) throw new Error("feed page did not open");
    const tabs = window.document.querySelectorAll("#feedTabs [data-ftab]");
    if (tabs.length !== 5) throw new Error("expected 5 feed tabs, got " + tabs.length);
    const activeTab = window.document.querySelector('#feedTabs [data-ftab="following"]');
    if (!activeTab || !activeTab.classList.contains("active")) throw new Error("following tab should be active by default");
    // every tab switches without error; with no stub posts the empty state shows
    for (const t of ["home", "friends", "trending", "saved"]) {
      window.document.querySelector('#feedTabs [data-ftab="' + t + '"]').click();
      await sleep(400);
      if (!window.document.querySelector('#feedTabs [data-ftab="' + t + '"]').classList.contains("active")) throw new Error(t + " tab did not become active");
      if (window.document.getElementById("feedEmpty").classList.contains("hidden")) throw new Error("feed empty state should show with no stub posts (" + t + ")");
    }
    if (!window.document.getElementById("feedMoreWrap").classList.contains("hidden")) throw new Error("load-more should be hidden with no posts");
    window.document.querySelector('#feedTabs [data-ftab="following"]').click();
    await sleep(400);
    // composer: photo input accepts multiple files; thumbs container exists
    const photoInput = window.document.getElementById("ncPhotoFile");
    if (!photoInput || !photoInput.hasAttribute("multiple")) throw new Error("composer photo input must accept multiple files");
    if (!window.document.getElementById("ncPhotoThumbs")) throw new Error("composer photo thumbs container missing");
    // lightbox gallery controls exist (hidden until a multi-photo opens)
    if (!window.document.getElementById("lightboxPrev") || !window.document.getElementById("lightboxNext") || !window.document.getElementById("lightboxCount")) throw new Error("lightbox gallery controls missing");
  } catch (e) { errors.push("feed posts probe: " + e.message); }
  results.push({ tag: "feature probes (feed + posts)", errors: errors.length });

  // ---- Stories probe (batch-2 item 13) — stub returns no stories, so the
  // row shows only the create card; the composer modal must open on file
  // pick and close on cancel without uploading anything ----
  try {
    window.location.hash = "#feed";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (!window.document.getElementById("storiesRow")) throw new Error("stories row missing");
    const createCard = window.document.querySelector("#storiesRow .story-card-create");
    if (!createCard) throw new Error("story create card missing with no stub stories");
    const modal = window.document.getElementById("storyComposerModal");
    if (!modal) throw new Error("story composer modal missing");
    if (!modal.classList.contains("hidden")) throw new Error("story composer modal should start hidden");
    const audSel = window.document.getElementById("storyComposerAudience");
    if (!audSel || audSel.options.length !== 3) throw new Error("story audience select must have 3 options");
    const fileInput = window.document.getElementById("storyFile");
    const file = new window.File(["x"], "story.jpg", { type: "image/jpeg" });
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    fileInput.dispatchEvent(new window.Event("change", { bubbles: true }));
    await sleep(400);
    if (modal.classList.contains("hidden")) throw new Error("story composer modal did not open on file pick");
    if (audSel.value !== "friends") throw new Error("story audience should default to friends, got " + audSel.value);
    window.document.getElementById("storyComposerCancel").click();
    await sleep(300);
    if (!modal.classList.contains("hidden")) throw new Error("story composer modal did not close on cancel");
  } catch (e) { errors.push("stories probe: " + e.message); }
  results.push({ tag: "feature probes (stories)", errors: errors.length });

  // ---- Push notifications probe (batch-2 item 9) — jsdom has no PushManager,
  // so the row must honestly report "Not supported" with the button hidden ----
  try {
    window.location.hash = "#settings";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (window.document.getElementById("page-settings").classList.contains("hidden")) throw new Error("settings page did not open");
    const pushRow = window.document.getElementById("pushRow");
    if (!pushRow) throw new Error("push row missing");
    const pushState = window.document.getElementById("pushState").textContent;
    if (pushState.indexOf("Not supported") === -1) throw new Error("push state should say Not supported in jsdom: " + pushState);
    if (!window.document.getElementById("pushToggleBtn").classList.contains("hidden")) throw new Error("push button should be hidden when unsupported");
  } catch (e) { errors.push("push probe: " + e.message); }
  results.push({ tag: "feature probes (push notifications)", errors: errors.length });

  // ---- Notification preferences probe (batch-2 item 14) — stub returns no
  // pref rows, so all 17 toggles must render ON (absence = on) ----
  // (v8.6 adds group_request as the 11th type; v8.9 adds follow_request as the 12th;
  //  v8.10 adds verification as the 13th; v8.14 adds birthday + memory as the 14th/15th;
  //  v8.22 adds event_reminder as the 16th; v8.23 adds ludo_invite as the 17th)
  try {
    window.location.hash = "#settings";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    const prefsList = window.document.getElementById("notifPrefsList");
    if (!prefsList) throw new Error("notifPrefsList missing");
    const toggles = [...prefsList.querySelectorAll('input[data-ntype]')];
    if (toggles.length !== 17) throw new Error("expected 17 notif pref toggles, got " + toggles.length);
    if (toggles.some((cb) => !cb.checked)) throw new Error("all pref toggles should default ON with no rows");
    const likeCb = prefsList.querySelector('input[data-ntype="like"]');
    if (!likeCb) throw new Error("like pref toggle missing");
    const groupReqCb = prefsList.querySelector('input[data-ntype="group_request"]');
    if (!groupReqCb) throw new Error("group_request pref toggle missing");
    const followReqCb = prefsList.querySelector('input[data-ntype="follow_request"]');
    if (!followReqCb) throw new Error("follow_request pref toggle missing");
    const verifCb = prefsList.querySelector('input[data-ntype="verification"]');
    if (!verifCb) throw new Error("verification pref toggle missing");
    const bdayCb = prefsList.querySelector('input[data-ntype="birthday"]');
    if (!bdayCb) throw new Error("birthday pref toggle missing");
    const memCb = prefsList.querySelector('input[data-ntype="memory"]');
    if (!memCb) throw new Error("memory pref toggle missing");
  } catch (e) { errors.push("notif prefs probe: " + e.message); }
  results.push({ tag: "feature probes (notif prefs)", errors: errors.length });

  // ---- Admin completion probe (batch-2 item 16) — the smoke user is a plain
  // user, so the admin page must refuse entry and the Audit tab must stay
  // hidden; the storage card markup must exist for admins ----
  try {
    const auditBtn = window.document.getElementById("adminAuditTabBtn");
    if (!auditBtn) throw new Error("adminAuditTabBtn missing");
    if (!auditBtn.classList.contains("hidden")) throw new Error("audit tab button must start hidden for non-admins");
    if (!window.document.getElementById("adminStorageCard")) throw new Error("adminStorageCard missing");
    if (!window.document.getElementById("adminViewAudit")) throw new Error("adminViewAudit missing");
    window.location.hash = "#admin";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(500);
    if (!window.document.getElementById("page-admin").classList.contains("hidden")) throw new Error("admin page opened for a non-admin");
    if (window.document.getElementById("page-feed").classList.contains("hidden")) throw new Error("non-admin was not sent back to the feed");
    if (!auditBtn.classList.contains("hidden")) throw new Error("audit tab button became visible for a non-admin");
  } catch (e) { errors.push("admin probe: " + e.message); }
  results.push({ tag: "feature probes (admin completion)", errors: errors.length });

  // ---- report ----
  console.log("=== SMOKE TEST ===");
  console.log("boot appView visible:", results[0].appVisible);
  let failed = 0;
  for (const r of results.slice(1)) {
    const bad = r.errors > 0;
    if (bad) failed++;
    console.log((bad ? "FAIL " : "ok   ") + r.tag + (r.pageVisible === undefined ? "" : " pageVisible=" + r.pageVisible) + " newErrors=" + r.errors);
  }
  console.log("--- unique errors (" + errors.length + ") ---");
  const seen = new Set();
  for (const e of errors) {
    const key = String(e).split("\n")[0].slice(0, 220);
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(" * " + key);
  }
  console.log(failed || errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(failed || errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
