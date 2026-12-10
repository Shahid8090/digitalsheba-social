#!/usr/bin/env node
/* DigitalSheba — Hashtags + @mentions functional probe (batch-2 item 3, v7.5).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - post text linkifies #Dhaka, @sakib_test and a URL (single-pass, no nested links)
 *  - clicking #Dhaka opens the hashtag page listing the matching post
 *  - clicking @sakib_test opens that profile via the #profile/@user route
 *  - composer @ autocomplete suggests the matching user and inserts @username
 *  - composer # autocomplete suggests a tag seen in the feed and inserts it
 *  - posting with @sakib_test writes a 'mention' notification (detail 'post')
 *  - commenting with @sakib_test writes a 'mention' notification (detail 'comment')
 * Also checks the static files (migration v13, hashtag page markup, CSS).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node hashtag-mentions-probe.js [dir]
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
const migration = fs.existsSync(path.join(DIR, "migration-v13.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v13.sql"), "utf8") : "";

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER];
const FAKE_POST = {
  id: "post-123", user_id: OTHER.id, content: "Hello #Dhaka and @sakib_test — see https://example.com/page",
  image_url: null, video_url: null, created_at: new Date().toISOString(), visibility: "public",
  shared_post_id: null, is_edited: false, tagged: [], location: null, feeling: null,
  bg_color: null, is_poll: false, group_id: null,
  poll_options: [], poll_votes: [], profiles: { ...OTHER }, likes: [], comments: [{ id: "c1" }],
};
const INSERTS = []; // every sb insert, in order: { table, row }

class Query {
  constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._in = null; this._inserted = false; }
  select() { return this; }
  eq(col, val) { this._eqs[col] = val; return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert(row) { INSERTS.push({ table: this.table, row: row || null }); this._inserted = true; return this; }
  update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (this._eqs.username) data = ALL_PROFILES.find((p) => p.username === this._eqs.username) || null;
        else if (this._eqs.id) data = ALL_PROFILES.find((p) => p.id === this._eqs.id) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "posts" && this._inserted) data = { id: "post-123" };
      else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "username") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.username) !== -1);
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "posts") data = [{ ...FAKE_POST }];
    else data = [];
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};

async function boot() {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => stubClient };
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
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}

function mentionNotif(detail) {
  return INSERTS.find((x) => x.table === "notifications" && x.row &&
    x.row.type === "mention" && x.row.user_id === OTHER.id && x.row.detail === detail);
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM=(html.match(/styles\.css\?v=(\d+)/)||[])[1]; check("cache-buster in index.html", !!VM && html.indexOf("app.js?v="+VM) !== -1);
  check("hashtag page section in index.html", html.indexOf('id="page-hashtag"') !== -1 && html.indexOf('id="hashtagTitle"') !== -1 && html.indexOf('id="hashtagList"') !== -1);
  check("hashtag/mention CSS exists", css.indexOf(".hashtag-link") !== -1 && css.indexOf(".mention-link") !== -1 && css.indexOf(".mention-suggest") !== -1 && css.indexOf(".hashtag-head") !== -1);
  check("app.js has hashtag + mention code", appSrc.indexOf("loadHashtag") !== -1 && appSrc.indexOf("notifyMentions") !== -1 && appSrc.indexOf("attachMentionAutocomplete") !== -1 && appSrc.indexOf("knownHashtags") !== -1);
  check("mention notification text registered", appSrc.indexOf('mention: "mentioned you in a post"') !== -1);
  check("migration-v13.sql adds 'mention' to the type check", migration.indexOf("notifications_type_check") !== -1 && migration.indexOf("'mention'") !== -1);

  // ---------- boot + feed linkification ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));
  const feedPost = doc.querySelector('#feedList [data-post-id="post-123"]');
  check("boot: stub post rendered in feed", !!feedPost);
  const bodyHtml = feedPost ? feedPost.querySelector("[data-post-content]").innerHTML : "";
  check("linkify: #Dhaka is a hashtag link", bodyHtml.indexOf('data-hashtag="Dhaka"') !== -1 && bodyHtml.indexOf('href="#hashtag/Dhaka"') !== -1, bodyHtml.slice(0, 200));
  check("linkify: @sakib_test is a mention link to #profile/@sakib_test", bodyHtml.indexOf('data-mention="sakib_test"') !== -1 && bodyHtml.indexOf('href="#profile/@sakib_test"') !== -1, bodyHtml.slice(0, 300));
  check("linkify: URL still a normal external link", bodyHtml.indexOf('href="https://example.com/page"') !== -1 && bodyHtml.indexOf('target="_blank"') !== -1);
  check("linkify: no nested anchor inside another anchor", !/<a[^>]*>[^<]*<a/.test(bodyHtml));

  // ---------- hashtag page ----------
  const tagLink = feedPost.querySelector('a[data-hashtag="Dhaka"]');
  tagLink.click();
  await sleep(700);
  check("hashtag click: page-hashtag visible", !doc.getElementById("page-hashtag").classList.contains("hidden"));
  check("hashtag click: title is #Dhaka", doc.getElementById("hashtagTitle").textContent === "#Dhaka", doc.getElementById("hashtagTitle").textContent);
  check("hashtag click: matching post listed", !!doc.querySelector('#hashtagList [data-post-id="post-123"]'));
  check("hashtag click: count shows 1 posts", doc.getElementById("hashtagCount").textContent.indexOf("1 posts") !== -1, doc.getElementById("hashtagCount").textContent);

  // ---------- mention link -> profile by username ----------
  w.location.hash = "#feed";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(700);
  const feedPost2 = doc.querySelector('#feedList [data-post-id="post-123"]');
  const menLink = feedPost2.querySelector('a[data-mention="sakib_test"]');
  menLink.click();
  await sleep(900);
  check("mention click: hash is #profile/@sakib_test", (w.location.hash || "").indexOf("profile/@sakib_test") !== -1, w.location.hash);
  check("mention click: profile page visible", !doc.getElementById("page-profile").classList.contains("hidden"));
  check("mention click: profile resolved by username, username hidden in UI", !doc.getElementById("profUsername") && (doc.getElementById("profName").textContent || "").length > 0, doc.getElementById("profName").textContent);

  // ---------- composer @ autocomplete ----------
  doc.getElementById("composerPill").click();
  await sleep(500);
  check("composer opens", !doc.getElementById("page-composer").classList.contains("hidden"));
  const nc = doc.getElementById("ncText");
  nc.value = "@sak";
  try { nc.setSelectionRange(4, 4); } catch (e) {}
  nc.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(700);
  let sugg = doc.querySelector(".mention-suggest");
  check("@ autocomplete: dropdown appears", !!sugg, sugg ? sugg.textContent : "(none)");
  check("@ autocomplete: Sakib suggested by name, username hidden", !!sugg && sugg.textContent.indexOf("Sakib Hasan") !== -1 && sugg.textContent.indexOf("@sakib_test") === -1, sugg ? sugg.textContent : "(none)");
  if (sugg) {
    const items = [...sugg.querySelectorAll(".mention-suggest-item")];
    const item = items.find((x) => x.textContent.indexOf("Sakib Hasan") !== -1);
    check("@ autocomplete: Sakib is a pickable item", !!item);
    if (item) item.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    await sleep(200);
  }
  check("@ autocomplete: pick inserts @sakib_test + space", nc.value.indexOf("@sakib_test ") === 0, JSON.stringify(nc.value));

  // ---------- composer # autocomplete (tag seen in the feed) ----------
  nc.value = "@sakib_test #Dha";
  try { nc.setSelectionRange(nc.value.length, nc.value.length); } catch (e) {}
  nc.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(500);
  sugg = doc.querySelector(".mention-suggest");
  check("# autocomplete: dropdown appears for a seen tag", !!sugg, sugg ? sugg.textContent : "(none)");
  // ট্যাগ ক্যানোনিক্যাল রূপে ছোট হাতের থাকে (মিলানো case-insensitive)
  check("# autocomplete: #dhaka suggested", !!sugg && sugg.textContent.toLowerCase().indexOf("#dhaka") !== -1, sugg ? sugg.textContent : "(none)");
  if (sugg) {
    const item = sugg.querySelector(".mention-suggest-item");
    item.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
    await sleep(200);
  }
  check("# autocomplete: pick inserts #dhaka", nc.value.toLowerCase().indexOf("#dhaka") !== -1, JSON.stringify(nc.value));

  // ---------- post submit -> mention notification (detail 'post') ----------
  nc.value = "Hi @sakib_test #Dhaka";
  nc.dispatchEvent(new w.Event("input", { bubbles: true }));
  const insBefore = INSERTS.length;
  doc.getElementById("composerPostBtn").click();
  await sleep(1000);
  const postIns = INSERTS.slice(insBefore).find((x) => x.table === "posts");
  check("post submit: post inserted with the mention text", !!postIns && (postIns.row.content || "").indexOf("@sakib_test") !== -1, postIns ? JSON.stringify(postIns.row.content) : "(none)");
  const mnPost = mentionNotif("post");
  check("post submit: 'mention' notification written (detail post)", !!mnPost, mnPost ? JSON.stringify(mnPost.row) : "(none)");
  check("post submit: mention targets sakib, not self", !!mnPost && mnPost.row.user_id === OTHER.id && mnPost.row.post_id === "post-123");

  // ---------- comment with @mention -> mention notification (detail 'comment') ----------
  w.location.hash = "#feed";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(800);
  const card = doc.querySelector('#feedList [data-post-id="post-123"]');
  const cmtBtn = card.querySelector('[data-act-label="comment"]');
  cmtBtn.click();
  await sleep(800);
  const cInput = card.querySelector(".comment-form textarea");
  check("comment form opens", !!cInput);
  if (cInput) {
    cInput.value = "@sakib_test nice one";
    try { cInput.setSelectionRange(cInput.value.length, cInput.value.length); } catch (e) {}
    cInput.dispatchEvent(new w.Event("input", { bubbles: true }));
    const form = card.querySelector(".comment-form");
    const insBefore2 = INSERTS.length;
    if (form.requestSubmit) form.requestSubmit();
    else form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(1000);
    const cIns = INSERTS.slice(insBefore2).find((x) => x.table === "comments");
    check("comment submit: comment inserted", !!cIns && (cIns.row.content || "").indexOf("@sakib_test") !== -1, cIns ? JSON.stringify(cIns.row) : "(none)");
    // B3: পোস্ট লেখককে মেনশন করলে comment+mention দুটো নয়, একটাই comment নোটিফিকেশন
    const cNotifs = INSERTS.slice(insBefore2).filter((x) => x.table === "notifications" && x.row.user_id === OTHER.id);
    check("comment submit: mentioning post author = single comment notification (no duplicate mention)",
      cNotifs.length === 1 && cNotifs[0].row.type === "comment",
      JSON.stringify(cNotifs.map((x) => x.row)));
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
