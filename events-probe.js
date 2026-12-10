#!/usr/bin/env node
/* DigitalSheba — Events functional probe (batch-2 item 7, v7.9).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - #events lists upcoming events (starts_at >= now, earliest first) and
 *    past events (most recent first) separately, with RSVP counts
 *  - clicking an event opens #event/<id> with date/time, location,
 *    description, creator, RSVP counts and the attendee list
 *  - RSVP buttons upsert the user's row (change status) and a second tap
 *    on the active status removes it; counts + attendee list follow
 *  - the create form inserts an event (with optional cover via the shared
 *    uploadImage helper) and opens its detail page
 *  - the creator can edit (title) and delete the event (FK-safe cascade)
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=80, sw.js v80,
 * migration-v16 content).
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node events-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const migSrc = fs.readFileSync(path.join(DIR, "migration-v16.sql"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const OTHER = { id: "22222222-3333-4444-5555-666666666666", name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const THIRD = { id: "33333333-4444-5555-6666-777777777777", name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, OTHER, THIRD];
const NOW = Date.now();
const H = 3600000, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
function mkEvent(id, creator, startMs, endMs, title, loc, cover) {
  return { id: id, created_by: creator.id, title: title, description: title + " description", location: loc,
    starts_at: iso(startMs), ends_at: endMs ? iso(endMs) : null, cover_url: cover || null, created_at: iso(NOW - 2 * D) };
}
// E1 tomorrow (OTHER), E2 in 3 days (me), E3 yesterday (THIRD, past).
let FAKE_EVENTS = [
  mkEvent("e1", OTHER, NOW + 1 * D, NOW + 1 * D + 3 * H, "Community Iftar", "Dhaka"),
  mkEvent("e2", FAKE_PROFILE, NOW + 3 * D, NOW + 3 * D + 2 * H, "Book Club Meetup", "Chattogram"),
  mkEvent("e3", THIRD, NOW - 1 * D, NOW - 1 * D + 2 * H, "Old Cricket Match", "Dhaka"),
];
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }
let FAKE_RSVPS = [
  { id: "r1", event_id: "e1", user_id: OTHER.id, status: "going", created_at: iso(NOW - 5 * H), profiles: { ...OTHER } },
  { id: "r2", event_id: "e1", user_id: THIRD.id, status: "interested", created_at: iso(NOW - 4 * H), profiles: { ...THIRD } },
  { id: "r3", event_id: "e1", user_id: FAKE_USER.id, status: "not_going", created_at: iso(NOW - 3 * H), profiles: { ...FAKE_PROFILE } },
  { id: "r4", event_id: "e3", user_id: OTHER.id, status: "going", created_at: iso(NOW - 2 * D), profiles: { ...OTHER } },
];
const insertedRows = [];
const deletedRows = [];
const updatedRows = [];

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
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
    if (this._op === "insert") {
      insertedRows.push({ table: this.table, row: this._row, filters: this._filters });
      if (this.table === "events") {
        const row = { id: "ev-new", created_at: new Date().toISOString(), ...this._row };
        FAKE_EVENTS.push(row);
        if (this._single) { res({ data: { id: "ev-new" }, error: null }); return undefined; }
      }
    }
    if (this._op === "upsert" && this.table === "event_rsvps") {
      insertedRows.push({ table: this.table, row: this._row, onConflict: this._onConflict });
      const ex = FAKE_RSVPS.find((r) => r.event_id === this._row.event_id && r.user_id === this._row.user_id);
      if (ex) ex.status = this._row.status;
      else FAKE_RSVPS.push({ id: "r" + Date.now(), ...this._row, created_at: new Date().toISOString(), profiles: { ...profOf(this._row.user_id) } });
    }
    if (this._op === "update" && this.table === "events") {
      updatedRows.push({ table: this.table, row: this._row, filters: this._filters });
      const ev = FAKE_EVENTS.find((e) => e.id === eqVal("id"));
      if (ev) Object.assign(ev, this._row);
    }
    if (this._op === "delete") {
      deletedRows.push({ table: this.table, filters: this._filters });
      if (this.table === "event_rsvps") {
        const eid = eqVal("event_id"), uid = eqVal("user_id");
        FAKE_RSVPS = FAKE_RSVPS.filter((r) => !(r.event_id === eid && r.user_id === uid));
      } else if (this.table === "events") {
        const eid = eqVal("id");
        FAKE_EVENTS = FAKE_EVENTS.filter((e) => e.id !== eid);
        FAKE_RSVPS = FAKE_RSVPS.filter((r) => r.event_id !== eid); // FK cascade
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "events") data = FAKE_EVENTS.find((e) => e.id === eqVal("id")) ? { ...FAKE_EVENTS.find((e) => e.id === eqVal("id")) } : null;
      else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "events") {
      data = FAKE_EVENTS.slice().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)).map((e) => ({ ...e }));
    } else if (this.table === "event_rsvps") {
      data = FAKE_RSVPS.filter((r) => {
        if (this._in && this._in.col === "event_id") return this._in.vals.indexOf(r.event_id) !== -1;
        if (eqVal("event_id") !== undefined) return r.event_id === eqVal("event_id");
        return true;
      }).map((r) => ({ ...r, profiles: { ...(r.profiles || profOf(r.user_id) || {}) } }));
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
  window.confirm = () => true;

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}
function localInputValue(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("events markup in index.html",
    html.indexOf('id="page-events"') !== -1 && html.indexOf('id="page-event"') !== -1 &&
    html.indexOf('id="eventCreateForm"') !== -1 && html.indexOf('id="eventTitleInput"') !== -1 &&
    html.indexOf('id="eventStartInput"') !== -1 && html.indexOf('id="upcomingEventsList"') !== -1 &&
    html.indexOf('id="pastEventsList"') !== -1 && html.indexOf('id="upcomingEventsEmpty"') !== -1 &&
    html.indexOf('id="pastEventsEmpty"') !== -1 && html.indexOf('id="eventsLoading"') !== -1 &&
    html.indexOf('id="evTitle"') !== -1 && html.indexOf('id="evWhen"') !== -1 &&
    html.indexOf('id="evRsvpRow"') !== -1 && html.indexOf('id="evCounts"') !== -1 &&
    html.indexOf('id="evAttendeeList"') !== -1 && html.indexOf('id="evOwnerActions"') !== -1 &&
    html.indexOf('id="evEditBtn"') !== -1 && html.indexOf('id="evDeleteBtn"') !== -1 &&
    html.indexOf('id="eventEditForm"') !== -1 && html.indexOf('id="evEditTitleInput"') !== -1);
  check("events nav entries (sidebar + menu)",
    (html.match(/data-nav="events"/g) || []).length >= 2, "found " + ((html.match(/data-nav="events"/g) || []).length));
  check("app.js has events code", appSrc.indexOf("loadEvents") !== -1 && appSrc.indexOf("loadEvent") !== -1 &&
    appSrc.indexOf("event_rsvps") !== -1 && appSrc.indexOf("fmtEventWhen") !== -1 &&
    appSrc.indexOf('page === "events"') !== -1 && appSrc.indexOf('page === "event"') !== -1 &&
    appSrc.indexOf('"events"') !== -1 && appSrc.indexOf('"event"') !== -1 &&
    appSrc.indexOf('onConflict: "event_id,user_id"') !== -1 &&
    appSrc.indexOf('uploadImage(coverFile, "event-cover")') !== -1);
  check("i18n keys for events (en+bn)", appSrc.indexOf('events: "Events"') !== -1 &&
    appSrc.indexOf('create_event: "Create event"') !== -1 &&
    appSrc.indexOf('rsvp_going: "Going"') !== -1 &&
    appSrc.indexOf('events: "ইভেন্ট"') !== -1 && appSrc.indexOf('rsvp_going: "যাবো"') !== -1 &&
    appSrc.indexOf('events_empty_h: "কোনো আসন্ন ইভেন্ট নেই"') !== -1);
  check("events CSS present", css.indexOf(".event-row") !== -1 && css.indexOf(".event-rsvp-btn") !== -1 &&
    css.indexOf(".event-cover") !== -1 && css.indexOf(".event-counts") !== -1 &&
    css.indexOf(".event-row-thumb") !== -1 && css.indexOf(".event-rsvp-btn.active") !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("migration-v16 content", migSrc.indexOf("create table if not exists public.events") !== -1 &&
    migSrc.indexOf("create table if not exists public.event_rsvps") !== -1 &&
    migSrc.indexOf("event_rsvps_unique") !== -1 && migSrc.indexOf("event_rsvps_status_check") !== -1 &&
    migSrc.indexOf("events_ends_after_start") !== -1 && migSrc.indexOf("events_delete_admin") !== -1 &&
    migSrc.indexOf("public.is_admin(auth.uid())") !== -1 &&
    migSrc.indexOf("events 5 (select/insert/update/delete_owner/delete_admin)") !== -1 &&
    migSrc.indexOf("event_rsvps 4 (select/insert/update/delete)") !== -1);

  // ---------- boot + open Events list ----------
  const w = await boot();
  const doc = w.document;
  check("boot: appView visible", !doc.getElementById("appView").classList.contains("hidden"));

  w.location.hash = "#events";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1200);
  check("events: page visible", !doc.getElementById("page-events").classList.contains("hidden"));
  check("events: loading row hidden after load", doc.getElementById("eventsLoading").classList.contains("hidden"));

  const upRows = [...doc.querySelectorAll("#upcomingEventsList .event-row")];
  check("upcoming: 2 events (E1, E2 — E3 is past)", upRows.length === 2, "upcoming=" + upRows.length);
  if (upRows.length === 2) {
    check("upcoming: first is E1 (earliest start)", upRows[0].textContent.indexOf("Community Iftar") !== -1, JSON.stringify(upRows[0].textContent.slice(0, 120)));
    check("upcoming: second is E2", upRows[1].textContent.indexOf("Book Club Meetup") !== -1);
    check("upcoming: E1 row shows location Dhaka", upRows[0].textContent.indexOf("Dhaka") !== -1);
    check("upcoming: E1 row shows 1 going · 1 interested", upRows[0].textContent.indexOf("1 going") !== -1 && upRows[0].textContent.indexOf("1 interested") !== -1,
      JSON.stringify(upRows[0].textContent.slice(0, 200)));
  }
  check("upcoming: empty state hidden", doc.getElementById("upcomingEventsEmpty").classList.contains("hidden"));
  const pastRows = [...doc.querySelectorAll("#pastEventsList .event-row")];
  check("past: 1 event (E3)", pastRows.length === 1, "past=" + pastRows.length);
  if (pastRows.length === 1) check("past: row is E3", pastRows[0].textContent.indexOf("Old Cricket Match") !== -1);
  check("past: empty state hidden", doc.getElementById("pastEventsEmpty").classList.contains("hidden"));

  // ---------- open E1 detail ----------
  if (upRows.length) {
    upRows[0].click();
    await sleep(1000);
    check("detail: page visible", !doc.getElementById("page-event").classList.contains("hidden"));
    check("detail: route is #event/e1", (w.location.hash || "") === "#event/e1", w.location.hash);
    check("detail: title shown", doc.getElementById("evTitle").textContent === "Community Iftar", JSON.stringify(doc.getElementById("evTitle").textContent));
    check("detail: location shown", doc.getElementById("evLocation").textContent === "Dhaka");
    check("detail: creator shown", doc.getElementById("evCreator").textContent.indexOf("Sakib Hasan") !== -1, JSON.stringify(doc.getElementById("evCreator").textContent));
    check("detail: counts 1 going · 1 interested · 1 not going", doc.getElementById("evCounts").textContent === "1 going · 1 interested · 1 not going",
      JSON.stringify(doc.getElementById("evCounts").textContent));
    const attRows = [...doc.querySelectorAll("#evAttendeeList .member-row")];
    check("detail: 3 attendees listed", attRows.length === 3, "attendees=" + attRows.length);
    if (attRows.length === 3) {
      check("detail: attendee 1 is Sakib (Going)", attRows[0].textContent.indexOf("Sakib Hasan") !== -1 && attRows[0].textContent.indexOf("Going") !== -1);
      check("detail: attendee 3 is me (Not going)", attRows[2].textContent.indexOf("Smoke Test") !== -1 && attRows[2].textContent.indexOf("Not going") !== -1);
    }
    check("detail: owner actions hidden (not creator, not admin)", doc.getElementById("evOwnerActions").classList.contains("hidden"));
    const goingBtn = doc.querySelector('#evRsvpRow [data-rsvp="going"]');
    const notGoingBtn = doc.querySelector('#evRsvpRow [data-rsvp="not_going"]');
    check("detail: my Not going button is active", !!notGoingBtn && notGoingBtn.classList.contains("active"));
    check("detail: Going button shows 1", !!goingBtn && goingBtn.textContent.indexOf("1") !== -1, goingBtn && goingBtn.textContent);

    // ---------- RSVP: change Not going -> Going ----------
    if (goingBtn) {
      goingBtn.click();
      await sleep(1000);
      check("rsvp: upsert sent (event_id,user_id,status=going)",
        insertedRows.some((r) => r.table === "event_rsvps" && r.row && r.row.event_id === "e1" && r.row.user_id === FAKE_USER.id && r.row.status === "going" && r.onConflict === "event_id,user_id"),
        JSON.stringify(insertedRows.filter((r) => r.table === "event_rsvps")));
      check("rsvp: counts now 2 going · 1 interested · 0 not going", doc.getElementById("evCounts").textContent === "2 going · 1 interested · 0 not going",
        JSON.stringify(doc.getElementById("evCounts").textContent));
      check("rsvp: Going button now active", goingBtn.classList.contains("active"));
      const att2 = [...doc.querySelectorAll("#evAttendeeList .member-row")];
      check("rsvp: still 3 attendees", att2.length === 3, "attendees=" + att2.length);
      if (att2.length === 3) check("rsvp: my row now says Going", att2[2].textContent.indexOf("Smoke Test") !== -1 && att2[2].textContent.indexOf("Going") !== -1,
        JSON.stringify(att2[2].textContent));

      // ---------- RSVP: tap active Going again -> removes my row ----------
      goingBtn.click();
      await sleep(1000);
      check("rsvp: delete sent for my row",
        deletedRows.some((r) => r.table === "event_rsvps" && r.filters.some((f) => f[0] === "event_id" && f[1] === "e1") && r.filters.some((f) => f[0] === "user_id" && f[1] === FAKE_USER.id)),
        JSON.stringify(deletedRows.filter((r) => r.table === "event_rsvps")));
      check("rsvp: counts back to 1 going · 1 interested · 0 not going", doc.getElementById("evCounts").textContent === "1 going · 1 interested · 0 not going",
        JSON.stringify(doc.getElementById("evCounts").textContent));
      const att3 = [...doc.querySelectorAll("#evAttendeeList .member-row")];
      check("rsvp: 2 attendees left after removal", att3.length === 2, "attendees=" + att3.length);
      check("rsvp: no RSVP button active after removal",
        ![...doc.querySelectorAll("#evRsvpRow [data-rsvp]")].some((b) => b.classList.contains("active")));
    }
  }

  // ---------- create a new event ----------
  w.location.hash = "#events";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1000);
  const createBtn = doc.getElementById("createEventBtn");
  check("create: button exists", !!createBtn);
  if (createBtn) {
    createBtn.click();
    await sleep(200);
    check("create: form opens", !doc.getElementById("eventCreateForm").classList.contains("hidden"));
    doc.getElementById("eventTitleInput").value = "Dhaka Tech Meetup";
    doc.getElementById("eventDescInput").value = "Monthly tech adda";
    doc.getElementById("eventLocationInput").value = "Dhaka";
    doc.getElementById("eventStartInput").value = localInputValue(NOW + 5 * D);
    doc.getElementById("eventEndInput").value = localInputValue(NOW + 5 * D + 2 * H);
    // optional cover via the shared upload path (jsdom has no DataTransfer,
    // so define the files list directly — the app only reads files[0])
    let coverSet = false;
    try {
      const coverFile = new w.File(["fake-image"], "cover.jpg", { type: "image/jpeg" });
      Object.defineProperty(doc.getElementById("eventCoverInput"), "files", { value: [coverFile], configurable: true });
      coverSet = doc.getElementById("eventCoverInput").files.length === 1;
    } catch (e) { coverSet = false; }
    doc.getElementById("eventCreateSubmit").click();
    await sleep(1200);
    const evIns = insertedRows.find((r) => r.table === "events" && r.row && r.row.title === "Dhaka Tech Meetup");
    check("create: insert sent with title/location/created_by", !!evIns && evIns.row.location === "Dhaka" && evIns.row.created_by === FAKE_USER.id,
      JSON.stringify(evIns && evIns.row));
    check("create: insert carries starts_at in the future", !!evIns && new Date(evIns.row.starts_at).getTime() > NOW,
      evIns && evIns.row.starts_at);
    check("create: insert carries ends_at after starts_at", !!evIns && new Date(evIns.row.ends_at).getTime() > new Date(evIns.row.starts_at).getTime());
    if (coverSet) check("create: cover uploaded via storage (public URL)", !!evIns && evIns.row.cover_url === "https://example.com/x",
      evIns && evIns.row.cover_url);
    else console.log("ok   create: cover upload skipped (jsdom DataTransfer unavailable)");
    check("create: navigates to new event detail", (w.location.hash || "") === "#event/ev-new", w.location.hash);
    check("create: new event title shown", doc.getElementById("evTitle").textContent === "Dhaka Tech Meetup",
      JSON.stringify(doc.getElementById("evTitle").textContent));
  }

  // ---------- edit + delete as creator (E2 is mine) ----------
  w.location.hash = "#event/e2";
  w.dispatchEvent(new w.Event("hashchange"));
  await sleep(1000);
  check("edit: E2 detail opens", !doc.getElementById("page-event").classList.contains("hidden") &&
    doc.getElementById("evTitle").textContent === "Book Club Meetup");
  check("edit: owner actions visible (creator)", !doc.getElementById("evOwnerActions").classList.contains("hidden"));
  doc.getElementById("evEditBtn").click();
  await sleep(200);
  check("edit: edit form opens prefilled", !doc.getElementById("eventEditForm").classList.contains("hidden") &&
    doc.getElementById("evEditTitleInput").value === "Book Club Meetup",
    JSON.stringify(doc.getElementById("evEditTitleInput").value));
  doc.getElementById("evEditTitleInput").value = "Book Club Meetup — Revised";
  doc.getElementById("evEditSubmit").click();
  await sleep(1000);
  check("edit: update sent with new title",
    updatedRows.some((r) => r.table === "events" && r.row && r.row.title === "Book Club Meetup — Revised" && r.filters.some((f) => f[0] === "id" && f[1] === "e2")),
    JSON.stringify(updatedRows));
  check("edit: revised title repainted", doc.getElementById("evTitle").textContent === "Book Club Meetup — Revised",
    JSON.stringify(doc.getElementById("evTitle").textContent));

  doc.getElementById("evDeleteBtn").click();
  await sleep(1000);
  check("delete: delete sent for e2",
    deletedRows.some((r) => r.table === "events" && r.filters.some((f) => f[0] === "id" && f[1] === "e2")),
    JSON.stringify(deletedRows.filter((r) => r.table === "events")));
  check("delete: back on events list", !doc.getElementById("page-events").classList.contains("hidden") &&
    (w.location.hash || "") === "#events", w.location.hash);
  await sleep(300);
  const upAfter = [...doc.querySelectorAll("#upcomingEventsList .event-row")].map((r) => r.textContent);
  check("delete: E2 gone from upcoming list", !upAfter.some((t) => t.indexOf("Book Club") !== -1), JSON.stringify(upAfter.map((t) => t.slice(0, 40))));

  // ---------- sidebar nav reaches Events too ----------
  const navBtn = doc.querySelector('.side-link[data-nav="events"]');
  check("sidebar Events button exists", !!navBtn);
  if (navBtn) {
    navBtn.click();
    await sleep(900);
    check("sidebar click: events page opens", !doc.getElementById("page-events").classList.contains("hidden"));
    check("sidebar click: route is #events", (w.location.hash || "") === "#events", w.location.hash);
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
