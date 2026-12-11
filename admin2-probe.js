#!/usr/bin/env node
/* DigitalSheba — Super Admin v7.1 functional probe.
 * Boots the real app in jsdom against a mini in-memory Supabase stub and
 * drives the v7.1 admin extensions end-to-end:
 *  E) super_admin: dashboard messages count; Users-tab Edit (modal prefill,
 *     username-taken rejection, successful update payload + row repaint);
 *     Stories tab list + delete; Messages oversight tab (pair list, thread
 *     renders read-only — no messages mutation, is_read untouched, Back);
 *     Delete account (type-username confirm; deletions in FK-safe order
 *     with the profile row last; no residue in any table; created group
 *     removed too).
 *  F) plain admin: Messages + Settings tab buttons hidden; Stories tab
 *     works; no Delete account button; Edit button present.
 *  G) profile-less login with an OLD auth account → "Account no longer
 *     exists" gate, app never opens.
 *  H) profile-less login with a NEW auth account → fallback profile is
 *     created (signup path unbroken) and the app opens.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node admin2-probe.js [dir]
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

const ADMIN_ID = "aaaa0000-1111-2222-3333-444444444444";
const U1 = "bbbb0000-1111-2222-3333-444444444444"; // deletion target (owns data everywhere)
const U2 = "cccc0000-1111-2222-3333-444444444444"; // plain admin; edit target
const P1 = "dddd0000-1111-2222-3333-444444444444"; // post by U1
const P2 = "eeee0000-1111-2222-3333-444444444444"; // post by U2
const C2 = "ffff0000-1111-2222-3333-444444444444"; // comment by U2 on P1
const G1 = "99990000-1111-2222-3333-444444444444"; // group created by U1
const S1 = "77770000-1111-2222-3333-444444444444"; // story by U1
const S2 = "66660000-1111-2222-3333-444444444444"; // story by U2
const GHOST_ID = "55550000-1111-2222-3333-444444444444";
const NEW_ID = "44440000-1111-2222-3333-444444444444";
const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();

function makeDb() {
  return {
    profiles: [
      { id: ADMIN_ID, name: "Shahid Hossen", username: "shahid_official", email: "admin@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", work: "", education: "", website: "", verified: true, show_active: true, role: "super_admin", is_banned: false, created_at: iso(9000) },
      { id: U1, name: "Regular User", username: "regular_user", email: "user1@test.local", avatar_url: null, cover_url: null, city: "Sylhet", bio: "just a user", work: "", education: "", website: "", verified: false, show_active: true, role: "user", is_banned: false, created_at: iso(8000) },
      { id: U2, name: "Helper Admin", username: "helper_admin", email: "user2@test.local", avatar_url: null, cover_url: null, city: "", bio: "", work: "", education: "", website: "", verified: false, show_active: true, role: "admin", is_banned: false, created_at: iso(7000) },
    ],
    posts: [
      { id: P1, user_id: U1, content: "U1 first post", image_url: null, video_url: null, created_at: iso(300), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null },
      { id: P2, user_id: U2, content: "U2 post with a poll", image_url: null, video_url: null, created_at: iso(200), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: true, group_id: null },
    ],
    comments: [
      { id: "cmt-u1", post_id: P2, user_id: U1, content: "U1 comment on U2 post", parent_id: null, is_edited: false, created_at: iso(150) },
      { id: C2, post_id: P1, user_id: U2, content: "U2 comment on U1 post", parent_id: null, is_edited: false, created_at: iso(140) },
    ],
    likes: [
      { post_id: P2, user_id: U1, type: "like", created_at: iso(130) },
      { post_id: P1, user_id: U2, type: "love", created_at: iso(125) },
    ],
    comment_likes: [
      { user_id: U1, comment_id: C2, type: "like", created_at: iso(120) },
    ],
    poll_options: [
      { id: "po1", post_id: P2, option_text: "Yes", position: 0, created_at: iso(200) },
    ],
    poll_votes: [
      { id: "pv1", post_id: P2, option_id: "po1", user_id: U1, created_at: iso(110) },
    ],
    saves: [ { user_id: U1, post_id: P2, created_at: iso(100) } ],
    blocks: [
      { blocker_id: U1, blocked_id: U2, created_at: iso(95) },
      { blocker_id: ADMIN_ID, blocked_id: U1, created_at: iso(94) },
    ],
    follows: [
      { follower_id: U1, following_id: U2, created_at: iso(90) },
      { follower_id: U2, following_id: U1, created_at: iso(89) },
    ],
    friend_requests: [
      { id: "fr1", sender_id: U1, receiver_id: U2, status: "pending", created_at: iso(88) },
      { id: "fr2", sender_id: U2, receiver_id: U1, status: "pending", created_at: iso(87) },
    ],
    notifications: [
      { id: "n1", user_id: U1, actor_id: U2, type: "like", post_id: P1, detail: null, is_read: false, created_at: iso(86) },
      { id: "n2", user_id: U2, actor_id: U1, type: "comment", post_id: P2, detail: null, is_read: false, created_at: iso(85) },
      { id: "n3", user_id: ADMIN_ID, actor_id: U2, type: "follow", post_id: null, detail: null, is_read: false, created_at: iso(84) },
    ],
    messages: [
      { id: "m1", sender_id: U1, receiver_id: U2, content: "Hello from U1", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: iso(70) },
      { id: "m2", sender_id: U2, receiver_id: U1, content: "Reply from U2", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: false, created_at: iso(65) },
      { id: "m3", sender_id: U2, receiver_id: ADMIN_ID, content: "Hi admin", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: iso(60) },
      { id: "m4", sender_id: ADMIN_ID, receiver_id: U2, content: "Admin reply", image_url: null, audio_url: null, video_url: null, call_info: null, parent_id: null, is_read: true, created_at: iso(55) },
    ],
    stories: [
      { id: S1, user_id: U1, image_url: "https://example.com/s1.jpg", created_at: iso(45) },
      { id: S2, user_id: U2, image_url: "https://example.com/s2.jpg", created_at: iso(30) },
    ],
    story_views: [
      { story_id: S2, viewer_id: U1, created_at: iso(29) },
      { story_id: S1, viewer_id: U2, created_at: iso(28) },
    ],
    reports: [
      { id: "r1", reporter_id: U1, post_id: P2, reason: "Spam", status: "open", created_at: iso(80) },
    ],
    groups: [
      { id: G1, name: "U1 Group", description: "owned by U1", created_by: U1, created_at: iso(5000) },
    ],
    group_members: [
      { id: "gm1", group_id: G1, user_id: U1, role: "admin", created_at: iso(5000) },
      { id: "gm2", group_id: G1, user_id: U2, role: "member", created_at: iso(4900) },
    ],
    site_settings: [
      { key: "site_name", value: "DigitalSheba" }, { key: "announcement", value: "" },
      { key: "maintenance", value: "off" }, { key: "signups", value: "open" },
    ],
    pages: [], // v8.2: dashboard counts pages too — stub must have the table
  };
}

// ---- mini in-memory Supabase stub (same engine as admin-probe.js) ----
function makeStub(db, meProfile, log) {
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  class Query {
    constructor(table) {
      this.table = table; this._op = "select"; this._filters = []; this._or = null;
      this._order = null; this._limit = null; this._payload = null; this._single = false; this._count = false;
    }
    select(cols, opts) { if (opts && opts.count) this._count = true; return this; }
    eq(col, val) { this._filters.push({ col, op: "eq", val }); return this; }
    neq(col, val) { this._filters.push({ col, op: "neq", val }); return this; }
    in(col, vals) { this._filters.push({ col, op: "in", val: vals }); return this; }
    gt(col, val) { this._filters.push({ col, op: "gt", val }); return this; }
    lt(col, val) { this._filters.push({ col, op: "lt", val }); return this; }
    gte(col, val) { this._filters.push({ col, op: "gte", val }); return this; }
    lte(col, val) { this._filters.push({ col, op: "lte", val }); return this; }
    is(col, val) { this._filters.push({ col, op: "is", val }); return this; }
    not(col, op, val) { this._filters.push({ col, op: "not-" + op, val }); return this; } like() { return this; } ilike() { return this; }
    match(obj) { Object.keys(obj || {}).forEach((k) => this._filters.push({ col: k, op: "eq", val: obj[k] })); return this; }
    filter() { return this; } contains() { return this; } textSearch() { return this; } range() { return this; }
    or(str) { this._or = str; return this; }
    order(col, o) { this._order = { col, asc: !o || o.ascending !== false }; return this; }
    limit(n) { this._limit = n; return this; }
    insert(row) { this._op = "insert"; this._payload = row; return this; }
    update(patch) { this._op = "update"; this._payload = patch; return this; }
    delete() { this._op = "delete"; return this; }
    upsert(row) { this._op = "upsert"; this._payload = row; return this; }
    single() { this._single = true; return this; }
    maybeSingle() { this._single = true; return this; }
    _match(row) {
      for (const f of this._filters) {
        const v = row[f.col];
        if (f.op === "eq" && v !== f.val) return false;
        if (f.op === "is" && (v == null ? null : v) !== f.val) return false;
        if (f.op === "not-is" && (v == null ? null : v) === f.val) return false;
        if (f.op === "neq" && v === f.val) return false;
        if (f.op === "in" && f.val.indexOf(v) === -1) return false;
        if (f.op === "gt" && !(String(v) > String(f.val))) return false;
        if (f.op === "lt" && !(String(v) < String(f.val))) return false;
        if (f.op === "gte" && !(String(v) >= String(f.val))) return false;
        if (f.op === "lte" && !(String(v) <= String(f.val))) return false;
      }
      if (this._or) {
        const terms = this._or.split(",").map((s) => s.trim()).filter(Boolean);
        const any = terms.some((term) => {
          const m = /^([a-z_]+)\.ilike\.%(.*)%$/i.exec(term);
          if (!m) return false;
          return String(row[m[1]] || "").toLowerCase().indexOf(m[2].toLowerCase()) !== -1;
        });
        if (!any) return false;
      }
      return true;
    }
    _attach(rows) {
      return rows.map((r) => {
        const row = clone(r);
        if ((this.table === "posts" || this.table === "comments" || this.table === "stories" || this.table === "group_members") && row.user_id) {
          const p = db.profiles.find((x) => x.id === row.user_id);
          if (p) row.profiles = clone(p);
        }
        if (this.table === "posts") {
          row.likes = row.likes || []; row.comments = row.comments || [];
          row.poll_options = row.poll_options || []; row.poll_votes = row.poll_votes || [];
        }
        return row;
      });
    }
    _exec() {
      const table = this.table;
      if (!db[table]) db[table] = [];
      const eqLog = this._filters.filter((f) => f.op === "eq").map((f) => [f.col, f.val]);
      if (this._op === "insert") {
        const rows = Array.isArray(this._payload) ? this._payload : [this._payload];
        rows.forEach((r) => db[table].push(clone(r)));
        log.push({ table, op: "insert", payload: clone(this._payload), eq: eqLog });
        const out = this._attach(rows);
        return { data: this._single ? (out[0] || null) : out, error: null, count: out.length };
      }
      if (this._op === "upsert") {
        const row = clone(this._payload);
        const key = row.key !== undefined ? "key" : "id";
        const idx = db[table].findIndex((r) => r[key] === row[key]);
        if (idx >= 0) db[table][idx] = Object.assign({}, db[table][idx], row);
        else db[table].push(row);
        log.push({ table, op: "upsert", payload: clone(this._payload), eq: eqLog });
        return { data: [row], error: null, count: 1 };
      }
      if (this._op === "update") {
        const hit = db[table].filter((r) => this._match(r));
        hit.forEach((r) => Object.assign(r, clone(this._payload)));
        log.push({ table, op: "update", payload: clone(this._payload), eq: eqLog });
        const out = this._attach(hit);
        return { data: this._single ? (out[0] || null) : out, error: null, count: out.length };
      }
      if (this._op === "delete") {
        const gone = db[table].filter((r) => this._match(r));
        db[table] = db[table].filter((r) => !this._match(r));
        log.push({ table, op: "delete", payload: null, eq: eqLog });
        return { data: clone(gone), error: null, count: gone.length };
      }
      let rows = db[table].filter((r) => this._match(r));
      if (this._order) {
        const { col, asc } = this._order;
        rows = rows.slice().sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (asc ? 1 : -1));
      }
      if (this._limit) rows = rows.slice(0, this._limit);
      const out = this._attach(rows);
      if (this._single) return { data: out[0] || null, error: null, count: out.length };
      return { data: out, error: null, count: out.length };
    }
    then(res) { res(this._exec()); return undefined; }
    catch() { return this; }
  }
  function channelStub() {
    const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; }, unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
    return ch;
  }
  const authUser = {
    id: meProfile.id, email: meProfile.email,
    user_metadata: { name: meProfile.name, username: meProfile.username },
    created_at: meProfile.created_at || iso(9000),
  };
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: authUser, access_token: "fake" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: authUser, session: { user: authUser } }, error: null }),
      signUp: async () => ({ data: { user: authUser }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user: authUser }, error: null }),
      getUser: async () => ({ data: { user: authUser }, error: null }),
      resend: async () => ({ data: {}, error: null }),
    },
    from: (table) => new Query(table),
    rpc: async (fn, args) => {
      if (fn === "admin_dashboard_counts") return { data: {
        users: db.profiles.length, posts: db.posts.length,
        comments: (db.comments || []).length, groups: db.groups.length,
        stories: db.stories.length, reports: db.reports.length,
        open_reports: db.reports.filter((r) => r.status === "open").length,
        messages: db.messages.length, pages: (db.pages || []).length,
        pending_verifications: 0, anon_questions: 0 }, error: null };
      if (fn === "admin_erase_user") {
        const id = args.p_target;
        log.push({ table: "rpc:admin_erase_user", op: "rpc", payload: args, eq: [] });
        const createdGroups = db.groups.filter((g) => g.created_by === id).map((g) => g.id);
        db.posts = db.posts.filter((r) => r.user_id !== id && createdGroups.indexOf(r.group_id) === -1);
        db.group_members = db.group_members.filter((r) => r.user_id !== id && createdGroups.indexOf(r.group_id) === -1);
        db.groups = db.groups.filter((g) => g.created_by !== id);
        ["notifications", "messages", "likes", "comment_likes", "comments",
         "poll_votes", "saves", "blocks", "follows", "friend_requests",
         "follow_requests", "reports", "story_views", "stories"].forEach((tb) => {
          if (!db[tb]) return;
          db[tb] = db[tb].filter((r) => Object.keys(r).every((k) => r[k] !== id));
        });
        db.profiles = db.profiles.filter((r) => r.id !== id);
        return { data: { username: "regular_user" }, error: null };
      }
      if (fn === "admin_delete_group" || fn === "admin_delete_page") return { data: true, error: null };
      if (fn === "get_visible_profile_details") return { data: (args.p_ids || []).map((id) => ({ id, bio: "", city: "", work: "", education: "", website: "", status_note: "", gender: "" })), error: null };
      return { data: null, error: null };
    },
    channel: () => channelStub(),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

let PROMPT_VALUE = "";
async function boot(meProfile, db, errors) {
  const log = [];
  const stub = makeStub(db, meProfile, log);
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
  virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => stub };
  window.confirm = () => true;
  window.prompt = () => PROMPT_VALUE;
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
  await sleep(1800);
  return { window, doc: window.document, db, log, sleep };
}

async function main() {
  const errors = [];
  const check = (name, cond, extra) => {
    console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
    if (!cond) errors.push("check failed: " + name);
  };
  const btnByText = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const hasMutation = (log, table, op, payloadMatch, eqMatch) => log.some((m) => {
    if (m.table !== table || m.op !== op) return false;
    if (payloadMatch) {
      for (const k of Object.keys(payloadMatch)) {
        if (!m.payload || m.payload[k] !== payloadMatch[k]) return false;
      }
    }
    if (eqMatch) {
      for (const k of Object.keys(eqMatch)) {
        if (!m.eq.some(([c, v]) => c === k && v === eqMatch[k])) return false;
      }
    }
    return true;
  });

  // ---------- Scenario E: super admin — v7.1 features ----------
  {
    const db = makeDb();
    const me = db.profiles[0];
    const { window, doc, log, sleep } = await boot(me, db, errors);
    check("E boot: app visible", !doc.getElementById("appView").classList.contains("hidden"));
    doc.getElementById("menuAdminBtn").click();
    await sleep(700);
    check("E: admin page opens", !doc.getElementById("page-admin").classList.contains("hidden"));

    // dashboard: messages count is the 8th card (9 cards since v8.2 added pages)
    const statNums = [...doc.querySelectorAll("#adminStats .stat-num")].map((x) => x.textContent);
    check("E: dashboard renders 9 stat cards", statNums.length === 9, "got " + statNums.length);
    check("E: dashboard total messages = 4", statNums[7] === "4", statNums.join(","));
    check("E: dashboard total pages = 0", statNums[8] === "0", statNums.join(","));

    // ---- users tab: Edit profile ----
    doc.querySelector('#adminTabs [data-atab="users"]').click();
    await sleep(500);
    const userRows = () => [...doc.querySelectorAll("#adminUserList .person-row")];
    const rowFor = (uname) => userRows().find((r) => r.textContent.indexOf("@" + uname) !== -1);
    check("E: users tab lists 3 users", userRows().length === 3, "got " + userRows().length);
    const editBtn = btnByText(rowFor("helper_admin"), "Edit");
    check("E: Edit button on user row", !!editBtn);
    if (editBtn) editBtn.click();
    await sleep(200);
    check("E: edit modal opens", !doc.getElementById("adminEditModal").classList.contains("hidden"));
    check("E: modal prefilled with name", doc.getElementById("aeName").value === "Helper Admin", doc.getElementById("aeName").value);
    check("E: modal prefilled with username", doc.getElementById("aeUsername").value === "helper_admin");
    // username taken by another user → rejected, no update issued
    const logBeforeBadEdit = log.length;
    doc.getElementById("aeName").value = "Helper Renamed";
    doc.getElementById("aeUsername").value = "shahid_official";
    doc.getElementById("adminEditForm").dispatchEvent(new window.Event("submit", { cancelable: true }));
    await sleep(400);
    const errEl = doc.getElementById("adminEditError");
    check("E: taken username shows error", !errEl.classList.contains("hidden") && errEl.textContent.indexOf("already taken") !== -1, errEl.textContent);
    check("E: taken username issues NO profiles update", !log.slice(logBeforeBadEdit).some((m) => m.table === "profiles" && m.op === "update"));
    check("E: modal stays open after rejection", !doc.getElementById("adminEditModal").classList.contains("hidden"));
    // valid edit → update with the right payload + row repaint
    doc.getElementById("aeUsername").value = "helper_renamed";
    doc.getElementById("aeCity").value = "Khulna";
    doc.getElementById("adminEditForm").dispatchEvent(new window.Event("submit", { cancelable: true }));
    await sleep(500);
    check("E: edit issues profiles update {name, username, city}",
      hasMutation(log, "profiles", "update", { name: "Helper Renamed", username: "helper_renamed", city: "Khulna" }, { id: U2 }),
      JSON.stringify(log.filter((m) => m.table === "profiles" && m.op === "update")));
    check("E: modal closes after save", doc.getElementById("adminEditModal").classList.contains("hidden"));
    check("E: row repainted with new name + username", !!rowFor("helper_renamed") && rowFor("helper_renamed").textContent.indexOf("Helper Renamed") !== -1);

    // ---- stories tab ----
    doc.querySelector('#adminTabs [data-atab="stories"]').click();
    await sleep(600);
    const storyRows = () => [...doc.querySelectorAll("#adminStoryList .person-row")];
    check("E: stories tab lists 2 active stories", storyRows().length === 2, "got " + storyRows().length);
    check("E: story row shows author + Photo story", storyRows().length === 2 && storyRows().some((r) => r.textContent.indexOf("Regular User") !== -1 && r.textContent.indexOf("Photo story") !== -1));
    const s1Row = storyRows().find((r) => r.textContent.indexOf("Regular User") !== -1);
    const delStoryBtn = s1Row ? btnByText(s1Row, "Delete story") : null;
    check("E: Delete story button present", !!delStoryBtn);
    if (delStoryBtn) delStoryBtn.click();
    await sleep(400);
    check("E: story delete issued for S1", hasMutation(log, "stories", "delete", null, { id: S1 }));
    check("E: story row removed", storyRows().length === 1);

    // ---- messages oversight tab ----
    const msgTabBtn = doc.getElementById("adminMessagesTabBtn");
    check("E: Messages tab visible for super admin", !!msgTabBtn && !msgTabBtn.classList.contains("hidden"));
    msgTabBtn.click();
    await sleep(700);
    const pairRows = () => [...doc.querySelectorAll("#adminMsgList .person-row")];
    check("E: messages tab lists 2 conversation pairs", pairRows().length === 2, "got " + pairRows().length);
    const pairRow = pairRows().find((r) => r.textContent.indexOf("Regular User") !== -1 && r.textContent.indexOf("Helper Renamed") !== -1);
    check("E: U1–U2 pair row found with count", !!pairRow && pairRow.textContent.indexOf("2 recent messages") !== -1, pairRow ? pairRow.textContent : "");
    const msgLogBefore = log.length;
    if (pairRow) pairRow.querySelector(".person-info").click();
    await sleep(700);
    check("E: thread view opens", !doc.getElementById("adminThreadWrap").classList.contains("hidden"));
    const threadText = doc.getElementById("adminThreadList").textContent;
    check("E: thread renders both messages", threadText.indexOf("Hello from U1") !== -1 && threadText.indexOf("Reply from U2") !== -1, threadText.slice(0, 160));
    check("E: thread title names both users", doc.getElementById("adminThreadTitle").textContent.indexOf("Regular User") !== -1);
    const msgMutations = log.slice(msgLogBefore).filter((m) => m.table === "messages" && m.op !== "select");
    check("E: read-only — NO messages mutation while viewing", msgMutations.length === 0, JSON.stringify(msgMutations));
    check("E: read-only — m2 still unread in db", db.messages.find((m) => m.id === "m2").is_read === false);
    doc.getElementById("adminThreadBackBtn").click();
    await sleep(200);
    check("E: Back returns to pair list", doc.getElementById("adminThreadWrap").classList.contains("hidden") && !doc.getElementById("adminMsgList").classList.contains("hidden"));

    // ---- delete account (full erasure) ----
    doc.querySelector('#adminTabs [data-atab="users"]').click();
    await sleep(500);
    const u1Row = rowFor("regular_user");
    check("E: U1 row still listed before deletion", !!u1Row);
    const delAcctBtn = u1Row ? btnByText(u1Row, "Delete account") : null;
    check("E: Delete account button (super admin)", !!delAcctBtn);
    // wrong typed username cancels
    PROMPT_VALUE = "not_the_username";
    const logBeforeCancel = log.length;
    if (delAcctBtn) delAcctBtn.click();
    await sleep(300);
    check("E: wrong typed username cancels deletion", !log.slice(logBeforeCancel).some((m) => m.op === "delete") && !!rowFor("regular_user"));
    // correct typed username erases
    PROMPT_VALUE = "regular_user";
    const logBeforeErase = log.length;
    const delAcctBtn2 = btnByText(rowFor("regular_user"), "Delete account");
    if (delAcctBtn2) delAcctBtn2.click();
    await sleep(900);
    const rpcs = log.slice(logBeforeErase).filter((m) => m.op === "rpc" && m.table === "rpc:admin_erase_user");
    check("E: erasure via single admin_erase_user RPC (atomic, B12)", rpcs.length === 1 && rpcs[0].payload.p_target === U1);
    check("E: db — profile gone", !db.profiles.some((p) => p.id === U1));
    check("E: db — U1 posts gone", !db.posts.some((p) => p.user_id === U1));
    check("E: db — U1 messages gone", !db.messages.some((m) => m.sender_id === U1 || m.receiver_id === U1));
    check("E: db — U1 likes/votes/saves gone", !db.likes.some((x) => x.user_id === U1) && !db.poll_votes.some((x) => x.user_id === U1) && !db.saves.some((x) => x.user_id === U1));
    check("E: db — U1 follows/blocks/requests gone", !db.follows.some((x) => x.follower_id === U1 || x.following_id === U1) && !db.blocks.some((x) => x.blocker_id === U1 || x.blocked_id === U1) && !db.friend_requests.some((x) => x.sender_id === U1 || x.receiver_id === U1));
    check("E: db — U1 group + memberships gone", !db.groups.some((g) => g.id === G1) && !db.group_members.some((x) => x.group_id === G1));
    check("E: db — control rows survive (admin notif, U2 post)", db.notifications.some((n) => n.id === "n3") && db.posts.some((p) => p.id === P2));
    check("E: row removed from users list", userRows().length === 2 && !rowFor("regular_user"), "rows=" + userRows().length);
    window.close();
  }

  // ---------- Scenario F: plain admin ----------
  {
    const db = makeDb();
    const me = db.profiles[2]; // U2, role 'admin'
    const { window, doc, sleep } = await boot(me, db, errors);
    check("F boot: app visible", !doc.getElementById("appView").classList.contains("hidden"));
    doc.getElementById("menuAdminBtn").click();
    await sleep(700);
    check("F: admin page opens for plain admin", !doc.getElementById("page-admin").classList.contains("hidden"));
    check("F: Messages tab hidden for plain admin", doc.getElementById("adminMessagesTabBtn").classList.contains("hidden"));
    check("F: Settings tab hidden for plain admin", doc.getElementById("adminSettingsTabBtn").classList.contains("hidden"));
    check("F: Stories tab visible for plain admin", !doc.querySelector('#adminTabs [data-atab="stories"]').classList.contains("hidden"));
    doc.querySelector('#adminTabs [data-atab="stories"]').click();
    await sleep(600);
    check("F: stories tab lists stories for plain admin", doc.querySelectorAll("#adminStoryList .person-row").length === 2);
    doc.querySelector('#adminTabs [data-atab="users"]').click();
    await sleep(500);
    const u1RowF = [...doc.querySelectorAll("#adminUserList .person-row")].find((r) => r.textContent.indexOf("@regular_user") !== -1);
    check("F: U1 row found", !!u1RowF);
    check("F: NO Delete account button for plain admin", !!u1RowF && !btnByText(u1RowF, "Delete account"));
    check("F: Edit button present for plain admin", !!u1RowF && !!btnByText(u1RowF, "Edit"));
    window.close();
  }

  // ---------- Scenario G: deleted account logs in (old auth, no profile) ----------
  {
    const db = makeDb();
    const ghost = { id: GHOST_ID, name: "Ghost User", username: "ghost_user", email: "ghost@test.local", created_at: iso(43200) }; // 30 days old
    const { doc } = await boot(ghost, db, errors);
    check("G: account-gone gate visible", !doc.getElementById("gateView").classList.contains("hidden"));
    check("G: gate title is Account no longer exists", doc.getElementById("gateTitle").textContent === "Account no longer exists", doc.getElementById("gateTitle").textContent);
    check("G: app never opens", doc.getElementById("appView").classList.contains("hidden"));
    check("G: no fallback profile was created", !db.profiles.some((p) => p.id === GHOST_ID));
  }

  // ---------- Scenario H: brand-new auth account, trigger missed profile ----------
  {
    const db = makeDb();
    const newbie = { id: NEW_ID, name: "New User", username: "new_user", email: "new@test.local", created_at: new Date().toISOString() };
    const { doc } = await boot(newbie, db, errors);
    check("H: new signup fallback creates profile", db.profiles.some((p) => p.id === NEW_ID));
    check("H: app opens for new user", !doc.getElementById("appView").classList.contains("hidden"));
    check("H: gate stays hidden", doc.getElementById("gateView").classList.contains("hidden"));
  }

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
