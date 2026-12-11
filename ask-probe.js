#!/usr/bin/env node
/* DigitalSheba — Anonymous questions probe (batch-3 item 17, v8.24).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  A. Guest (no session) opens #ask/sakib_hasan: guest chrome hidden,
 *     Sakib's card + form shown; sending inserts an anon_questions row
 *     (target + question only — no asker identity), sent state shows;
 *     "Ask another" brings the form back; a second send within 15 s is
 *     blocked by the cooldown toast; empty question sends nothing.
 *  A2. Guest opens #ask/rahim_uddin (ask_enabled false): "turned off" state.
 *  A3. Guest opens #ask/nobody_here: "Profile not found" state.
 *  B. Logged in as Smoke: #ask/sakib_hasan sends a question; own page
 *     #ask/smoke_test shows the own-link card (correct link) + Copy link +
 *     inbox button, which opens the inbox.
 *  C. Owner inbox: lists q1 (unanswered) + q2 (answered, View post);
 *     answering q1 calls the answer_anon_question rpc and the row becomes
 *     answered with a View post link; deleting q2 removes the row; the menu
 *     badge counts unanswered questions (1 at boot, hidden after answering).
 *  D. Q&A rendering: #post/p-qa shows the question card above the answer;
 *     a share of it (#post/p-share) shows the question in the shared embed.
 *  E. Profile buttons + Settings: Sakib's profile shows "Ask anonymously"
 *     (click -> ask page); own profile shows the inbox button (click ->
 *     inbox); Settings ask toggle is ON and unchecking updates
 *     profiles.ask_enabled to false.
 * Static checks cover migration-v41 (ask_enabled, anon_questions + RLS,
 * answer_anon_question, posts.anon_question_id), markup, i18n (en+bn),
 * CSS, ?v=105 and that send-push has no anon-question change (no new
 * notification type in this feature).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node ask-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v41.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase", "functions", "send-push", "index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME = { id: "11111111-2222-3333-4444-555555555555", name: "Smoke Test", username: "smoke_test", email: "smoke@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, ask_enabled: true, created_at: new Date().toISOString() };
const SAKIB = { id: "33333333-3333-3333-4444-555555555555", name: "Sakib Hasan", username: "sakib_hasan", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, ask_enabled: true, created_at: new Date().toISOString() };
const RAHIM = { id: "22222222-2222-3333-4444-555555555555", name: "Rahim Uddin", username: "rahim_uddin", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, is_private: false, ask_enabled: false, created_at: new Date().toISOString() };

let CURRENT_USER, CURRENT_PROFILE, ALL_PROFILES;
let FAKE_POSTS, FAKE_QUESTIONS, FAKE_FOLLOWS, FAKE_NOTIFS, FAKE_PREFS;
let GUEST = false; // true -> getSession returns no session (ask page as a guest)
const INSERTS = [], UPDATES = [], DELETES = [], RPC_CALLS = [];
let aqSeq = 100, ansSeq = 100;

function profileEmbed(p) {
  return { id: p.id, name: p.name, username: p.username, avatar_url: p.avatar_url, verified: p.verified, is_private: p.is_private };
}
function makePost(id, author, content) {
  return { id, user_id: author.id, content, image_url: null, video_url: null, audio_url: null, audio_duration: null, created_at: new Date().toISOString(), visibility: "public", shared_post_id: null, is_edited: false, is_pinned: false, status: "published", scheduled_at: null, tagged: [], location: null, feeling: null, bg_color: null, is_poll: false, group_id: null, page_id: null, anon_question_id: null, anon_question_text: null, profiles: profileEmbed(author), likes: [], comments: [], poll_options: [], poll_votes: [] };
}
function makeQuestion(id, target, question, answer, postId) {
  return { id, target_id: target.id, question, answer: answer || null, answered_at: answer ? new Date().toISOString() : null, post_id: postId || null, created_at: new Date().toISOString() };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._or = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt() { return this; }
  like() { return this; } ilike() { return this; }
  is(c, v) { if (v === null) this._isNull = c; return this; }
  not() { return this; }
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
      if (this._isNull && r[this._isNull] !== null && r[this._isNull] !== undefined) return false;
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
      if (this.table === "anon_questions") {
        const row = { id: "aq-" + (aqSeq++), created_at: new Date().toISOString(), answer: null, answered_at: null, post_id: null, ...this._row };
        FAKE_QUESTIONS.push(row);
        singleRow = { ...row };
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
      if (this.table === "anon_questions") {
        this._deletedRows = FAKE_QUESTIONS.filter((r) => applyFilters([r]).length).map((r) => ({ id: r.id }));
        FAKE_QUESTIONS = FAKE_QUESTIONS.filter((r) => !applyFilters([r]).length);
      }
    }
    let data = [];
    if (this._single) {
      if (singleRow) data = singleRow;
      else if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...CURRENT_PROFILE };
      } else if (this.table === "posts") {
        const found = applyFilters(FAKE_POSTS)[0];
        data = found ? { ...found, profiles: { ...found.profiles }, likes: [], comments: [], poll_options: [], poll_votes: [] } : null;
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = applyFilters(ALL_PROFILES).map((p) => ({ ...p }));
    } else if (this.table === "posts") {
      data = applyFilters(FAKE_POSTS).map((p) => ({ ...p, profiles: { ...p.profiles }, likes: [], comments: [], poll_options: [], poll_votes: [] }));
    } else if (this.table === "anon_questions") {
      data = this._op === "delete" ? (this._deletedRows || [])
        : applyFilters(FAKE_QUESTIONS).map((q) => ({ ...q }));
    } else if (this.table === "follows") {
      data = applyFilters(FAKE_FOLLOWS).map((r) => ({ ...r }));
    } else if (this.table === "friend_requests") {
      data = [];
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
      getSession: async () => GUEST
        ? ({ data: { session: null }, error: null })
        : ({ data: { session: { user: CURRENT_USER, access_token: "fake" } }, error: null }),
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
      if (fn === "answer_anon_question") {
        const q = FAKE_QUESTIONS.find((x) => x.id === (args && args.p_question_id));
        if (!q) return { data: { ok: false, error: "question_not_found" }, error: null };
        if (q.answer != null && q.post_id != null) return { data: { ok: false, error: "already_answered" }, error: null };
        const postId = "p-ans-" + (ansSeq++);
        const post = makePost(postId, CURRENT_PROFILE, args.p_answer);
        post.anon_question_id = q.id;
        post.anon_question_text = q.question;
        FAKE_POSTS.push(post);
        q.answer = args.p_answer; q.answered_at = new Date().toISOString(); q.post_id = postId;
        return { data: { ok: true, post_id: postId }, error: null };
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
const lastToast = (doc) => {
  const ts = [...doc.querySelectorAll("#toastWrap .toast")];
  return ts.length ? ts[ts.length - 1].textContent : "";
};

async function boot(url) {
  errors.length = 0; // window errors are per-boot (earlier probes shared the array)
  const dom = new JSDOM(html, {
    url: url || "http://localhost/",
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

function resetFixtures() {
  const qa = makePost("p-qa", ME, "Because the moon was shy.");
  qa.anon_question_id = "q2";
  qa.anon_question_text = "Why is the sky blue?";
  const share = makePost("p-share", SAKIB, "Sharing this answer");
  share.shared_post_id = "p-qa";
  FAKE_POSTS = [qa, share];
  FAKE_QUESTIONS = [
    makeQuestion("q1", ME, "What is your favourite food?"),
    makeQuestion("q2", ME, "Why is the sky blue?", "Because the moon was shy.", "p-qa"),
  ];
  FAKE_FOLLOWS = [];
  FAKE_NOTIFS = [];
  FAKE_PREFS = [];
  INSERTS.length = 0; UPDATES.length = 0; DELETES.length = 0; RPC_CALLS.length = 0;
}
function setUser(profile) {
  CURRENT_USER = { id: profile.id, email: profile.email, user_metadata: { name: profile.name, username: profile.username } };
  CURRENT_PROFILE = { ...profile };
  ALL_PROFILES = [{ ...ME }, { ...SAKIB }, { ...RAHIM }];
}

async function main() {
  // ---------- static checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM=(html.match(/styles\.css\?v=(\d+)/)||[])[1];
  check("cache-buster in index.html", !!VM && html.indexOf("app.js?v="+VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v'+VM+'"') !== -1 && swSrc.indexOf("styles.css?v="+VM) !== -1 && swSrc.indexOf("app.js?v="+VM) !== -1);
  check("ask markup in index.html",
    html.indexOf('id="page-ask"') !== -1 && html.indexOf('id="page-askinbox"') !== -1 &&
    html.indexOf('id="askInput"') !== -1 && html.indexOf('id="askSendBtn"') !== -1 &&
    html.indexOf('id="askInboxList"') !== -1 && html.indexOf('id="profileAskBtn"') !== -1 &&
    html.indexOf('id="profileAskInboxBtn"') !== -1 && html.indexOf('id="askToggle"') !== -1 &&
    html.indexOf('id="askInboxBadge"') !== -1 && html.indexOf('data-nav="askinbox"') !== -1);
  check("app.js has anonymous-questions code",
    appSrc.indexOf("loadAskPage") !== -1 && appSrc.indexOf("loadAskInbox") !== -1 &&
    appSrc.indexOf("sendAskQuestion") !== -1 && appSrc.indexOf("answer_anon_question") !== -1 &&
    appSrc.indexOf("showGuestAsk") !== -1 && appSrc.indexOf("guest-ask") !== -1 &&
    appSrc.indexOf("anon_questions") !== -1 && appSrc.indexOf("ask_enabled") !== -1 &&
    appSrc.indexOf("refreshAskBadge") !== -1 && appSrc.indexOf("askCooldownUntil") !== -1 &&
    appSrc.indexOf("anon_question_text") !== -1 &&
    appSrc.indexOf('"ask"') !== -1 && appSrc.indexOf('"askinbox"') !== -1);
  check("Q&A card rendered in postCard + shared embed",
    (appSrc.match(/data-qa-card/g) || []).length >= 1 &&
    appSrc.indexOf("qa-card") !== -1 &&
    (appSrc.match(/orig\.anon_question/g) || []).length >= 1 &&
    (appSrc.match(/p\.anon_question/g) || []).length >= 2);
  check("i18n keys for anonymous questions (en+bn)",
    appSrc.indexOf('ask_anonymous: "Anonymous questions"') !== -1 &&
    appSrc.indexOf('ask_title: "Ask anonymously"') !== -1 &&
    appSrc.indexOf('ask_sent: "Question sent anonymously!"') !== -1 &&
    appSrc.indexOf('ask_off: "This person has turned off anonymous questions."') !== -1 &&
    appSrc.indexOf('ask_post_answer: "Post answer"') !== -1 &&
    appSrc.indexOf('ask_anonymous: "বেনামে প্রশ্ন"') !== -1 &&
    appSrc.indexOf('ask_title: "বেনামে প্রশ্ন করুন"') !== -1 &&
    appSrc.indexOf('ask_sent: "প্রশ্নটি বেনামে পাঠানো হয়েছে!"') !== -1 &&
    appSrc.indexOf('ask_post_answer: "উত্তর পোস্ট করুন"') !== -1);
  check("ask CSS present",
    css.indexOf(".qa-card") !== -1 && css.indexOf(".ask-textarea") !== -1 &&
    css.indexOf(".ask-row") !== -1 && css.indexOf("body.guest-ask .topbar") !== -1 &&
    css.indexOf(".ask-del") !== -1 && css.indexOf(".ask-answer-btn") !== -1);
  check("send-push untouched by this feature (no new notification type)",
    pushSrc.indexOf("anon") === -1 && pushSrc.indexOf("ask_") === -1);
  check("migration-v41 content",
    migSrc.indexOf("ask_enabled boolean not null default true") !== -1 &&
    migSrc.indexOf("create table if not exists public.anon_questions") !== -1 &&
    migSrc.indexOf("anon_questions_select_owner") !== -1 &&
    migSrc.indexOf("anon_questions_insert_anyone") !== -1 &&
    migSrc.indexOf("anon_questions_delete_owner") !== -1 &&
    migSrc.indexOf("answer_anon_question") !== -1 &&
    migSrc.indexOf("anon_question_id uuid") !== -1 &&
    migSrc.indexOf("char_length(btrim(question)) between 1 and 500") !== -1 &&
    migSrc.indexOf("policyname") !== -1);

  // ---------- boot A: guest asks Sakib ----------
  GUEST = true;
  setUser(ME); resetFixtures();
  let w = await boot("http://localhost/#ask/sakib_hasan");
  let doc = w.document;
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A: appView visible for guest", !doc.getElementById("appView").classList.contains("hidden"));
  check("boot A: authView hidden for guest", doc.getElementById("authView").classList.contains("hidden"));
  check("boot A: guest-ask body class hides chrome", doc.body.classList.contains("guest-ask"));
  check("boot A: ask page visible", !doc.getElementById("page-ask").classList.contains("hidden"));
  check("boot A: Sakib shown on ask page, username hidden", (doc.getElementById("askName").textContent || "").indexOf("Sakib Hasan") !== -1 && !doc.getElementById("askUsername"));
  check("boot A: form visible, own-link card hidden", !doc.getElementById("askFormWrap").classList.contains("hidden") && doc.getElementById("askOwnWrap").classList.contains("hidden"));
  check("boot A: Log in button visible for guest", !doc.getElementById("askLoginBtn").classList.contains("hidden"));
  const askInput = doc.getElementById("askInput");
  const askSend = doc.getElementById("askSendBtn");
  askInput.value = "What is your favourite food?";
  askInput.dispatchEvent(new w.Event("input", { bubbles: true }));
  check("boot A: char counter updates", (doc.getElementById("askCount").textContent || "") === "28/500", doc.getElementById("askCount").textContent);
  askSend.click();
  await sleep(700);
  const aqIns = INSERTS.find((i) => i.table === "anon_questions");
  check("boot A: anon_questions insert recorded", !!aqIns && aqIns.row && aqIns.row.target_id === SAKIB.id && aqIns.row.question === "What is your favourite food?", aqIns ? JSON.stringify(aqIns.row) : "no insert");
  check("boot A: insert carries NO asker identity", !!aqIns && !("sender_id" in aqIns.row) && !("user_id" in aqIns.row) && !("asker_id" in aqIns.row), aqIns ? JSON.stringify(aqIns.row) : "no insert");
  check("boot A: sent state shown, form hidden", !doc.getElementById("askSentWrap").classList.contains("hidden") && doc.getElementById("askFormWrap").classList.contains("hidden"));
  check("boot A: sent toast", lastToast(doc).indexOf("sent anonymously") !== -1, lastToast(doc));
  // Ask another -> cooldown blocks an immediate second send
  const insCountBefore = INSERTS.filter((i) => i.table === "anon_questions").length;
  doc.getElementById("askAgainBtn").click();
  await sleep(300);
  check("boot A: Ask another brings the form back", !doc.getElementById("askFormWrap").classList.contains("hidden") && doc.getElementById("askSentWrap").classList.contains("hidden"));
  askInput.value = "Second question right away?";
  askSend.click();
  await sleep(700);
  check("boot A: cooldown blocks second send within 15s", INSERTS.filter((i) => i.table === "anon_questions").length === insCountBefore, "inserts: " + INSERTS.filter((i) => i.table === "anon_questions").length);
  check("boot A: cooldown toast shown", lastToast(doc).indexOf("Wait a moment") !== -1, lastToast(doc));
  // Empty question sends nothing
  askInput.value = "   ";
  askSend.click();
  await sleep(500);
  check("boot A: empty question sends nothing", INSERTS.filter((i) => i.table === "anon_questions").length === insCountBefore);
  check("boot A: empty toast shown", lastToast(doc).indexOf("Write a question first") !== -1, lastToast(doc));

  // ---------- boot A2: guest, ask turned off ----------
  GUEST = true;
  setUser(ME); resetFixtures();
  w = await boot("http://localhost/#ask/rahim_uddin");
  doc = w.document;
  check("boot A2: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A2: off state shown", !doc.getElementById("askOffWrap").classList.contains("hidden") && doc.getElementById("askMain").classList.contains("hidden"));
  check("boot A2: off text", (doc.getElementById("askOffWrap").textContent || "").indexOf("turned off anonymous questions") !== -1);

  // ---------- boot A3: guest, unknown username ----------
  GUEST = true;
  setUser(ME); resetFixtures();
  w = await boot("http://localhost/#ask/nobody_here");
  doc = w.document;
  check("boot A3: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot A3: not-found state shown", !doc.getElementById("askNotFoundWrap").classList.contains("hidden") && doc.getElementById("askMain").classList.contains("hidden"));

  // ---------- boot B: logged in, ask + own page ----------
  GUEST = false;
  setUser(ME); resetFixtures();
  w = await boot();
  doc = w.document;
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("boot B: app view visible", !doc.getElementById("appView").classList.contains("hidden"));
  const badgeB = doc.getElementById("askInboxBadge");
  check("boot B: menu badge counts 1 unanswered question", badgeB && !badgeB.classList.contains("hidden") && badgeB.textContent.trim() === "1", badgeB ? badgeB.textContent.trim() : "no badge");
  navTo(w, "#ask/sakib_hasan");
  await sleep(900);
  check("boot B: ask page opens logged in", !doc.getElementById("page-ask").classList.contains("hidden"));
  check("boot B: Log in button hidden when logged in", doc.getElementById("askLoginBtn").classList.contains("hidden"));
  doc.getElementById("askInput").value = "Logged-in question?";
  doc.getElementById("askSendBtn").click();
  await sleep(700);
  check("boot B: logged-in send inserts anon question", INSERTS.some((i) => i.table === "anon_questions" && i.row && i.row.target_id === SAKIB.id && i.row.question === "Logged-in question?"));
  // Own ask page: link card + copy + inbox button
  navTo(w, "#ask/smoke_test");
  await sleep(900);
  check("boot B: own-link card shown on own page", !doc.getElementById("askOwnWrap").classList.contains("hidden"));
  check("boot B: own link is the ask URL", (doc.getElementById("askOwnLink").textContent || "").indexOf("#ask/smoke_test") !== -1, doc.getElementById("askOwnLink").textContent);
  doc.getElementById("askInboxLinkBtn").click();
  await sleep(900);
  check("boot B: inbox button opens the inbox", !doc.getElementById("page-askinbox").classList.contains("hidden"));

  // ---------- boot C: owner inbox ----------
  GUEST = false;
  setUser(ME); resetFixtures();
  w = await boot();
  doc = w.document;
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(w, "#askinbox");
  await sleep(900);
  const inboxText = () => doc.getElementById("askInboxList").textContent || "";
  check("boot C: inbox lists both questions", inboxText().indexOf("What is your favourite food?") !== -1 && inboxText().indexOf("Why is the sky blue?") !== -1, inboxText().slice(0, 200));
  check("boot C: answered row shows the answer + View post", inboxText().indexOf("Because the moon was shy.") !== -1 && inboxText().indexOf("View post") !== -1);
  check("boot C: unanswered row has answer box + Post answer", !!doc.querySelector(".ask-answer-input") && !!doc.querySelector(".ask-answer-btn"));
  // Answer q1 via the rpc
  const ansInput = doc.querySelector(".ask-answer-input");
  ansInput.value = "Biryani, obviously.";
  doc.querySelector(".ask-answer-btn").click();
  await sleep(900);
  check("boot C: answer calls answer_anon_question rpc",
    RPC_CALLS.some((c) => c.fn === "answer_anon_question" && c.args && c.args.p_question_id === "q1" && c.args.p_answer === "Biryani, obviously."),
    JSON.stringify(RPC_CALLS));
  check("boot C: answered toast", lastToast(doc).indexOf("Answer posted") !== -1, lastToast(doc));
  check("boot C: q1 now answered in the list", inboxText().indexOf("Biryani, obviously.") !== -1 && inboxText().indexOf("View post") !== -1);
  const badgeC = doc.getElementById("askInboxBadge");
  check("boot C: badge hidden once the last unanswered question is answered", badgeC && badgeC.classList.contains("hidden"), badgeC ? badgeC.textContent.trim() : "no badge");
  // Delete q2 (the answered one) — confirm stub returns true
  const delBtns = [...doc.querySelectorAll(".ask-del")];
  check("boot C: delete buttons present", delBtns.length === 2, "found " + delBtns.length);
  if (delBtns.length) { delBtns[delBtns.length - 1].click(); await sleep(700); }
  check("boot C: delete records anon_questions delete", DELETES.some((d) => d.table === "anon_questions"), JSON.stringify(DELETES));
  check("boot C: deleted row gone from list", inboxText().indexOf("Why is the sky blue?") === -1, inboxText().slice(0, 200));
  check("boot C: badge hidden after all answered/deleted", badgeC && badgeC.classList.contains("hidden"), badgeC ? badgeC.textContent.trim() : "no badge");
  // View post from the remaining answered row
  const viewBtn = doc.querySelector(".ask-view-post");
  check("boot C: View post button present on answered row", !!viewBtn);
  if (viewBtn) { viewBtn.click(); await sleep(900); }
  check("boot C: View post opens the Q&A post", !doc.getElementById("page-post").classList.contains("hidden") && (doc.getElementById("singlePostWrap").textContent || "").indexOf("Biryani, obviously.") !== -1, (doc.getElementById("singlePostWrap").textContent || "").slice(0, 150));

  // ---------- boot D: Q&A rendering ----------
  GUEST = false;
  setUser(ME); resetFixtures();
  w = await boot();
  doc = w.document;
  check("boot D: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(w, "#post/p-qa");
  await sleep(900);
  const singleText = () => doc.getElementById("singlePostWrap").textContent || "";
  const qaCard = doc.querySelector("#singlePostWrap [data-qa-card]");
  check("boot D: Q&A card rendered on the answer post", !!qaCard, singleText().slice(0, 150));
  check("boot D: question text in the card", qaCard && qaCard.textContent.indexOf("Why is the sky blue?") !== -1);
  check("boot D: answer content below the card", singleText().indexOf("Because the moon was shy.") !== -1);
  navTo(w, "#post/p-share");
  await sleep(900);
  const embed = doc.querySelector("#singlePostWrap [data-shared-embed]");
  check("boot D: shared embed present", !!embed, singleText().slice(0, 150));
  check("boot D: shared embed shows the question", embed && embed.textContent.indexOf("Why is the sky blue?") !== -1, embed ? embed.textContent.slice(0, 150) : "no embed");

  // ---------- boot E: profile buttons + Settings toggle ----------
  GUEST = false;
  setUser(ME); resetFixtures();
  w = await boot();
  doc = w.document;
  check("boot E: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navTo(w, "#profile/" + SAKIB.id);
  await sleep(1000);
  const askBtn = doc.getElementById("profileAskBtn");
  check("boot E: Ask button visible on other's profile", askBtn && !askBtn.classList.contains("hidden"));
  if (askBtn) { askBtn.click(); await sleep(900); }
  check("boot E: Ask button opens the ask page", !doc.getElementById("page-ask").classList.contains("hidden") && (doc.getElementById("askName").textContent || "").indexOf("Sakib Hasan") !== -1 && !doc.getElementById("askUsername"));
  navTo(w, "#profile/" + ME.id);
  await sleep(1000);
  const inboxBtn = doc.getElementById("profileAskInboxBtn");
  check("boot E: inbox button visible on own profile", inboxBtn && !inboxBtn.classList.contains("hidden"));
  check("boot E: Ask button hidden on own profile", askBtn && askBtn.classList.contains("hidden"));
  if (inboxBtn) { inboxBtn.click(); await sleep(900); }
  check("boot E: own-profile inbox button opens the inbox", !doc.getElementById("page-askinbox").classList.contains("hidden"));
  navTo(w, "#settings");
  await sleep(700);
  const askToggle = doc.getElementById("askToggle");
  check("boot E: ask toggle present + ON by default", !!askToggle && askToggle.checked === true);
  if (askToggle) { askToggle.click(); await sleep(700); }
  const askUp = UPDATES.find((u) => u.table === "profiles" && u.row && u.row.ask_enabled === false);
  check("boot E: unchecking updates profiles.ask_enabled", !!askUp, askUp ? JSON.stringify(askUp.row) : "no update");

  console.log(failures.length === 0 ? "\nASK PROBE: PASS" : "\nASK PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
