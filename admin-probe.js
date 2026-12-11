#!/usr/bin/env node
/* DigitalSheba — Super Admin (v7.0) functional probe.
 * Boots the real app in jsdom against a mini in-memory Supabase stub and
 * drives the admin system end-to-end:
 *  A) super_admin: Menu Admin Panel row visible; #admin opens; dashboard
 *     counts render; Users verify/ban/role updates hit profiles with the
 *     right payloads; self-protection (no Ban/role buttons on own row);
 *     Reports Dismiss updates reports {status:'dismissed'}; Posts-tab
 *     delete; Groups-tab delete in FK-safe order; Site Settings saves
 *     (site_name repaint, announcement, maintenance + signups upserts);
 *     admin can delete another user's comment.
 *  B) plain user: no Menu admin row; #admin route refused → feed.
 *  C) banned user: blocked by the "Account suspended" gate at login.
 *  D) maintenance on: plain user blocked by the gate; admin enters.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node admin-probe.js [dir]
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
const USER1_ID = "bbbb0000-1111-2222-3333-444444444444";
const USER2_ID = "cccc0000-1111-2222-3333-444444444444";
const POST1_ID = "dddd0000-1111-2222-3333-444444444444";
const POST2_ID = "eeee0000-1111-2222-3333-444444444444";
const CMT1_ID = "ffff0000-1111-2222-3333-444444444444";
const GROUP1_ID = "99990000-1111-2222-3333-444444444444";
const REPORT1_ID = "88880000-1111-2222-3333-444444444444";
const STORY1_ID = "77770000-1111-2222-3333-444444444444";
const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();

function makeDb(settingsOverrides) {
  const settings = Object.assign(
    { site_name: "DigitalSheba", announcement: "", maintenance: "off", signups: "open" },
    settingsOverrides || {}
  );
  return {
    profiles: [
      { id: ADMIN_ID, name: "Shahid Hossen", username: "shahid_official", email: "admin@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, role: "super_admin", is_banned: false, created_at: iso(9000) },
      { id: USER1_ID, name: "Regular User", username: "regular_user", email: "user1@test.local", avatar_url: null, cover_url: null, city: "", bio: "", verified: false, show_active: true, role: "user", is_banned: false, created_at: iso(8000) },
      { id: USER2_ID, name: "Helper Admin", username: "helper_admin", email: "user2@test.local", avatar_url: null, cover_url: null, city: "", bio: "", verified: false, show_active: true, role: "admin", is_banned: false, created_at: iso(7000) },
    ],
    posts: [
      { id: POST1_ID, user_id: USER1_ID, content: "Spammy post about miracle pills", image_url: null, video_url: null, created_at: iso(120), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null },
      { id: POST2_ID, user_id: ADMIN_ID, content: "Welcome to the site everyone", image_url: null, video_url: null, created_at: iso(60), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null },
    ],
    comments: [
      { id: CMT1_ID, post_id: POST1_ID, user_id: USER2_ID, content: "A rude comment", parent_id: null, is_edited: false, created_at: iso(30) },
    ],
    groups: [
      { id: GROUP1_ID, name: "Test Group", description: "For probing", created_by: USER1_ID, created_at: iso(5000) },
    ],
    group_members: [
      { id: "gm1", group_id: GROUP1_ID, user_id: USER1_ID, role: "admin", created_at: iso(5000) },
      { id: "gm2", group_id: GROUP1_ID, user_id: ADMIN_ID, role: "member", created_at: iso(4900) },
    ],
    reports: [
      { id: REPORT1_ID, reporter_id: USER2_ID, post_id: POST1_ID, reason: "Spam", status: "open", created_at: iso(90) },
    ],
    stories: [
      { id: STORY1_ID, user_id: USER1_ID, image_url: "https://example.com/story.jpg", created_at: iso(45) },
    ],
    site_settings: Object.keys(settings).map((k) => ({ key: k, value: settings[k] })),
    follows: [], friend_requests: [], blocks: [], saves: [], notifications: [],
    messages: [], likes: [], comment_likes: [], story_views: [], poll_options: [], poll_votes: [],
    pages: [], // v8.2: dashboard counts pages too — stub must have the table
  };
}

// ---- mini in-memory Supabase stub ----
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
    is(col, val) { this._filters.push({ col, op: "eq", val }); return this; }
    not() { return this; } like() { return this; } ilike() { return this; }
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
  const authUser = { id: meProfile.id, email: meProfile.email, user_metadata: { name: meProfile.name, username: meProfile.username } };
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
      if (fn === "admin_delete_group") {
        db.posts = db.posts.filter((r) => r.group_id !== args.p_group);
        db.group_members = db.group_members.filter((r) => r.group_id !== args.p_group);
        db.groups = db.groups.filter((r) => r.id !== args.p_group);
        log.push({ table: "rpc:admin_delete_group", op: "rpc", payload: args, eq: [] });
        return { data: true, error: null };
      }
      if (fn === "admin_delete_page") return { data: true, error: null };
      if (fn === "get_visible_profile_details") return { data: [], error: null };
      return { data: null, error: null };
    },
    channel: () => channelStub(),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
}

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
  const btnByText = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

  // ---------- Scenario A: super admin ----------
  {
    const db = makeDb();
    const me = db.profiles[0];
    const { window, doc, log, sleep } = await boot(me, db, errors);
    check("A boot: app visible", !doc.getElementById("appView").classList.contains("hidden"));
    check("A boot: gate hidden", doc.getElementById("gateView").classList.contains("hidden"));
    const menuBtn = doc.getElementById("menuAdminBtn");
    check("A: Menu shows Admin Panel row for super admin", !!menuBtn && !menuBtn.classList.contains("hidden"));
    menuBtn.click();
    await sleep(700);
    check("A: admin page opens", !doc.getElementById("page-admin").classList.contains("hidden"));

    // dashboard counts
    const stats = doc.getElementById("adminStats");
    const statNums = [...stats.querySelectorAll(".stat-num")].map((x) => x.textContent);
    check("A: dashboard renders 9 stat cards", statNums.length === 9, "got " + statNums.length);
    check("A: dashboard total users = 3", statNums[0] === "3", statNums.join(","));
    check("A: dashboard total posts = 2", statNums[1] === "2");
    check("A: dashboard open reports = 1", statNums[6] === "1");
    check("A: dashboard total messages = 0", statNums[7] === "0", statNums.join(","));
    check("A: dashboard total pages = 0", statNums[8] === "0", statNums.join(","));
    check("A: reports badge shows 1", !doc.getElementById("adminReportBadge").classList.contains("hidden") && doc.getElementById("adminReportBadge").textContent === "1");

    // users tab
    doc.querySelector('#adminTabs [data-atab="users"]').click();
    await sleep(500);
    const userRows = () => [...doc.querySelectorAll("#adminUserList .person-row")];
    const rowFor = (uname) => userRows().find((r) => r.textContent.indexOf("@" + uname) !== -1);
    check("A: users tab lists 3 users", userRows().length === 3, "got " + userRows().length);
    const u1Row = rowFor("regular_user");
    check("A: regular_user row found", !!u1Row);
    // self-protection on my own row
    const myRow = rowFor("shahid_official");
    check("A: own row has no Ban button", !!myRow && !btnByText(myRow, "Ban"));
    check("A: own row has no Make admin button", !!myRow && !btnByText(myRow, "Make admin"));
    check("A: own row has no Delete all content button", !!myRow && !btnByText(myRow, "Delete all content"));
    // verify toggle
    const verifyBtn = btnByText(u1Row, "Verify");
    check("A: Verify button on unverified user", !!verifyBtn);
    if (verifyBtn) verifyBtn.click();
    await sleep(400);
    check("A: verify issues profiles update {verified:true}", hasMutation(log, "profiles", "update", { verified: true }, { id: USER1_ID }), JSON.stringify(log.filter((m) => m.table === "profiles")));
    check("A: row repainted with Unverify", !!btnByText(rowFor("regular_user"), "Unverify"));
    // ban toggle
    const banBtn = btnByText(rowFor("regular_user"), "Ban");
    check("A: Ban button present", !!banBtn);
    if (banBtn) banBtn.click();
    await sleep(400);
    check("A: ban issues profiles update {is_banned:true}", hasMutation(log, "profiles", "update", { is_banned: true }, { id: USER1_ID }));
    check("A: row repainted with Unban + Banned chip", !!btnByText(rowFor("regular_user"), "Unban") && rowFor("regular_user").textContent.indexOf("Banned") !== -1);
    // role change
    const makeAdminBtn = btnByText(rowFor("regular_user"), "Make admin");
    check("A: Make admin button (super admin viewer)", !!makeAdminBtn);
    if (makeAdminBtn) makeAdminBtn.click();
    await sleep(400);
    check("A: role change issues profiles update {role:'admin'}", hasMutation(log, "profiles", "update", { role: "admin" }, { id: USER1_ID }));
    check("A: row repainted with Remove admin", !!btnByText(rowFor("regular_user"), "Remove admin"));

    // reports tab
    doc.querySelector('#adminTabs [data-atab="reports"]').click();
    await sleep(600);
    const repRows = () => [...doc.querySelectorAll("#adminReportList .person-row")];
    check("A: reports tab lists 1 open report", repRows().length === 1, "got " + repRows().length);
    check("A: report row shows reason Spam", repRows().length && repRows()[0].textContent.indexOf("Spam") !== -1);
    const dismissBtn = repRows().length ? btnByText(repRows()[0], "Dismiss") : null;
    check("A: Dismiss button present", !!dismissBtn);
    if (dismissBtn) dismissBtn.click();
    await sleep(400);
    check("A: dismiss updates reports {status:'dismissed'}", hasMutation(log, "reports", "update", { status: "dismissed" }, { id: REPORT1_ID }));
    check("A: report row removed + empty state", repRows().length === 0 && !doc.getElementById("adminReportEmpty").classList.contains("hidden"));

    // posts tab
    doc.querySelector('#adminTabs [data-atab="posts"]').click();
    await sleep(600);
    const postRows = () => [...doc.querySelectorAll("#adminPostList .person-row")];
    check("A: posts tab lists 2 posts", postRows().length === 2, "got " + postRows().length);
    const welcomeRow = postRows().find((r) => r.textContent.indexOf("Welcome to the site") !== -1);
    const delPostBtn = welcomeRow ? btnByText(welcomeRow, "Delete post") : null;
    check("A: Delete post button on posts tab", !!delPostBtn);
    if (delPostBtn) delPostBtn.click();
    await sleep(400);
    check("A: posts delete issued for POST2", hasMutation(log, "posts", "delete", null, { id: POST2_ID }));
    check("A: post row removed", postRows().length === 1);

    // groups tab
    doc.querySelector('#adminTabs [data-atab="groups"]').click();
    await sleep(600);
    const grpRows = () => [...doc.querySelectorAll("#adminGroupList .person-row")];
    check("A: groups tab lists 1 group", grpRows().length === 1, "got " + grpRows().length);
    check("A: group row shows 2 members + creator", grpRows().length && grpRows()[0].textContent.indexOf("2 members") !== -1 && grpRows()[0].textContent.indexOf("Regular User") !== -1, grpRows().length ? grpRows()[0].textContent : "");
    const delGrpBtn = grpRows().length ? btnByText(grpRows()[0], "Delete group") : null;
    check("A: Delete group button present", !!delGrpBtn);
    const logBefore = log.length;
    if (delGrpBtn) delGrpBtn.click();
    await sleep(500);
    const grpMutations = log.slice(logBefore).filter((m) => m.op === "rpc").map((m) => m.table);
    check("A: group delete via admin_delete_group RPC (atomic, B12)",
      grpMutations.length === 1 && grpMutations[0] === "rpc:admin_delete_group",
      grpMutations.join(" | "));
    check("A: group row removed", grpRows().length === 0);

    // site settings tab (super admin only)
    const settingsTabBtn = doc.getElementById("adminSettingsTabBtn");
    check("A: Site Settings tab visible for super admin", !!settingsTabBtn && !settingsTabBtn.classList.contains("hidden"));
    settingsTabBtn.click();
    await sleep(300);
    doc.getElementById("setSiteName").value = "MySite";
    doc.getElementById("setSiteNameSave").click();
    await sleep(400);
    check("A: site_name upsert saved", hasMutation(log, "site_settings", "upsert", { key: "site_name", value: "MySite" }));
    check("A: brand repainted in topbar", doc.querySelector("[data-brand]").textContent === "MySite", doc.getElementById("logoBtn").textContent);
    doc.getElementById("setAnnouncement").value = "Hello everyone";
    doc.getElementById("setAnnouncementSave").click();
    await sleep(400);
    check("A: announcement upsert saved", hasMutation(log, "site_settings", "upsert", { key: "announcement", value: "Hello everyone" }));
    check("A: announcement banner shows text", !doc.getElementById("announceBar").classList.contains("hidden") && doc.getElementById("announceText").textContent === "Hello everyone");
    const maintToggle = doc.getElementById("setMaintenanceToggle");
    maintToggle.checked = true;
    maintToggle.dispatchEvent(new window.Event("change"));
    await sleep(400);
    check("A: maintenance upsert {value:'on'}", hasMutation(log, "site_settings", "upsert", { key: "maintenance", value: "on" }));
    const signupToggle = doc.getElementById("setSignupsToggle");
    signupToggle.checked = false;
    signupToggle.dispatchEvent(new window.Event("change"));
    await sleep(400);
    check("A: signups upsert {value:'closed'}", hasMutation(log, "site_settings", "upsert", { key: "signups", value: "closed" }));

    // admin deletes another user's comment on a third user's post (post view;
    // admin is neither the post author nor the comment author — only the
    // isAdmin() path can offer Delete here)
    window.location.hash = "#post/" + POST1_ID;
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(900);
    const postCard1 = doc.querySelector('#singlePostWrap .post-card[data-post-id="' + POST1_ID + '"]');
    check("A: single post view renders POST1", !!postCard1);
    if (postCard1) {
      const cmtRow = [...postCard1.querySelectorAll(".comment-row")].find((r) => r.textContent.indexOf("A rude comment") !== -1);
      check("A: comment row renders", !!cmtRow);
      if (cmtRow) {
        const menuBtn = cmtRow.querySelector(".comment-menu-btn");
        check("A: admin sees comment menu on other's comment", !!menuBtn);
        if (menuBtn) {
          menuBtn.click();
          await sleep(200);
          const delItem = [...cmtRow.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.indexOf("Delete") !== -1);
          check("A: Delete item in comment menu", !!delItem);
          if (delItem) delItem.click();
          await sleep(500);
          check("A: comment delete issued", hasMutation(log, "comments", "delete", null, { id: CMT1_ID }));
        }
      }
    }
    window.close();
  }

  // ---------- Scenario B: plain user ----------
  {
    const db = makeDb();
    const me = db.profiles[1]; // regular_user, role 'user'
    const { window, doc, sleep } = await boot(me, db, errors);
    check("B boot: app visible", !doc.getElementById("appView").classList.contains("hidden"));
    const menuBtn = doc.getElementById("menuAdminBtn");
    check("B: Menu admin row hidden for plain user", !!menuBtn && menuBtn.classList.contains("hidden"));
    window.location.hash = "#admin";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(700);
    check("B: #admin refused — admin page stays hidden", doc.getElementById("page-admin").classList.contains("hidden"));
    check("B: redirected to feed", !doc.getElementById("page-feed").classList.contains("hidden"));
    const settingsTabBtn = doc.getElementById("adminSettingsTabBtn");
    check("B: settings tab button hidden", !!settingsTabBtn && settingsTabBtn.classList.contains("hidden"));
    window.close();
  }

  // ---------- Scenario C: banned user ----------
  {
    const db = makeDb();
    db.profiles[1].is_banned = true;
    const me = db.profiles[1];
    const { doc } = await boot(me, db, errors);
    check("C: banned user blocked — gate visible", !doc.getElementById("gateView").classList.contains("hidden"));
    check("C: banned user blocked — app hidden", doc.getElementById("appView").classList.contains("hidden"));
    check("C: gate title is Account suspended", doc.getElementById("gateTitle").textContent === "Account suspended", doc.getElementById("gateTitle").textContent);
  }

  // ---------- Scenario D: maintenance mode ----------
  {
    const db = makeDb({ maintenance: "on" });
    const me = db.profiles[1];
    const { doc } = await boot(me, db, errors);
    check("D: maintenance blocks plain user — gate visible", !doc.getElementById("gateView").classList.contains("hidden"));
    check("D: gate title is Under maintenance", doc.getElementById("gateTitle").textContent === "Under maintenance", doc.getElementById("gateTitle").textContent);
    check("D: app hidden during maintenance", doc.getElementById("appView").classList.contains("hidden"));
  }
  {
    const db = makeDb({ maintenance: "on" });
    const me = db.profiles[0]; // super admin
    const { doc } = await boot(me, db, errors);
    check("D: admin enters normally during maintenance", !doc.getElementById("appView").classList.contains("hidden") && doc.getElementById("gateView").classList.contains("hidden"));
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
