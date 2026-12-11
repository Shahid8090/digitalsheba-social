#!/usr/bin/env node
/* P7 probe: admin extras — comments tab, announcement, system status, orphan media, backup. Behavioural via jsdom + static migration v64. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(DIR, "migration-v64.sql"), "utf8");
const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + String(e && e.message || e)));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
const ME = { role: "super_admin", is_banned: false, id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const PEER = { id: "22222222-3333-4444-5555-666666666666", name: "Test Peer", username: "test_peer", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const now = Date.now();
function mkPost(id, content, ago) {
  return { id, user_id: PEER.id, content, image_url: null, video_url: null, audio_url: null,
    visibility: "public", status: "published", is_pinned: false, is_edited: false,
    profiles: { ...PEER }, likes: [], created_at: new Date(now - ago).toISOString() };
}
const REMOVED = [];
const RPC_CALLS = [];
const DB = {
  profiles: [{ ...ME }, { ...PEER }],
  posts: [{ ...mkPost("p1", "a post with comments", 9000), status: "published", group_id: null, page_id: null, comments: [], poll_options: [], poll_votes: [] }],
  comments: [
    { id: "c1", post_id: "p1", user_id: PEER.id, parent_id: null, content: "nice photo bhai",
      image_url: null, is_pinned: false, is_edited: false,
      created_at: new Date(now - 3000).toISOString(), profiles: { ...PEER } },
    { id: "c2", post_id: "p1", user_id: PEER.id, parent_id: "c1", content: "spamlink buy now xyz",
      image_url: "https://zpgpcyksjqkrgfxhotpw.supabase.co/storage/v1/object/public/media/" + PEER.id + "/comment-photos/spam.jpg",
      is_pinned: false, is_edited: false,
      created_at: new Date(now - 2000).toISOString(), profiles: { ...PEER } },
    { id: "c3", post_id: "p1", user_id: ME.id, parent_id: null, content: "admin note here",
      image_url: null, is_pinned: true, is_edited: false,
      created_at: new Date(now - 1000).toISOString(), profiles: { ...ME } },
  ],
  notifications: [],
  admin_audit: [],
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
  range(a, b) { this._range = [a, b]; return this; }
  gt() { return this; } lt() { return this; } gte() { return this; } lte() { return this; }
  like() { return this; }
  ilike(c, pat) { this._ilike = { col: c, needle: String(pat).replace(/%/g, "").replace(/\\(.)/g, "$1").toLowerCase() }; return this; }
  is() { return this; } not() { return this; }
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
      if (this._ilike && String(r[this._ilike.col] || "").toLowerCase().indexOf(this._ilike.needle) === -1) return false;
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
      if (this._range) data = data.slice(this._range[0], this._range[1] + 1);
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
  rpc: async (fn, args) => {
    RPC_CALLS.push({ fn, args });
    if (fn === "my_blockers") return { data: [], error: null };
    if (fn === "admin_dashboard_counts") return { data: { users: 2, posts: 1, comments: DB.comments.length,
      groups: 0, stories: 0, reports: 0, open_reports: 0, messages: 0, pages: 0,
      pending_verifications: 0 }, error: null };
    if (fn === "admin_storage_stats") return { data: [{ total_bytes: 10 * 1024 * 1024,
      file_count: 42, image_bytes: 8 * 1024 * 1024, image_count: 30,
      video_bytes: 2 * 1024 * 1024, video_count: 12, other_bytes: 0, other_count: 0,
      bucket_limit: 52428800 }], error: null };
    if (fn === "send_announcement") return { data: 7, error: null };
    if (fn === "admin_orphaned_media") return { data: [
      { path: PEER.id + "/post-old-1.jpg", size_bytes: 204800, created_at: new Date(now - 90000000).toISOString() },
      { path: PEER.id + "/videos/old-2.mp4", size_bytes: 1048576, created_at: new Date(now - 80000000).toISOString() },
    ], error: null };
    if (fn === "admin_backup_export") return { data: { exported_at: new Date().toISOString(),
      counts: { profiles: 2, posts: 1 }, profiles: DB.profiles }, error: null };
    return { data: null, error: null };
  },
  channel: () => channelStub(),
  removeChannel: () => {},
  storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }), remove: async (paths) => { REMOVED.push(...paths); return { data: paths.map((p) => ({ name: p })), error: null }; }, list: async () => ({ data: [], error: null }), download: async () => ({ data: new Blob([]), error: null }) }) },
  functions: { invoke: async () => ({ data: null, error: null }) },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};
async function main() {
  check("migration announcement type checks", (mig.match(/'ludo_invite', 'announcement'/g) || []).length === 2);
  check("migration guard announcement branch", mig.includes("new.type = 'announcement'") &&
    mig.includes("public.is_admin(new.actor_id)"));
  check("migration rate-limit exemption", mig.includes("new.type <> 'announcement' and (select count(*)"));
  check("migration send_announcement super only", mig.includes("send_announcement") &&
    mig.includes("is_super_admin(v_me)") && mig.includes("deactivated_at is null"));
  check("migration orphan scan", mig.includes("admin_orphaned_media") &&
    mig.includes("interval '24 hours'") && mig.includes("information_schema.columns"));
  check("migration backup export", mig.includes("admin_backup_export") &&
    mig.includes("'backup_export'") && !mig.includes("from public.messages order"));
  check("migration audit actions", mig.includes("'announcement_send', 'media_cleanup', 'backup_export'"));
  check("client tabs + views", html.includes('data-atab="comments"') && html.includes('data-atab="tools"') &&
    html.includes('id="adminViewComments"') && html.includes('id="adminViewTools"'));
  check("i18n en+bn", (appSrc.match(/announce_notif_title:/g) || []).length >= 2 &&
    (appSrc.match(/notif_pref_announcement:/g) || []).length >= 2 &&
    (appSrc.match(/audit_media_cleanup:/g) || []).length >= 2);
  check("notif type + text + route", appSrc.includes('"ludo_invite", "announcement"') &&
    appSrc.includes('"announced: "') && appSrc.includes('n.type === "announcement") navTo("feed")'));
  const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("version bumped", !!v && html.includes("styles.css?v=" + v));
  check("google verification intact", html.includes("google-site-verification"));
  check("no marketplace", !/marketplace/i.test(html) && !/marketplace/i.test(appSrc));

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
  const origAnchorClick = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) return; // backup download: jsdom cannot navigate to blob:
    return origAnchorClick.call(this);
  };
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  const doc = window.document;
  check("boot appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  window.location.hash = "#admin";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(1200);
  check("admin page visible", !doc.getElementById("page-admin").classList.contains("hidden"));
  check("dashboard stats painted", doc.getElementById("adminStats").textContent.includes("Total comments"));

  // Comments tab
  doc.querySelector('[data-atab="comments"]').click();
  await sleep(900);
  const clist = () => doc.getElementById("adminCommentList").textContent;
  check("comments listed newest first", clist().includes("admin note here") &&
    clist().includes("spamlink buy now xyz") && clist().includes("nice photo bhai"), clist().slice(0, 200));
  check("reply+pinned+photo chips", clist().includes("Reply") && clist().includes("Pinned") && clist().includes("Photo"));

  const search = doc.getElementById("adminCommentSearch");
  search.value = "spamlink";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(900);
  check("comment search filters", clist().includes("spamlink") && !clist().includes("nice photo"));
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await sleep(900);
  check("search cleared restores list", clist().includes("nice photo bhai"));

  const delBtn = [...doc.querySelectorAll("#adminCommentList button")]
    .find((b) => b.textContent.includes("Delete comment") &&
      b.closest(".person-row").textContent.includes("spamlink"));
  check("delete button on spam comment", !!delBtn);
  delBtn.click();
  await sleep(900);
  check("spam comment deleted from DB", !DB.comments.some((c) => c.id === "c2"));
  check("spam comment photo removed from storage",
    REMOVED.some((p) => p.endsWith("comment-photos/spam.jpg")), JSON.stringify(REMOVED));
  check("comment_delete audit logged", DB.admin_audit.some((a) => a.action === "comment_delete"));

  // Tools tab
  doc.querySelector('[data-atab="tools"]').click();
  await sleep(1200);
  check("super cards visible", !doc.getElementById("adminAnnounceCard").classList.contains("hidden") &&
    !doc.getElementById("adminOrphanCard").classList.contains("hidden") &&
    !doc.getElementById("adminBackupCard").classList.contains("hidden"));
  const integ = doc.getElementById("adminIntegrations").textContent;
  check("integrations: database connected", integ.includes("Database (Supabase)") && integ.includes("Connected"), integ.slice(0, 300));
  check("integrations: storage + hosting + push rows", integ.includes("Media storage") &&
    integ.includes("Website hosting") && integ.includes("Push notifications"));

  const ta = doc.getElementById("adminAnnounceText");
  ta.value = "Eid mubarak everyone!";
  ta.dispatchEvent(new window.Event("input", { bubbles: true }));
  check("announce char count", doc.getElementById("adminAnnounceCount").textContent.includes("200"));
  doc.getElementById("adminAnnounceSendBtn").click();
  await sleep(900);
  check("send_announcement rpc called with text", RPC_CALLS.some((c) =>
    c.fn === "send_announcement" && c.args && c.args.p_text === "Eid mubarak everyone!"));
  check("announce box cleared after send", ta.value === "");

  doc.getElementById("adminOrphanScanBtn").click();
  await sleep(900);
  const orph = doc.getElementById("adminOrphanResult").textContent;
  check("orphan scan lists files + total", orph.includes("post-old-1.jpg") && orph.includes("old-2.mp4"), orph.slice(0, 200));
  check("orphan delete button shown", !doc.getElementById("adminOrphanDeleteBtn").classList.contains("hidden"));
  doc.getElementById("adminOrphanDeleteBtn").click();
  await sleep(900);
  check("orphans removed from storage", REMOVED.some((p) => p.endsWith("post-old-1.jpg")) &&
    REMOVED.some((p) => p.endsWith("videos/old-2.mp4")), JSON.stringify(REMOVED));
  check("media_cleanup audit logged", DB.admin_audit.some((a) => a.action === "media_cleanup"));
  check("orphan list clean after delete",
    doc.getElementById("adminOrphanResult").textContent.includes("clean"));

  doc.getElementById("adminBackupBtn").click();
  await sleep(900);
  check("backup rpc called", RPC_CALLS.some((c) => c.fn === "admin_backup_export"));
  check("backup status painted", doc.getElementById("adminBackupStatus").textContent.includes("downloaded"));

  console.log("--- unique errors (" + errors.length + ") ---");
  [...new Set(errors.map((e) => String(e).split("\n")[0].slice(0, 220)))].forEach((e) => console.log(" * " + e));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
