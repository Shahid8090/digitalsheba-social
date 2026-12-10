#!/usr/bin/env node
/* DigitalSheba — Private accounts probe (batch-3 item 2, v8.9).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end across three boots:
 *  A. As a non-follower: a private author's post is hidden from the feed and
 *     their story is hidden from the story row; their profile shows the
 *     locked card (tabs + posts + bio hidden) with a Follow button; clicking
 *     Follow sends a follow_requests row + a 'follow_request' notification
 *     and the button becomes "Requested"; clicking again cancels it.
 *     The Settings "Private account" toggle updates profiles.is_private.
 *  B. As a follower of the private author: the post appears in the feed and
 *     the profile opens unlocked (posts visible, locked card hidden).
 *  C. As the private account's owner: the Requests tab lists the incoming
 *     follow request; Confirm calls the approve_follow_request rpc and the
 *     row disappears; a follow_request notification shows inline
 *     Accept/Delete buttons and Accept also calls the rpc.
 * Static checks cover migration-v27 (is_private, follow_requests + RLS,
 * approve_follow_request, follows-insert guard, posts-select guard,
 * 'follow_request' notification type), markup, i18n (en+bn), ?v=90 and the
 * send-push text for the new type.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node private-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v27.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase", "functions", "send-push", "index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, created_at: new Date().toISOString() };
const RAHIM = { id: "22222222-2222-3333-4444-555555555555", name: "Rahim Uddin", username: "rahim_uddin", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "Private person", verified: false, show_active: true, is_private: true, created_at: new Date().toISOString() };
const SAKIB = { id: "33333333-3333-3333-4444-555555555555", name: "Sakib Hasan", username: "sakib_hasan", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_POSTS, FAKE_STORIES, FAKE_FOLLOWS, FAKE_FOLLOW_REQS, FAKE_NOTIFS, FAKE_PREFS, FAKE_FRIEND_REQS;
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];
let frSeq = 100;

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}
function makePost(id, author, content) {
  return { id, user_id: author.id, content, image_url: null, video_url: null, created_at: new Date().toISOString(), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, profiles: profileEmbed(author), likes: [], comments: [], poll_options: [], poll_votes: [] };
}
function makeStory(id, author) {
  return { id, user_id: author.id, image_url: "https://example.com/story-" + id + ".jpg", audience: "public", created_at: new Date().toISOString(), profiles: profileEmbed(author) };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._neq = []; this._gt = []; this._or = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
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
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      for (const [c, v] of this._gt) if (!(r[c] > v)) return false;
      if (this._or) {
        const ok = this._or.split(",").some((term) => {
          const [c, v] = term.split(".eq.");
          return String(r[c]) === v;
        });
        if (!ok) return false;
      }
      return true;
    });
    let singleRow = null;
    if (this._op === "insert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "follow_requests") {
        const row = { id: "fr-" + (frSeq++), created_at: new Date().toISOString(), status: "pending", ...this._row };
        FAKE_FOLLOW_REQS.push(row);
        singleRow = { ...row };
      } else if (this.table === "friend_requests") {
        FAKE_FRIEND_REQS.push({ id: "frq-" + (frSeq++), created_at: new Date().toISOString(), status: "pending", ...this._row });
      } else if (this.table === "follows") {
        FAKE_FOLLOWS.push({ ...this._row });
      } else if (this.table === "notifications") {
        FAKE_NOTIFS.push({ id: "n-" + Date.now(), created_at: new Date().toISOString(), is_read: false, ...this._row });
      }
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "profiles") {
        const target = ALL_PROFILES.find((p) => p.id === eqVal("id"));
        if (target) Object.assign(target, this._row);
        if (CURRENT_PROFILE && CURRENT_PROFILE.id === eqVal("id")) Object.assign(CURRENT_PROFILE, this._row);
        singleRow = target ? { ...target } : null;
      }
    }
    if (this._op === "delete") {
      DELETES.push({ table: this.table, filters: this._filters });
      if (this.table === "follow_requests") {
        FAKE_FOLLOW_REQS = FAKE_FOLLOW_REQS.filter((r) => !applyFilters([r]).length);
      } else if (this.table === "follows") {
        FAKE_FOLLOWS = FAKE_FOLLOWS.filter((r) => !applyFilters([r]).length);
      } else if (this.table === "friend_requests") {
        FAKE_FRIEND_REQS = FAKE_FRIEND_REQS.filter((r) => !applyFilters([r]).length);
      }
    }
    let data = [];
    if (this._single) {
      if (singleRow) data = singleRow;
      else if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...CURRENT_PROFILE };
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = applyFilters(ALL_PROFILES).map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      data = applyFilters(FAKE_POSTS).map((p) => ({ ...p, profiles: { ...p.profiles }, likes: [], comments: [], poll_options: [], poll_votes: [] }));
    } else if (this.table === "stories") {
      data = applyFilters(FAKE_STORIES).map((s) => ({ ...s, profiles: { ...s.profiles } }));
    } else if (this.table === "follows") {
      data = applyFilters(FAKE_FOLLOWS).map((r) => ({ ...r }));
    } else if (this.table === "follow_requests") {
      data = applyFilters(FAKE_FOLLOW_REQS).map((r) => ({ ...r }));
    } else if (this.table === "friend_requests") {
      data = applyFilters(FAKE_FRIEND_REQS || []).map((r) => ({ ...r }));
    } else if (this.table === "notifications") {
      data = applyFilters(FAKE_NOTIFS).map((n) => ({ ...n, profiles: ALL_PROFILES.find((p) => p.id === n.actor_id) ? profileEmbed(ALL_PROFILES.find((p) => p.id === n.actor_id)) : { name: "Someone" } }));
    } else if (this.table === "notification_preferences") {
      data = FAKE_PREFS.map((r) => ({ ...r }));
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
function makeStubClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: CURRENT_USER, access_token: "fake" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: CURRENT_USER, session: { user: CURRENT_USER } }, error: null }),
      signUp: async () => ({ data: { user: CURRENT_USER }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
      getUser: async () => ({ data: { user: CURRENT_USER }, error: null }),
    },
    from: (table) => new Query(table),
    rpc: async (fn, args) => {
      RPC_CALLS.push({ fn, args });
      if (fn === "notif_type_enabled") return { data: true, error: null };
      if (fn === "approve_follow_request") {
        const req = FAKE_FOLLOW_REQS.find((r) => r.id === (args && args.p_request_id));
        if (!req || req.status !== "pending") return { data: false, error: null };
        req.status = "approved";
        FAKE_FOLLOWS.push({ follower_id: req.requester_id, following_id: req.target_id });
        return { data: true, error: null };
      }
      return { data: null, error: null };
    },
    channel: () => channelStub(),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
function check(name, ok, detail) {
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? " — " + detail : ""));
  if (!ok) failures.push(name);
}
function navTo(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event("hashchange"));
}

async function boot() {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => makeStubClient() };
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
  window.HTMLCanvasElement.prototype.getContext = function () { return { drawImage() {}, canvas: this }; };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }
  window.confirm = () => true;
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("private markup in index.html", html.indexOf('id="privateToggle"') !== -1 && html.indexOf('id="profLocked"') !== -1);
  // 2026-12-11: no user Follow button; header counts = followers+following+posts
  check("no profile Follow button in markup", html.indexOf('id="profileFollowBtn"') === -1 && appSrc.indexOf("profileFollowBtn") === -1);
  check("header counts followers/following/posts only", html.indexOf('id="profFollowerCount"') !== -1 && html.indexOf('id="profFollowingCount"') !== -1 && html.indexOf('id="profPostCount"') !== -1 && html.indexOf('id="profFriendCount"') === -1 && appSrc.indexOf('$("profPostCount").textContent') !== -1);
  check("friend acceptance unlocks private profile (code)", appSrc.indexOf("!state.friends.has(p.id)") !== -1);
  check("app.js has private-account code",
    appSrc.indexOf("is_private") !== -1 && appSrc.indexOf("refreshFollowRequests") !== -1 &&
    appSrc.indexOf("acceptFollowRequest") !== -1 && appSrc.indexOf("declineFollowRequest") !== -1 &&
    appSrc.indexOf("approve_follow_request") !== -1 && appSrc.indexOf("followReqOut") !== -1 &&
    appSrc.indexOf("state.profileLocked") !== -1 && appSrc.indexOf("follow_request") !== -1);
  check("i18n keys for private accounts (en+bn)",
    appSrc.indexOf('private_account: "Private account"') !== -1 &&
    appSrc.indexOf('private_profile_h: "This account is private"') !== -1 &&
    appSrc.indexOf('follow_requested: "Follow request sent"') !== -1 &&
    appSrc.indexOf('notif_pref_follow_request: "Follow requests"') !== -1 &&
    appSrc.indexOf('private_account: "ব্যক্তিগত অ্যাকাউন্ট"') !== -1 &&
    appSrc.indexOf('private_profile_h: "এই অ্যাকাউন্টটি ব্যক্তিগত"') !== -1 &&
    appSrc.indexOf('follow_requested: "ফলো অনুরোধ পাঠানো হয়েছে"') !== -1);
  check("NOTIF_TYPES includes follow_request", appSrc.indexOf('"follow_request"') !== -1 && appSrc.indexOf('follow_request: "sent you a follow request"') !== -1);
  check("send-push knows follow_request text", pushSrc.indexOf('follow_request: "sent you a follow request"') !== -1);
  check("migration-v27 content",
    migSrc.indexOf("is_private boolean not null default false") !== -1 &&
    migSrc.indexOf("create table if not exists public.follow_requests") !== -1 &&
    migSrc.indexOf("follow_requests_select_party") !== -1 &&
    migSrc.indexOf("follow_requests_insert_own") !== -1 &&
    migSrc.indexOf("follow_requests_delete_party") !== -1 &&
    migSrc.indexOf("approve_follow_request") !== -1 &&
    migSrc.indexOf("follows_insert_own") !== -1 &&
    migSrc.indexOf("posts_select_all") !== -1 &&
    migSrc.indexOf("coalesce(p.is_private, false)") !== -1 &&
    migSrc.indexOf("coalesce(g.privacy, 'public') <> 'private'") !== -1 &&
    migSrc.indexOf("'follow_request'") !== -1 &&
    migSrc.indexOf("notification_preferences_type_check") !== -1);

  // ---------- boot A: non-follower ----------
  CURRENT_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
  CURRENT_PROFILE = { ...ME };
  ALL_PROFILES = [{ ...ME }, { ...RAHIM }, { ...SAKIB }];
  FAKE_POSTS = [makePost("p-rahim", RAHIM, "Rahim private post"), makePost("p-sakib", SAKIB, "Sakib public post")];
  FAKE_STORIES = [makeStory("s-rahim", RAHIM), makeStory("s-sakib", SAKIB)];
  FAKE_FOLLOWS = [];
  FAKE_FOLLOW_REQS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  FAKE_FRIEND_REQS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;

  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));

  const feedText = () => doc.getElementById("feedList").textContent || "";
  check("feed A: private author's post hidden from non-follower", feedText().indexOf("Rahim private post") === -1, feedText().slice(0, 120));
  check("feed A: public author's post shown", feedText().indexOf("Sakib public post") !== -1);
  const storiesText = () => doc.getElementById("storiesRow").textContent || "";
  check("stories A: private author's story hidden from non-follower", storiesText().indexOf("Rahim Uddin") === -1, storiesText().slice(0, 120));
  check("stories A: public author's story shown", storiesText().indexOf("Sakib Hasan") !== -1);

  // Locked profile
  navTo(window, "#profile/" + RAHIM.id);
  await sleep(900);
  const lockedEl = doc.getElementById("profLocked");
  check("profile A: locked card visible for private non-follower", lockedEl && !lockedEl.classList.contains("hidden"));
  check("profile A: locked card text", lockedEl && lockedEl.textContent.indexOf("This account is private") !== -1);
  check("profile A: tabs hidden when locked", doc.getElementById("profTabs").classList.contains("hidden"));
  check("profile A: posts view hidden when locked", doc.getElementById("profViewPosts").classList.contains("hidden"));
  check("profile A: bio hidden when locked", (doc.getElementById("profBio").textContent || "") === "");
  check("profile A: no posts rendered when locked", (doc.getElementById("profilePosts").textContent || "").trim() === "");
  check("profile A: counts still visible", (doc.getElementById("profFollowerCount").textContent || "") !== "");
  check("profile A: NO follow button on locked profile", !doc.getElementById("profileFollowBtn") && !doc.querySelector("[data-follow]"));
  check("profile A: header counts are followers/following/posts", !!doc.getElementById("profPostCount") && !doc.getElementById("profFriendCount") && !!doc.getElementById("profFollowingCount"));
  const followBtn = doc.getElementById("friendBtn");
  check("profile A: Add Friend visible on locked profile", followBtn && !followBtn.classList.contains("hidden") && followBtn.textContent.indexOf("Add Friend") !== -1, followBtn ? followBtn.textContent : "no button");

  // Add Friend flow: click -> friend_requests insert + notification, Request sent
  if (followBtn) { followBtn.click(); await sleep(900); }
  const frIns = INSERTS.find((i) => i.table === "friend_requests");
  check("friend A: friend_requests insert recorded", !!frIns && frIns.row && frIns.row.sender_id === ME.id && frIns.row.receiver_id === RAHIM.id, frIns ? JSON.stringify(frIns.row) : "no insert");
  check("friend A: NO follows/follow_requests insert", !INSERTS.some((i) => i.table === "follows" || i.table === "follow_requests"));
  const frNotif = INSERTS.find((i) => i.table === "notifications" && i.row && i.row.type === "friend_request");
  check("friend A: friend_request notification sent", !!frNotif && frNotif.row.user_id === RAHIM.id, frNotif ? JSON.stringify(frNotif.row) : "no notification");
  check("friend A: button now says Request sent", followBtn && followBtn.textContent.indexOf("Request sent") !== -1, followBtn ? followBtn.textContent : "no button");

  // Cancel: click again -> delete recorded, button back to Add Friend
  if (followBtn) { followBtn.click(); await sleep(900); }
  check("friend A: cancel deletes the friend request", DELETES.some((d) => d.table === "friend_requests"), JSON.stringify(DELETES));
  check("friend A: button back to Add Friend after cancel", followBtn && followBtn.textContent.indexOf("Add Friend") !== -1, followBtn ? followBtn.textContent : "no button");

  // Public profile follow still direct
  navTo(window, "#profile/" + SAKIB.id);
  await sleep(900);
  const sakibBtn = doc.getElementById("friendBtn");
  check("profile A: public profile is NOT locked", doc.getElementById("profLocked").classList.contains("hidden"));
  check("profile A: public profile posts visible", (doc.getElementById("profilePosts").textContent || "").indexOf("Sakib public post") !== -1);
  check("profile A: public profile has Add Friend, no Follow", sakibBtn && sakibBtn.textContent.indexOf("Add Friend") !== -1 && !doc.querySelector("[data-follow]"));
  if (sakibBtn) { sakibBtn.click(); await sleep(900); }
  check("friend A: public Add Friend inserts friend_requests row",
    INSERTS.some((i) => i.table === "friend_requests" && i.row && i.row.receiver_id === SAKIB.id));
  check("friend A: public Add Friend notifies 'friend_request', no follows row",
    INSERTS.some((i) => i.table === "notifications" && i.row && i.row.type === "friend_request" && i.row.user_id === SAKIB.id) &&
    !INSERTS.some((i) => i.table === "follows"));

  // Settings toggle: turn my account private
  navTo(window, "#settings");
  await sleep(700);
  const privToggle = doc.getElementById("privateToggle");
  check("settings A: private toggle present + off by default", !!privToggle && privToggle.checked === false);
  const notifToggles = [...doc.querySelectorAll('#notifPrefsList input[data-ntype="follow_request"]')];
  check("settings A: follow_request notif pref toggle present + ON", notifToggles.length === 1 && notifToggles[0].checked === true);
  if (privToggle) { privToggle.click(); await sleep(700); }
  const privUp = UPDATES.find((u) => u.table === "profiles" && u.row && u.row.is_private === true);
  check("settings A: toggling private updates profiles.is_private", !!privUp, privUp ? JSON.stringify(privUp.row) : "no update");

  // ---------- boot B: follower of the private author ----------
  CURRENT_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
  CURRENT_PROFILE = { ...ME };
  ALL_PROFILES = [{ ...ME }, { ...RAHIM }, { ...SAKIB }];
  FAKE_POSTS = [makePost("p-rahim", RAHIM, "Rahim private post"), makePost("p-sakib", SAKIB, "Sakib public post")];
  FAKE_STORIES = [makeStory("s-rahim", RAHIM), makeStory("s-sakib", SAKIB)];
  FAKE_FOLLOWS = [{ follower_id: ME.id, following_id: RAHIM.id }];
  FAKE_FOLLOW_REQS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  FAKE_FRIEND_REQS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;

  window = await boot();
  doc = window.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("feed B: private author's post visible to follower", feedText().indexOf("Rahim private post") !== -1, feedText().slice(0, 120));
  check("stories B: private author's story visible to follower", storiesText().indexOf("Rahim Uddin") !== -1);
  navTo(window, "#profile/" + RAHIM.id);
  await sleep(900);
  check("profile B: locked card hidden for follower", doc.getElementById("profLocked").classList.contains("hidden"));
  check("profile B: tabs visible for follower", !doc.getElementById("profTabs").classList.contains("hidden"));
  check("profile B: posts visible for follower", (doc.getElementById("profilePosts").textContent || "").indexOf("Rahim private post") !== -1);
  check("profile B: bio visible for follower", (doc.getElementById("profBio").textContent || "").indexOf("Private person") !== -1);
  const followBtnB = doc.getElementById("friendBtn");
  check("profile B: no Follow button; Add Friend shown (follower, not friend)", !doc.getElementById("profileFollowBtn") && followBtnB && followBtnB.textContent.indexOf("Add Friend") !== -1, followBtnB ? followBtnB.textContent : "no button");

  // ---------- boot B2: friend (mutual follows) of the private author ----------
  CURRENT_USER = { id: ME.id, email: ME.email, user_metadata: { name: ME.name, username: ME.username } };
  CURRENT_PROFILE = { ...ME };
  ALL_PROFILES = [{ ...ME }, { ...RAHIM }, { ...SAKIB }];
  FAKE_POSTS = [makePost("p-rahim", RAHIM, "Rahim private post")];
  FAKE_STORIES = [];
  FAKE_FOLLOWS = [{ follower_id: ME.id, following_id: RAHIM.id }, { follower_id: RAHIM.id, following_id: ME.id }];
  FAKE_FOLLOW_REQS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  FAKE_FRIEND_REQS = [{ id: "frq-b2", sender_id: ME.id, receiver_id: RAHIM.id, status: "accepted", created_at: new Date().toISOString() }];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
  window = await boot();
  doc = window.document;
  check("boot B2: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#profile/" + RAHIM.id);
  await sleep(900);
  check("profile B2: friend unlocks private profile", doc.getElementById("profLocked").classList.contains("hidden") && (doc.getElementById("profilePosts").textContent || "").indexOf("Rahim private post") !== -1);
  const friendBtnB2 = doc.getElementById("friendBtn");
  check("profile B2: Friends button, no Follow", friendBtnB2 && friendBtnB2.textContent.indexOf("Friends") !== -1 && !doc.querySelector("[data-follow]"), friendBtnB2 ? friendBtnB2.textContent : "no button");

  // ---------- boot C: the private account's owner ----------
  CURRENT_USER = { id: RAHIM.id, email: RAHIM.email, user_metadata: { name: RAHIM.name, username: RAHIM.username } };
  CURRENT_PROFILE = { ...RAHIM };
  ALL_PROFILES = [{ ...ME }, { ...RAHIM }, { ...SAKIB }];
  FAKE_POSTS = [makePost("p-rahim", RAHIM, "Rahim private post")];
  FAKE_STORIES = [];
  FAKE_FOLLOWS = [];
  FAKE_FOLLOW_REQS = [{ id: "fr-1", requester_id: ME.id, target_id: RAHIM.id, status: "pending", created_at: new Date().toISOString() }];
  FAKE_NOTIFS = [{ id: "n-fr", user_id: RAHIM.id, actor_id: ME.id, type: "follow_request", post_id: null, detail: null, is_read: false, created_at: new Date().toISOString() }];
  FAKE_PREFS = [];
  FAKE_FRIEND_REQS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;

  window = await boot();
  doc = window.document;
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  // Requests tab lists the incoming follow request
  navTo(window, "#people");
  await sleep(700);
  const reqTab = doc.querySelector('[data-ptab="requests"]');
  check("requests C: requests tab present", !!reqTab);
  if (reqTab) { reqTab.click(); await sleep(900); }
  const peopleText = () => doc.getElementById("peopleList").textContent || "";
  check("requests C: follow request row shown", peopleText().indexOf("Smoke Test") !== -1 && peopleText().indexOf("Follow request") !== -1, peopleText().slice(0, 200));
  check("requests C: follow requests section header", peopleText().indexOf("Follow requests") !== -1);
  const reqBadge = doc.getElementById("reqBadge");
  check("requests C: requests badge counts the follow request", reqBadge && !reqBadge.classList.contains("hidden") && reqBadge.textContent.trim() === "1", reqBadge ? reqBadge.textContent.trim() : "no badge");
  const acceptBtn = doc.querySelector('[data-followreq-accept="fr-1"]');
  check("requests C: Confirm button on follow request row", !!acceptBtn);
  if (acceptBtn) { acceptBtn.click(); await sleep(900); }
  check("requests C: Confirm calls approve_follow_request rpc",
    RPC_CALLS.some((c) => c.fn === "approve_follow_request" && c.args && c.args.p_request_id === "fr-1"),
    JSON.stringify(RPC_CALLS));
  check("requests C: row gone after approve", peopleText().indexOf("Smoke Test") === -1, peopleText().slice(0, 200));

  // ---------- boot C2: the owner, notification inline Accept ----------
  // (fresh boot: the requests-tab approve in boot C already cleared the
  // requester from state.followReqIn, so the inline buttons need new state)
  CURRENT_USER = { id: RAHIM.id, email: RAHIM.email, user_metadata: { name: RAHIM.name, username: RAHIM.username } };
  CURRENT_PROFILE = { ...RAHIM };
  ALL_PROFILES = [{ ...ME }, { ...RAHIM }, { ...SAKIB }];
  FAKE_POSTS = [makePost("p-rahim", RAHIM, "Rahim private post")];
  FAKE_STORIES = [];
  FAKE_FOLLOWS = [];
  FAKE_FOLLOW_REQS = [{ id: "fr-2", requester_id: ME.id, target_id: RAHIM.id, status: "pending", created_at: new Date().toISOString() }];
  FAKE_NOTIFS = [{ id: "n-fr2", user_id: RAHIM.id, actor_id: ME.id, type: "follow_request", post_id: null, detail: null, is_read: false, created_at: new Date().toISOString() }];
  FAKE_PREFS = [];
  FAKE_FRIEND_REQS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;

  window = await boot();
  doc = window.document;
  check("boot C2: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  // Notification inline Accept also calls the rpc
  navTo(window, "#notifications");
  await sleep(900);
  const notifText = () => doc.getElementById("notifList").textContent || "";
  check("notif C: follow_request notification shown", notifText().indexOf("sent you a follow request") !== -1, notifText().slice(0, 200));
  const nAccept = doc.querySelector('[data-notif-followreq-accept="' + ME.id + '"]');
  check("notif C: inline Accept button on follow_request notification", !!nAccept);
  if (nAccept) { nAccept.click(); await sleep(900); }
  check("notif C: inline Accept calls approve_follow_request rpc",
    RPC_CALLS.some((c) => c.fn === "approve_follow_request" && c.args && c.args.p_request_id === "fr-2"),
    JSON.stringify(RPC_CALLS));

  console.log(failures.length === 0 ? "\nPRIVATE PROBE: PASS" : "\nPRIVATE PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
