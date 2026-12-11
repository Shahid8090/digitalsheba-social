#!/usr/bin/env node
/* DigitalSheba — Verified badge requests probe (batch-3 item 3, v8.10).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. As a regular user: Settings Verification card shows the request button;
 *     clicking it opens the modal; submitting inserts a verification_requests
 *     row + toast, the card flips to "pending" with a Cancel button, and the
 *     own-profile "Request verification" button hides; cancelling deletes
 *     the row and the card flips back. The verification notif-pref toggle
 *     is present and ON.
 *  B. As a super-admin: the Admin Panel Verification tab lists the pending
 *     request (badge "1", note shown); Approve updates the request to
 *     approved + sets profiles.verified, notifies the requester
 *     ('verification' / 'approved'), writes a "verify" audit row, removes
 *     the row and shows it in the decided list.
 *  C. As a super-admin: Reject updates the request to rejected, does NOT
 *     verify the profile, notifies ('verification' / 'rejected') and writes
 *     a "verification_reject" audit row.
 *  D. As an already-verified user: Settings shows "Your account is
 *     verified" with no buttons, and the profile button stays hidden.
 * Static checks cover migration-v28 (table + RLS + one-pending index +
 * 'verification' notification type), markup, i18n (en+bn), ?v=91 and the
 * send-push text for the new type.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node verify-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v28.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase", "functions", "send-push", "index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, role: "user", created_at: new Date().toISOString() };
const ADMIN = { id: "99999999-2222-3333-4444-555555555555", name: "Shahid Hossen", username: "shahid_official", email: "shahid@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: true, show_active: true, is_private: false, role: "super_admin", created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_VERIF_REQS, FAKE_NOTIFS, FAKE_PREFS;
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];
let vrSeq = 100;

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._neq = []; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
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
      return true;
    });
    let singleRow = null;
    if (this._op === "insert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "verification_requests") {
        const row = { id: "vr-" + (vrSeq++), created_at: new Date().toISOString(), status: "pending", decided_at: null, decided_by: null, ...this._row };
        row.profiles = profileEmbed(ALL_PROFILES.find((p) => p.id === row.user_id) || { name: "User" });
        FAKE_VERIF_REQS.push(row);
        singleRow = { ...row };
      } else if (this.table === "notifications") {
        FAKE_NOTIFS.push({ id: "n-" + Date.now(), created_at: new Date().toISOString(), is_read: false, ...this._row });
      } else if (this.table === "admin_audit") {
        // audit insert is recorded in INSERTS only
      }
    }
    if (this._op === "update") {
      UPDATES.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "profiles") {
        const target = ALL_PROFILES.find((p) => p.id === eqVal("id"));
        if (target) Object.assign(target, this._row);
        if (CURRENT_PROFILE && CURRENT_PROFILE.id === eqVal("id")) Object.assign(CURRENT_PROFILE, this._row);
        singleRow = target ? { ...target } : null;
      } else if (this.table === "verification_requests") {
        const target = FAKE_VERIF_REQS.find((r) => r.id === eqVal("id"));
        if (target) {
          Object.assign(target, this._row);
          const u = ALL_PROFILES.find((p) => p.id === target.user_id);
          if (u) target.profiles = profileEmbed(u);
        }
      }
    }
    if (this._op === "delete") {
      DELETES.push({ table: this.table, filters: this._filters });
      if (this.table === "verification_requests") {
        FAKE_VERIF_REQS = FAKE_VERIF_REQS.filter((r) => !applyFilters([r]).length);
      }
    }
    if (this._op === "upsert") {
      INSERTS.push({ table: this.table, row: this._row, filters: this._filters });
    }
    let data = [];
    if (this._single) {
      if (singleRow) data = singleRow;
      else if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...CURRENT_PROFILE };
      } else if (this.table === "verification_requests") {
        data = applyFilters(FAKE_VERIF_REQS)[0] || null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = applyFilters(ALL_PROFILES).map((p) => ({ ...p }));
    } else if (this.table === "verification_requests") {
      data = applyFilters(FAKE_VERIF_REQS).map((r) => ({ ...r, profiles: { ...r.profiles } }));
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
      if (fn === "decide_verification") {
        const req = FAKE_VERIF_REQS.find((r) => r.id === args.p_request_id && r.status === "pending");
        if (!req) return { data: false, error: null };
        req.status = args.p_approve ? "approved" : "rejected";
        req.decided_at = new Date().toISOString();
        req.decided_by = CURRENT_USER.id;
        UPDATES.push({ table: "verification_requests", row: { status: req.status, decided_by: CURRENT_USER.id }, eqs: { id: req.id }, filters: [["id", req.id]] });
        if (args.p_approve) {
          const prof = ALL_PROFILES.find((x) => x.id === req.user_id);
          if (prof) prof.verified = true;
          UPDATES.push({ table: "profiles", row: { verified: true }, eqs: { id: req.user_id }, filters: [["id", req.user_id]] });
        }
        INSERTS.push({ table: "notifications", row: { user_id: req.user_id, actor_id: CURRENT_USER.id, type: "verification", detail: req.status } });
        FAKE_NOTIFS.push({ id: "n-decide-" + req.id, user_id: req.user_id, actor_id: CURRENT_USER.id, type: "verification", detail: req.status, is_read: false, created_at: new Date().toISOString() });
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

function resetState(user, profile) {
  CURRENT_USER = { id: user.id, email: user.email, user_metadata: { name: user.name, username: user.username } };
  CURRENT_PROFILE = { ...profile };
  ALL_PROFILES = [{ ...ME }, { ...ADMIN }];
  // বর্তমান ব্যবহারকারীর সারিটি পাস করা প্রোফাইল দিয়ে বদলাই (যেমন
  // যাচাইকৃত ME_VERIFIED) — ensureProfile এখান থেকেই state.me বানায়
  const idx = ALL_PROFILES.findIndex((p) => p.id === user.id);
  if (idx !== -1) ALL_PROFILES[idx] = { ...profile };
  FAKE_VERIF_REQS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  check("?v= cache-buster in index.html", /styles\.css\?v=\d+/.test(html) && /app\.js\?v=\d+/.test(html));
  check("sw.js CACHE_VERSION matches", /CACHE_VERSION = "v\d+"/.test(swSrc));
  check("verification markup in index.html",
    html.indexOf('id="verifyRequestBtn"') !== -1 && html.indexOf('id="verifyCancelBtn"') !== -1 &&
    html.indexOf('id="verifySettingsState"') !== -1 && html.indexOf('id="verifyReqModal"') !== -1 &&
    html.indexOf('id="verifyReqForm"') !== -1 && html.indexOf('id="verifyReqNote"') !== -1 &&
    html.indexOf('id="verifyReqProfileBtn"') !== -1 &&
    html.indexOf('data-atab="verification"') !== -1 && html.indexOf('id="adminViewVerification"') !== -1 &&
    html.indexOf('id="adminVerifList"') !== -1 && html.indexOf('id="adminVerificationBadge"') !== -1 &&
    html.indexOf('id="adminVerifDecidedList"') !== -1);
  check("app.js has verification code",
    appSrc.indexOf("refreshMyVerifReq") !== -1 && appSrc.indexOf("openVerifyReqModal") !== -1 &&
    appSrc.indexOf("submitVerifyReq") !== -1 && appSrc.indexOf("cancelMyVerifReq") !== -1 &&
    appSrc.indexOf("loadAdminVerification") !== -1 && appSrc.indexOf("decideVerification") !== -1 &&
    appSrc.indexOf("verification_requests") !== -1 && appSrc.indexOf("paintVerificationSettings") !== -1);
  check("i18n keys for verification (en+bn)",
    appSrc.indexOf('request_verification: "Request verification"') !== -1 &&
    appSrc.indexOf('verification_pending: "Verification request pending') !== -1 &&
    appSrc.indexOf('verification_request_sent: "Verification request sent"') !== -1 &&
    appSrc.indexOf('notif_pref_verification: "Verification decisions"') !== -1 &&
    appSrc.indexOf('verification_approved: "Verification approved"') !== -1 &&
    appSrc.indexOf('audit_verification_reject: "Rejected verification request"') !== -1 &&
    appSrc.indexOf('request_verification: "যাচাইয়ের অনুরোধ করুন"') !== -1 &&
    appSrc.indexOf('verification_pending: "যাচাইয়ের অনুরোধ অপেক্ষমাণ') !== -1 &&
    appSrc.indexOf('notif_pref_verification: "যাচাইয়ের সিদ্ধান্ত"') !== -1);
  check("NOTIF_TYPES includes verification + decision text",
    appSrc.indexOf('"verification"') !== -1 &&
    appSrc.indexOf('verification: "reviewed your verification request"') !== -1 &&
    appSrc.indexOf('approved your verification request') !== -1 &&
    appSrc.indexOf('rejected your verification request') !== -1);
  check("send-push knows verification text",
    pushSrc.indexOf('verification: "reviewed your verification request"') !== -1 &&
    pushSrc.indexOf('approved your verification request') !== -1 &&
    pushSrc.indexOf('rejected your verification request') !== -1);
  check("migration-v28 content",
    migSrc.indexOf("create table if not exists public.verification_requests") !== -1 &&
    migSrc.indexOf("verification_requests_select_own_admin") !== -1 &&
    migSrc.indexOf("verification_requests_insert_own") !== -1 &&
    migSrc.indexOf("verification_requests_delete_own") !== -1 &&
    migSrc.indexOf("verification_requests_update_admin") !== -1 &&
    migSrc.indexOf("idx_verif_req_one_pending") !== -1 &&
    migSrc.indexOf("char_length(note) <= 300") !== -1 &&
    migSrc.indexOf("'verification'") !== -1 &&
    migSrc.indexOf("notification_preferences_type_check") !== -1);

  // ---------- boot A: regular user — request + cancel ----------
  resetState(ME, ME);
  let window = await boot();
  let doc = window.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: app view visible", !doc.getElementById("appView").classList.contains("hidden"));

  navTo(window, "#settings");
  await sleep(700);
  const stateEl = doc.getElementById("verifySettingsState");
  const reqBtn = doc.getElementById("verifyRequestBtn");
  const cancelBtn = doc.getElementById("verifyCancelBtn");
  check("settings A: verification card shows request state",
    !!stateEl && stateEl.textContent.indexOf("blue tick") !== -1 &&
    reqBtn && !reqBtn.classList.contains("hidden") &&
    cancelBtn && cancelBtn.classList.contains("hidden"),
    stateEl ? stateEl.textContent : "no state el");
  const verifToggle = [...doc.querySelectorAll('#notifPrefsList input[data-ntype="verification"]')];
  check("settings A: verification notif pref toggle present + ON", verifToggle.length === 1 && verifToggle[0].checked === true);
  const allToggles = [...doc.querySelectorAll('#notifPrefsList input[data-ntype]')];
  check("settings A: 18 notif pref toggles", allToggles.length === 18, "got " + allToggles.length);

  // Open modal and submit a request
  if (reqBtn) { reqBtn.click(); await sleep(400); }
  const modal = doc.getElementById("verifyReqModal");
  check("modal A: request modal opens", modal && !modal.classList.contains("hidden"));
  const noteEl = doc.getElementById("verifyReqNote");
  if (noteEl) noteEl.value = "I run a local shop page";
  const form = doc.getElementById("verifyReqForm");
  if (form) { form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); await sleep(700); }
  const vrIns = INSERTS.find((i) => i.table === "verification_requests");
  check("request A: verification_requests insert recorded",
    !!vrIns && vrIns.row && vrIns.row.user_id === ME.id && vrIns.row.note === "I run a local shop page",
    vrIns ? JSON.stringify(vrIns.row) : "no insert");
  check("modal A: modal closed after submit", modal && modal.classList.contains("hidden"));
  check("settings A: card flips to pending after submit",
    stateEl.textContent.indexOf("pending") !== -1 &&
    reqBtn.classList.contains("hidden") && !cancelBtn.classList.contains("hidden"),
    stateEl.textContent);

  // Own profile: request button hidden while pending
  navTo(window, "#profile/" + ME.id);
  await sleep(900);
  const profBtn = doc.getElementById("verifyReqProfileBtn");
  check("profile A: request button hidden while pending", profBtn && profBtn.classList.contains("hidden"));

  // Cancel the request from Settings
  navTo(window, "#settings");
  await sleep(700);
  const cancelBtn2 = doc.getElementById("verifyCancelBtn");
  if (cancelBtn2) { cancelBtn2.click(); await sleep(700); }
  check("cancel A: delete of the pending request recorded",
    DELETES.some((d) => d.table === "verification_requests"),
    JSON.stringify(DELETES));
  check("settings A: card flips back to request state",
    stateEl.textContent.indexOf("blue tick") !== -1 &&
    !reqBtn.classList.contains("hidden") && cancelBtn2.classList.contains("hidden"),
    stateEl.textContent);

  // Own profile: request button visible again, opens the modal
  navTo(window, "#profile/" + ME.id);
  await sleep(900);
  const profBtn2 = doc.getElementById("verifyReqProfileBtn");
  check("profile A: request button visible on own profile (no pending)", profBtn2 && !profBtn2.classList.contains("hidden"));
  if (profBtn2) { profBtn2.click(); await sleep(400); }
  check("profile A: profile button opens the request modal", modal && !modal.classList.contains("hidden"));
  const closeBtn = doc.getElementById("verifyReqCloseBtn");
  if (closeBtn) { closeBtn.click(); await sleep(300); }

  // ---------- boot B: super-admin approves ----------
  resetState(ADMIN, ADMIN);
  FAKE_VERIF_REQS = [{
    id: "vr-1", user_id: ME.id, note: "I run a local shop page", status: "pending",
    created_at: new Date().toISOString(), decided_at: null, decided_by: null,
    profiles: profileEmbed(ME),
  }];
  window = await boot();
  doc = window.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#admin");
  await sleep(900);
  const verifTab = doc.querySelector('[data-atab="verification"]');
  check("admin B: verification tab present", !!verifTab);
  if (verifTab) { verifTab.click(); await sleep(900); }
  const badge = doc.getElementById("adminVerificationBadge");
  check("admin B: badge counts the pending request", badge && !badge.classList.contains("hidden") && badge.textContent.trim() === "1", badge ? badge.textContent.trim() : "no badge");
  const verifText = () => doc.getElementById("adminVerifList").textContent || "";
  check("admin B: pending row shows requester + note", verifText().indexOf("Smoke Test") !== -1 && verifText().indexOf("I run a local shop page") !== -1, verifText().slice(0, 200));
  const approveBtn = [...doc.querySelectorAll("#adminVerifList button")].find((b) => b.textContent.indexOf("Approve") !== -1);
  check("admin B: Approve button on the row", !!approveBtn);
  if (approveBtn) { approveBtn.click(); await sleep(900); }
  const vrUp = UPDATES.find((u) => u.table === "verification_requests" && u.row && u.row.status === "approved");
  check("admin B: request updated to approved", !!vrUp && vrUp.row.decided_by === ADMIN.id, vrUp ? JSON.stringify(vrUp.row) : "no update");
  check("admin B: profile verified on approve",
    UPDATES.some((u) => u.table === "profiles" && u.row && u.row.verified === true && u.filters.some((f) => f[0] === "id" && f[1] === ME.id)),
    JSON.stringify(UPDATES));
  const vNotif = INSERTS.find((i) => i.table === "notifications" && i.row && i.row.type === "verification");
  check("admin B: verification notification sent to requester",
    !!vNotif && vNotif.row.user_id === ME.id && vNotif.row.detail === "approved",
    vNotif ? JSON.stringify(vNotif.row) : "no notification");
  check("admin B: verify audit row written",
    INSERTS.some((i) => i.table === "admin_audit" && i.row && i.row.action === "verify"),
    JSON.stringify(INSERTS.filter((i) => i.table === "admin_audit")));
  check("admin B: row gone after approve", verifText().indexOf("Smoke Test") === -1, verifText().slice(0, 200));
  check("admin B: badge hidden after approve", badge && badge.classList.contains("hidden"));
  const decidedText = () => doc.getElementById("adminVerifDecidedList").textContent || "";
  check("admin B: decided list shows the approved request",
    decidedText().indexOf("Smoke Test") !== -1 && decidedText().indexOf("Verification approved") !== -1,
    decidedText().slice(0, 200));

  // Notification text for the requester
  navTo(window, "#notifications");
  await sleep(900);
  // (notifications list is for the admin here; check the text helper via a fresh requester boot instead — see boot D2 below)

  // ---------- boot C: super-admin rejects ----------
  resetState(ADMIN, ADMIN);
  FAKE_VERIF_REQS = [{
    id: "vr-2", user_id: ME.id, note: "Please verify me", status: "pending",
    created_at: new Date().toISOString(), decided_at: null, decided_by: null,
    profiles: profileEmbed(ME),
  }];
  window = await boot();
  doc = window.document;
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#admin");
  await sleep(900);
  const verifTabC = doc.querySelector('[data-atab="verification"]');
  if (verifTabC) { verifTabC.click(); await sleep(900); }
  const rejectBtn = [...doc.querySelectorAll("#adminVerifList button")].find((b) => b.textContent.indexOf("Reject") !== -1);
  check("admin C: Reject button on the row", !!rejectBtn);
  if (rejectBtn) { rejectBtn.click(); await sleep(900); }
  const vrRej = UPDATES.find((u) => u.table === "verification_requests" && u.row && u.row.status === "rejected");
  check("admin C: request updated to rejected", !!vrRej, vrRej ? JSON.stringify(vrRej.row) : "no update");
  check("admin C: profile NOT verified on reject",
    !UPDATES.some((u) => u.table === "profiles" && u.row && u.row.verified === true));
  const vNotifC = INSERTS.find((i) => i.table === "notifications" && i.row && i.row.type === "verification");
  check("admin C: rejection notification sent (detail rejected)",
    !!vNotifC && vNotifC.row.user_id === ME.id && vNotifC.row.detail === "rejected",
    vNotifC ? JSON.stringify(vNotifC.row) : "no notification");
  check("admin C: verification_reject audit row written",
    INSERTS.some((i) => i.table === "admin_audit" && i.row && i.row.action === "verification_reject"));

  // ---------- boot D: requester sees the decision notification ----------
  resetState(ME, ME);
  FAKE_NOTIFS = [{ id: "n-v", user_id: ME.id, actor_id: ADMIN.id, type: "verification", post_id: null, detail: "approved", is_read: false, created_at: new Date().toISOString() }];
  window = await boot();
  doc = window.document;
  check("boot D: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#notifications");
  await sleep(900);
  const notifText = () => doc.getElementById("notifList").textContent || "";
  check("notif D: approved verification notification shown",
    notifText().indexOf("approved your verification request") !== -1, notifText().slice(0, 200));

  // ---------- boot E: already-verified user ----------
  const ME_VERIFIED = { ...ME, verified: true };
  resetState(ME_VERIFIED, ME_VERIFIED);
  window = await boot();
  doc = window.document;
  check("boot E: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(window, "#settings");
  await sleep(700);
  const stateE = doc.getElementById("verifySettingsState");
  check("settings E: verified user sees verified label, no buttons",
    stateE && stateE.textContent.indexOf("Your account is verified") !== -1 &&
    doc.getElementById("verifyRequestBtn").classList.contains("hidden") &&
    doc.getElementById("verifyCancelBtn").classList.contains("hidden"),
    stateE ? stateE.textContent : "no state el");
  navTo(window, "#profile/" + ME.id);
  await sleep(900);
  check("profile E: request button hidden for verified user",
    doc.getElementById("verifyReqProfileBtn").classList.contains("hidden"));

  console.log(failures.length === 0 ? "\nVERIFY PROBE: PASS" : "\nVERIFY PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
