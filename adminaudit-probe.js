#!/usr/bin/env node
/* DigitalSheba — Admin completion probe (batch-2 item 16, v8.7).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A) super_admin: Dashboard paints the storage card from the
 *     admin_storage_stats rpc (512 MB of 1 GB, 50% bar, image/video/other
 *     breakdown, bucket limit line, 50 MB platform-cap note)
 *  B) Audit Log tab (super_admin only) lists fixture entries with actor +
 *     action label + detail; every panel action writes an admin_audit row:
 *     ban, verify, role change, delete-all-content, post delete, report
 *     dismiss, site-name change — then the Audit tab shows all of them
 *  C) plain admin: Audit tab button hidden, clicking it falls back to the
 *     dashboard; the storage card still paints
 * Also checks the static files (migration v26, markup, CSS, i18n).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node adminaudit-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v26.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v26.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const NOW = Date.now();
const H = 3600 * 1000;
const iso = (minsAgo) => new Date(NOW - minsAgo * 60000).toISOString();
const ADMIN = { id: "aaaaaaaa-1111-2222-3333-444444444444", name: "Shahid Hossen", username: "shahid_official", email: "admin@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, role: "super_admin", is_banned: false, created_at: iso(9000) };
const U1 = { id: "bbbbbbbb-1111-2222-3333-444444444444", name: "Regular User", username: "regular_user", email: "user1@test.local", avatar_url: null, cover_url: null, city: "Sylhet", bio: "just a user", verified: false, show_active: true, role: "user", is_banned: false, created_at: iso(8000) };
const U2 = { id: "cccccccc-1111-2222-3333-444444444444", name: "Helper Admin", username: "helper_admin", email: "user2@test.local", avatar_url: null, cover_url: null, city: "", bio: "", verified: false, show_active: true, role: "admin", is_banned: false, created_at: iso(7000) };
const ALL_PROFILES = [ADMIN, U1, U2];
const FAKE_POSTS = [
  { id: "dddddddd-1111-2222-3333-444444444444", user_id: U1.id, content: "U1 first post", image_url: null, video_url: null, created_at: iso(300), visibility: "public", shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, profiles: { id: U1.id, name: U1.name, username: U1.username, avatar_url: null, verified: false } },
];
const FAKE_STORIES = [
  { id: "77770000-1111-2222-3333-444444444444", user_id: U1.id, image_url: "https://example.com/s1.jpg", created_at: iso(45), profiles: { id: U1.id, name: U1.name, username: U1.username, avatar_url: null, verified: false } },
];
const FAKE_GROUPS = [
  { id: "99990000-1111-2222-3333-444444444444", name: "U1 Group", description: "owned by U1", privacy: "public", created_by: U1.id, created_at: iso(5000) },
];
const FAKE_GROUP_MEMBERS = [
  { id: "gm1", group_id: FAKE_GROUPS[0].id, user_id: U1.id, role: "admin", created_at: iso(5000) },
];
const FAKE_REPORTS = [
  { id: "r1", reporter_id: U1.id, post_id: FAKE_POSTS[0].id, reason: "Spam", status: "open", created_at: iso(80) },
];
const FAKE_AUDIT = [
  { id: "a1", actor_id: ADMIN.id, action: "user_ban", target_type: "user", target_id: U1.id, detail: "@regular_user", created_at: iso(10) },
  { id: "a2", actor_id: ADMIN.id, action: "settings_change", target_type: "settings", target_id: null, detail: "site_name → ChatKoro", created_at: iso(5) },
];
const FAKE_STORAGE = {
  total_bytes: 536870912, file_count: 120,
  image_bytes: 419430400, image_count: 100,
  video_bytes: 134217728, video_count: 15,
  other_bytes: 8388608, other_count: 5,
  bucket_limit: 52428800,
};
const FAKE_SETTINGS = [
  { key: "site_name", value: "DigitalSheba" }, { key: "announcement", value: "" },
  { key: "maintenance", value: "off" }, { key: "signups", value: "open" },
];
const INSERTS = []; // every sb insert: { table, row }
const UPDATES = []; // every sb update: { table, patch, eqs }
const DELETES = []; // every sb delete: { table, eqs }
const UPSERTS = []; // every sb upsert: { table, row, opts }
const RPC_CALLS = []; // every sb rpc: { fn, args }

function fixtureRows(table) {
  if (table === "profiles") return ALL_PROFILES.map((p) => ({ ...p }));
  if (table === "posts") return FAKE_POSTS.map((p) => ({ ...p }));
  if (table === "stories") return FAKE_STORIES.map((p) => ({ ...p }));
  if (table === "groups") return FAKE_GROUPS.map((p) => ({ ...p }));
  if (table === "group_members") return FAKE_GROUP_MEMBERS.map((p) => ({ ...p }));
  if (table === "reports") return FAKE_REPORTS.map((p) => ({ ...p }));
  if (table === "admin_audit") return FAKE_AUDIT.map((p) => ({ ...p }));
  if (table === "site_settings") return FAKE_SETTINGS.map((p) => ({ ...p }));
  return [];
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._eqs = {}; this._neq = {}; this._in = null; this._or = null; this._not = null; this._order = null; this._deleted = false; this._op = null; this._payload = null; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq(col, val) { this._neq[col] = val; return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; }
  not(col, op, val) { this._not = { col, op, val }; return this; }
  or(expr) { this._or = expr; return this; }
  match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) {
    INSERTS.push({ table: this.table, row: row || null });
    if (this.table === "admin_audit" && row) {
      FAKE_AUDIT.unshift({ id: "a-new-" + INSERTS.length, actor_id: row.actor_id, action: row.action, target_type: row.target_type || null, target_id: row.target_id || null, detail: row.detail || null, created_at: new Date().toISOString() });
    }
    return this;
  }
  update(patch) { this._op = "update"; this._payload = patch; return this; }
  delete() { this._deleted = true; return this; }
  upsert(row, opts) { UPSERTS.push({ table: this.table, row: row || null, opts: opts || null }); return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }
  then(res) {
    if (this._deleted) {
      DELETES.push({ table: this.table, eqs: Object.assign({}, this._eqs) });
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, patch: this._payload, eqs: Object.assign({}, this._eqs) });
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...ADMIN };
      } else data = null;
    } else {
      data = fixtureRows(this.table);
      Object.keys(this._eqs).forEach((c) => { data = data.filter((r) => String(r[c]) === String(this._eqs[c])); });
      Object.keys(this._neq).forEach((c) => { data = data.filter((r) => String(r[c]) !== String(this._neq[c])); });
      if (this._in) data = data.filter((r) => this._in.vals.indexOf(r[this._in.col]) !== -1);
      if (this._not && this._not.op === "in" && typeof this._not.val === "string") {
        const vals = this._not.val.replace(/^\(|\)$/g, "").split(",").filter(Boolean);
        data = data.filter((r) => vals.indexOf(String(r[this._not.col])) === -1);
      }
      if (this._order) data.sort((a, b) => this._order.asc ? (a.created_at < b.created_at ? -1 : 1) : (a.created_at > b.created_at ? -1 : 1));
    }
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
  return ch;
}
function makeStub(meProfile) {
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
    },
    from: (table) => new Query(table),
    rpc: async (fn, args) => {
      RPC_CALLS.push({ fn, args: args || null });
      if (fn === "admin_storage_stats") return { data: [{ ...FAKE_STORAGE }], error: null };
      if (fn === "notif_type_enabled") return { data: true, error: null };
      return { data: null, error: null };
    },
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

async function boot(meProfile) {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => makeStub(meProfile) };
  window.confirm = () => true;
  window.prompt = () => "regular_user";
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
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

function navTo(window, hash) {
  window.location.hash = "#" + hash;
  window.dispatchEvent(new window.Event("hashchange"));
}
function userRow(doc, username) {
  return [...doc.querySelectorAll("#adminUserList .person-row")].find((r) => r.textContent.indexOf("@" + username) !== -1);
}
function rowButton(row, label) {
  return [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
}
function auditInsert(action) {
  return INSERTS.find((i) => i.table === "admin_audit" && i.row && i.row.action === action);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const vm = html.match(/styles\.css\?v=(\d+)/);
  const ver = vm && vm[1];
  check("?v= cache-buster in index.html", !!ver && html.indexOf("app.js?v=" + ver) !== -1);
  check("sw.js CACHE_VERSION + SHELL ?v= match index", !!ver && swSrc.indexOf('CACHE_VERSION = "v' + ver + '"') !== -1 && swSrc.indexOf("styles.css?v=" + ver) !== -1 && swSrc.indexOf("app.js?v=" + ver) !== -1);
  check("admin markup: audit tab + view + storage card",
    html.indexOf('id="adminAuditTabBtn"') !== -1 && html.indexOf('data-atab="audit"') !== -1 &&
    html.indexOf('id="adminViewAudit"') !== -1 && html.indexOf('id="adminAuditList"') !== -1 &&
    html.indexOf('id="adminStorageCard"') !== -1);
  check("app.js has audit + storage code",
    appSrc.indexOf("logAdminAudit") !== -1 && appSrc.indexOf("admin_audit") !== -1 &&
    appSrc.indexOf("loadAdminAudit") !== -1 && appSrc.indexOf("admin_storage_stats") !== -1 &&
    appSrc.indexOf("loadAdminStorage") !== -1 && appSrc.indexOf("paintAdminStorage") !== -1 &&
    appSrc.indexOf("fmtBytes") !== -1 && appSrc.indexOf("STORAGE_QUOTA_BYTES") !== -1 &&
    appSrc.indexOf("auditActionLabel") !== -1);
  check("i18n audit + storage keys (en+bn)",
    appSrc.indexOf('audit_log: "Audit Log"') !== -1 && appSrc.indexOf('audit_log: "অডিট লগ"') !== -1 &&
    appSrc.indexOf('storage_usage: "Storage usage"') !== -1 && appSrc.indexOf('storage_usage: "স্টোরেজ ব্যবহার"') !== -1 &&
    appSrc.indexOf('storage_platform_cap: "Supabase free plan caps any single upload at 50 MB"') !== -1 &&
    appSrc.indexOf('audit_user_ban: "Banned user"') !== -1 && appSrc.indexOf('audit_settings_change: "Changed site setting"') !== -1);
  check("CSS storage classes present",
    css.indexOf(".storage-card") !== -1 && css.indexOf(".storage-bar") !== -1 &&
    css.indexOf(".storage-fill") !== -1 && css.indexOf(".storage-row") !== -1);
  check("migration-v26.sql: audit table + 2 policies + functions",
    migration.indexOf("admin_audit") !== -1 &&
    migration.indexOf("admin_audit_select_super_admin") !== -1 &&
    migration.indexOf("admin_audit_insert_admin") !== -1 &&
    migration.indexOf("admin_audit_action_check") !== -1 &&
    migration.indexOf("is_super_admin") !== -1 &&
    migration.indexOf("admin_storage_stats") !== -1 &&
    migration.indexOf("storage.objects") !== -1 &&
    migration.indexOf("storage.buckets") !== -1 &&
    migration.indexOf("raise exception 'admin only'") !== -1 &&
    migration.indexOf("'user_ban', 'user_unban', 'verify', 'unverify', 'role_change'") !== -1 &&
    (migration.match(/::bigint/g) || []).length >= 8 && // 4 size casts + 4 sum casts (sum(bigint) is numeric — uncast sums error 42804)
    migration.indexOf("file_size_limit") !== -1);

  // ---------- live checks: super_admin ----------
  const window = await boot(ADMIN);
  const doc = window.document;
  check("boot A (super_admin): no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));

  navTo(window, "admin");
  await sleep(900);
  const statNums = [...doc.querySelectorAll("#adminStats .stat-num")].map((x) => x.textContent);
  check("dashboard: 9 stat cards render", statNums.length === 9, "got " + statNums.length);
  const card = doc.getElementById("adminStorageCard");
  check("dashboard: storage card painted", !!card && card.textContent.indexOf("Storage usage") !== -1,
    card ? card.textContent.slice(0, 80) : "no card");
  check("dashboard: storage shows 512 MB of 1 GB used (50%)",
    !!card && card.textContent.indexOf("512 MB of 1 GB used") !== -1 && card.textContent.indexOf("50%") !== -1,
    card ? card.textContent.slice(0, 120) : "no card");
  const fill = card ? card.querySelector(".storage-fill") : null;
  check("dashboard: storage bar width 50%", !!fill && fill.style.width === "50%",
    fill ? ("width=" + fill.style.width) : "no fill");
  check("dashboard: storage breakdown images/videos/other",
    !!card && card.textContent.indexOf("400 MB") !== -1 && card.textContent.indexOf("100 files") !== -1 &&
    card.textContent.indexOf("128 MB") !== -1 && card.textContent.indexOf("15 files") !== -1 &&
    card.textContent.indexOf("8 MB") !== -1 && card.textContent.indexOf("5 files") !== -1,
    card ? card.textContent.slice(0, 200) : "no card");
  check("dashboard: upload limit lines (bucket 50 MB + platform cap)",
    !!card && card.textContent.indexOf("Bucket limit: 50 MB per file") !== -1 &&
    card.textContent.indexOf("Supabase free plan caps any single upload at 50 MB") !== -1,
    card ? card.textContent.slice(0, 300) : "no card");
  check("dashboard: admin_storage_stats rpc called",
    RPC_CALLS.some((c) => c.fn === "admin_storage_stats"));

  // Audit tab visible for super_admin; lists the 2 fixture entries
  const auditBtn = doc.getElementById("adminAuditTabBtn");
  check("audit tab button visible for super_admin", !!auditBtn && !auditBtn.classList.contains("hidden"));
  if (auditBtn) { auditBtn.click(); await sleep(700); }
  const auditRows = [...doc.querySelectorAll("#adminAuditList .person-row")];
  check("audit list renders 2 fixture entries", auditRows.length === 2, "got " + auditRows.length);
  check("audit rows show actor + action labels",
    auditRows.length === 2 && auditRows[0].textContent.indexOf("Shahid Hossen") !== -1 &&
    auditRows[0].textContent.indexOf("Changed site setting") !== -1 &&
    auditRows[1].textContent.indexOf("Banned user") !== -1 &&
    auditRows[1].textContent.indexOf("@regular_user") !== -1,
    auditRows.map((r) => r.textContent.slice(0, 60)).join(" || "));

  // Users tab: ban -> verify -> make admin -> delete all content
  const usersBtn = doc.querySelector('#adminTabs [data-atab="users"]');
  if (usersBtn) { usersBtn.click(); await sleep(700); }
  let row = userRow(doc, "regular_user");
  check("users tab: Regular User row present", !!row);
  const banBtn = row ? rowButton(row, "Ban") : null;
  check("users tab: Ban button present", !!banBtn);
  if (banBtn) { banBtn.click(); await sleep(500); }
  const banIns = auditInsert("user_ban");
  check("ban writes admin_audit user_ban (actor me, target U1)",
    !!banIns && banIns.row.actor_id === ADMIN.id && banIns.row.target_id === U1.id && banIns.row.target_type === "user",
    banIns ? JSON.stringify(banIns.row) : "no insert");
  row = userRow(doc, "regular_user");
  check("ban repaints row with Unban", !!row && !!rowButton(row, "Unban"));
  const verifyBtn = row ? rowButton(row, "Verify") : null;
  if (verifyBtn) { verifyBtn.click(); await sleep(500); }
  check("verify writes admin_audit verify", !!auditInsert("verify"));
  row = userRow(doc, "regular_user");
  const makeAdminBtn = row ? rowButton(row, "Make admin") : null;
  check("users tab: Make admin button present (super_admin)", !!makeAdminBtn);
  if (makeAdminBtn) { makeAdminBtn.click(); await sleep(500); }
  const roleIns = auditInsert("role_change");
  check("role change writes admin_audit role_change with old → new",
    !!roleIns && roleIns.row.detail === "user → admin (@regular_user)",
    roleIns ? JSON.stringify(roleIns.row) : "no insert");
  row = userRow(doc, "regular_user");
  const delAllBtn = row ? rowButton(row, "Delete all content") : null;
  check("users tab: Delete all content button present", !!delAllBtn);
  if (delAllBtn) { delAllBtn.click(); await sleep(600); }
  check("delete-all-content writes admin_audit content_delete", !!auditInsert("content_delete"));

  // Posts tab: delete post
  const postsBtn = doc.querySelector('#adminTabs [data-atab="posts"]');
  if (postsBtn) { postsBtn.click(); await sleep(700); }
  const postRow = [...doc.querySelectorAll("#adminPostList .person-row")].find((r) => r.textContent.indexOf("U1 first post") !== -1);
  check("posts tab: U1 post row present", !!postRow);
  const delPostBtn = postRow ? rowButton(postRow, "Delete post") : null;
  if (delPostBtn) { delPostBtn.click(); await sleep(500); }
  const postIns = auditInsert("post_delete");
  check("post delete writes admin_audit post_delete",
    !!postIns && postIns.row.target_id === FAKE_POSTS[0].id && postIns.row.target_type === "post",
    postIns ? JSON.stringify(postIns.row) : "no insert");

  // Reports tab: dismiss
  const reportsBtn = doc.querySelector('#adminTabs [data-atab="reports"]');
  if (reportsBtn) { reportsBtn.click(); await sleep(700); }
  const repRow = [...doc.querySelectorAll("#adminReportList .person-row")].find((r) => r.textContent.indexOf("Spam") !== -1);
  check("reports tab: Spam report row present", !!repRow);
  const disBtn = repRow ? rowButton(repRow, "Dismiss") : null;
  if (disBtn) { disBtn.click(); await sleep(500); }
  check("report dismiss writes admin_audit report_dismiss",
    !!auditInsert("report_dismiss") && auditInsert("report_dismiss").row.target_id === "r1");

  // Settings tab: rename site
  const settingsBtn = doc.querySelector('#adminTabs [data-atab="settings"]');
  if (settingsBtn) { settingsBtn.click(); await sleep(500); }
  const nameInput = doc.getElementById("setSiteName");
  check("settings: site name input present", !!nameInput);
  if (nameInput) {
    nameInput.value = "ChatKoro";
    const saveBtn = doc.getElementById("setSiteNameSave");
    if (saveBtn) { saveBtn.click(); await sleep(500); }
  }
  const setIns = auditInsert("settings_change");
  check("site-name save writes admin_audit settings_change",
    !!setIns && setIns.row.detail === "site_name → ChatKoro",
    setIns ? JSON.stringify(setIns.row) : "no insert");

  // Audit tab now shows all 9 entries (2 fixtures + 7 new), newest first
  if (auditBtn) { auditBtn.click(); await sleep(700); }
  const auditRows2 = [...doc.querySelectorAll("#adminAuditList .person-row")];
  check("audit list now shows 9 entries", auditRows2.length === 9, "got " + auditRows2.length);
  check("audit list newest first: settings_change on top",
    auditRows2.length >= 1 && auditRows2[0].textContent.indexOf("Changed site setting") !== -1 &&
    auditRows2[0].textContent.indexOf("site_name → ChatKoro") !== -1,
    auditRows2.length ? auditRows2[0].textContent.slice(0, 80) : "no rows");

  check("boot A: no window errors at end", errors.length === 0, errors.slice(0, 3).join(" | "));

  // ---------- live checks: plain admin ----------
  const errorsB = [];
  const windowB = await boot(U2);
  const docB = windowB.document;
  navTo(windowB, "admin");
  await sleep(900);
  const auditBtnB = docB.getElementById("adminAuditTabBtn");
  check("plain admin: audit tab button hidden", !!auditBtnB && auditBtnB.classList.contains("hidden"));
  const cardB = docB.getElementById("adminStorageCard");
  check("plain admin: storage card still paints",
    !!cardB && cardB.textContent.indexOf("512 MB of 1 GB used") !== -1,
    cardB ? cardB.textContent.slice(0, 80) : "no card");
  if (auditBtnB) { auditBtnB.click(); await sleep(400); }
  check("plain admin: clicking audit tab falls back to dashboard",
    docB.getElementById("adminViewAudit").classList.contains("hidden") &&
    !docB.getElementById("adminViewDashboard").classList.contains("hidden"));
  check("boot B: no window errors", errorsB.length === 0 && errors.length === 0,
    errors.slice(0, 3).join(" | "));

  console.log("\n" + (errors.length ? "FAIL (" + errors.length + " errors)" : "PASS") +
    " — adminaudit-probe: " + (errors.length ? "see FAIL lines above" : "all checks passed"));
  process.exit(errors.length ? 1 : 0);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
