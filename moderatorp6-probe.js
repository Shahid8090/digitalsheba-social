#!/usr/bin/env node
/* P6 probe: group moderator + post approval — behavioural via jsdom + static migration v63. */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");
const DIR = __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(DIR, "migration-v63.sql"), "utf8");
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
const GID = "ffffffff-0000-1111-2222-333333333333";
const MOD = { id: "33333333-4444-5555-6666-777777777777", name: "Mod Person", username: "mod_person", avatar_url: null, verified: false };
function mkPost(id, content, status, ago) {
  return { id, user_id: PEER.id, content, image_url: null, video_url: null, audio_url: null,
    visibility: "public", status, is_pinned: false, is_edited: false, group_id: GID, page_id: null,
    profiles: { ...PEER }, likes: [], comments: [], poll_options: [], poll_votes: [],
    created_at: new Date(now - ago).toISOString() };
}
const DB = {
  profiles: [{ ...ME }, { ...PEER }, { ...MOD }],
  groups: [{ id: GID, name: "Test Group", description: "d", privacy: "private", rules: "",
    post_approval: true, created_by: ME.id, created_at: new Date(now - 86400000).toISOString() }],
  group_members: [
    { id: "m1", group_id: GID, user_id: ME.id, role: "admin", created_at: new Date(now - 8000).toISOString(), profiles: { ...ME } },
    { id: "m2", group_id: GID, user_id: PEER.id, role: "member", created_at: new Date(now - 7000).toISOString(), profiles: { ...PEER } },
    { id: "m3", group_id: GID, user_id: MOD.id, role: "moderator", created_at: new Date(now - 6000).toISOString(), profiles: { ...MOD } },
  ],
  group_join_requests: [
    { id: "jr1", group_id: GID, user_id: "44444444-5555-6666-7777-888888888888", created_at: new Date(now - 5000).toISOString() },
  ],
  posts: [mkPost("gp1", "published group post", "published", 3000),
          mkPost("gp2", "pending group post xyz", "pending", 2000),
          mkPost("gp3", "second pending post", "pending", 1000)],
  notifications: [],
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
  rpc: async (fn, args) => {
    if (fn === "my_blockers") return { data: [], error: null };
    if (fn === "set_group_member_role") {
      const m = DB.group_members.find((x) => x.group_id === args.p_group_id && x.user_id === args.p_user_id);
      if (!m) return { data: false, error: null };
      m.role = args.p_role; return { data: true, error: null };
    }
    if (fn === "approve_group_post") {
      const p = DB.posts.find((x) => x.id === args.p_post_id && x.status === "pending");
      if (!p) return { data: false, error: null };
      p.status = "published"; return { data: true, error: null };
    }
    if (fn === "approve_group_join_request") {
      const i = DB.group_join_requests.findIndex((x) => x.id === args.p_request_id);
      if (i === -1) return { data: false, error: null };
      const r = DB.group_join_requests.splice(i, 1)[0];
      DB.group_members.push({ id: "m9", group_id: r.group_id, user_id: r.user_id, role: "member",
        created_at: new Date().toISOString(), profiles: { id: r.user_id, name: "New Person", username: "new_person", avatar_url: null, verified: false } });
      return { data: true, error: null };
    }
    if (fn === "group_member_counts") return { data: [{ group_id: GID, member_count: DB.group_members.length }], error: null };
    return { data: null, error: null };
  },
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
  check("migration moderator role", mig.includes("'member', 'moderator', 'admin'"));
  check("migration staff helpers", mig.includes("is_group_moderator") && mig.includes("is_group_staff"));
  check("migration role RPC admin-only", mig.includes("set_group_member_role") && mig.includes("only a group admin can change roles"));
  check("migration post approval column+pending", mig.includes("post_approval boolean") && mig.includes("'published', 'scheduled', 'pending'"));
  check("migration pending guard", mig.includes("new.status := 'pending'") && mig.includes("only group staff can approve a pending post"));
  check("migration approve RPC + staff delete", mig.includes("approve_group_post") && mig.includes("posts_delete_group_staff"));
  check("migration moderator join requests", mig.includes("is_group_staff(group_id, auth.uid())") && mig.includes("only group staff can approve requests"));
  check("migration notif kinds", mig.includes("post_pending") && mig.includes("post_approved") && mig.includes("'moderator'"));
  check("client pending card + approval toggle", html.includes('id="grpPendingCard"') && html.includes('id="grpEditPostApproval"'));
  check("i18n en+bn", (appSrc.match(/make_moderator:/g) || []).length >= 2 && (appSrc.match(/pending_posts:/g) || []).length >= 2);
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

  window.location.hash = "#group/" + GID;
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(1200);
  const memberText = () => doc.getElementById("grpMemberList").textContent;
  check("member list shows Moderator label", memberText().includes("Moderator"), memberText().slice(0, 200));
  check("published post in main list", doc.getElementById("grpPostList").textContent.includes("published group post"));
  check("pending post NOT in main list", !doc.getElementById("grpPostList").textContent.includes("pending group post xyz"));
  check("pending card visible with both posts", !doc.getElementById("grpPendingCard").classList.contains("hidden") &&
    doc.getElementById("grpPendingList").textContent.includes("pending group post xyz") &&
    doc.getElementById("grpPendingList").textContent.includes("second pending post"));
  check("join requests card visible to staff", !doc.getElementById("grpRequestsCard").classList.contains("hidden"));

  const roleBtn = doc.querySelector('[data-group-role-btn="' + PEER.id + '"]');
  check("make moderator button for member", !!roleBtn && roleBtn.textContent.includes("Make moderator"));
  roleBtn.click();
  await sleep(1200);
  check("peer now moderator in DB", DB.group_members.find((m) => m.user_id === PEER.id).role === "moderator");
  check("moderator notification sent", DB.notifications.some((n) => n.user_id === PEER.id &&
    n.type === "group_request" && n.detail === "moderator:" + GID), JSON.stringify(DB.notifications));
  const roleBtn2 = doc.querySelector('[data-group-role-btn="' + PEER.id + '"]');
  check("button flips to Remove moderator", !!roleBtn2 && roleBtn2.textContent.includes("Remove moderator"));

  const okBtn = doc.querySelector('[data-pending-approve="gp2"]');
  check("approve button on pending post", !!okBtn);
  okBtn.click();
  await sleep(1200);
  check("post published in DB", DB.posts.find((p) => p.id === "gp2").status === "published");
  check("approved post now in main list", doc.getElementById("grpPostList").textContent.includes("pending group post xyz"));
  check("post_approved notification sent", DB.notifications.some((n) => n.user_id === PEER.id &&
    n.detail === "post_approved:" + GID && n.post_id === "gp2"));

  const noBtn = doc.querySelector('[data-pending-decline="gp3"]');
  check("decline button on pending post", !!noBtn);
  noBtn.click();
  await sleep(1200);
  check("declined post deleted", !DB.posts.some((p) => p.id === "gp3"));
  check("pending card shows empty note", doc.getElementById("grpPendingList").textContent.trim() === "" &&
    !doc.getElementById("grpPendingEmpty").classList.contains("hidden"));

  const card = doc.querySelector('#grpPostList [data-post-id="gp1"]');
  check("published card present", !!card);
  const delItem = [...card.querySelectorAll(".post-menu-list button")].find((b) => b.textContent.includes("Delete post"));
  check("staff sees Delete post on other's group post", !!delItem);
  delItem.click();
  await sleep(1200);
  check("group post deleted by staff", !DB.posts.some((p) => p.id === "gp1"));

  doc.getElementById("grpEditBtn").click();
  await sleep(300);
  check("approval checkbox checked", doc.getElementById("grpEditPostApproval").checked === true);
  doc.getElementById("grpEditPostApproval").checked = false;
  doc.getElementById("grpEditSave").click();
  await sleep(1200);
  check("post_approval saved off", DB.groups[0].post_approval === false);

  console.log("--- unique errors (" + errors.length + ") ---");
  [...new Set(errors.map((e) => String(e).split("\n")[0].slice(0, 220)))].forEach((e) => console.log(" * " + e));
  console.log(errors.length ? "RESULT: FAIL" : "RESULT: PASS");
  window.close();
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(2); });
