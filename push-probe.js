#!/usr/bin/env node
/* DigitalSheba — Push notifications functional probe (batch-2 item 9, v8.1).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - Settings -> "Push notifications" row shows the REAL state:
 *      unsupported browser -> "Not supported in this browser", button hidden
 *      permission denied   -> blocked hint, button hidden
 *      supported, no sub   -> "Off" + Turn on button
 *      subscribed + DB row -> "On" + Turn off button
 *  - Turn on: requests permission, subscribes via pushManager with the VAPID
 *    public key (65-byte applicationServerKey), upserts the subscription
 *    (endpoint + p256dh + auth) into push_subscriptions, state flips to On
 *  - Turn off: deletes the DB row and unsubscribes, state flips back to Off
 *  - A browser subscription with NO DB row still shows Off (DB is the source
 *    of truth — the Edge Function only sends to rows in the table)
 *  - Service worker (vm): push event shows a notification with the payload
 *    title/body/url/tag; push with no data falls back to DigitalSheba +
 *    /#notifications; notificationclick focuses the open tab and navigates
 *    it to the payload URL (or opens a new tab when none is open)
 * Also checks the static files (markup, i18n en+bn, CSS, ?v=82, sw.js v82,
 * migration-v18 content, Edge Function source) and that no push secret or
 * VAPID private key leaked into any shipped file.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node push-probe.js [dir]
 * Exit 0 = PASS, 1 = FAIL.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM, VirtualConsole } = require("jsdom");

const DIR = process.argv[2] || __dirname;
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(DIR, "styles.css"), "utf8");
const swSrc = fs.readFileSync(path.join(DIR, "sw.js"), "utf8");
const configSrc = fs.readFileSync(path.join(DIR, "config.js"), "utf8");
const appSrc = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const migSrc = fs.readFileSync(path.join(DIR, "migration-v18.sql"), "utf8");
const edgeSrc = fs.readFileSync(path.join(DIR, "supabase/functions/send-push/index.ts"), "utf8");
let secretsSrc = "";
try { secretsSrc = fs.readFileSync(path.join(DIR, "push-secrets.local.txt"), "utf8"); } catch (e) { /* not present in a fresh checkout */ }

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };

const FAKE_ENDPOINT = "https://fcm.googleapis.com/fcm/send/fake-endpoint-1";
let FAKE_SUBS = []; // push_subscriptions rows: { id, user_id, endpoint, p256dh, auth }
const upsertedRows = [];
const deletedRows = [];

function makeFakeSub(state) {
  // state: shared holder so subscribe/unsubscribe flip the same object
  return {
    endpoint: FAKE_ENDPOINT,
    toJSON: () => ({ endpoint: FAKE_ENDPOINT, keys: { p256dh: "fake-p256dh-key", auth: "fake-auth-key" } }),
    unsubscribe: async () => { state.sub = null; return true; },
  };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._op = null; this._row = null; this._filters = []; this._onConflict = null; }
  select() { return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq() { return this; } in() { return this; }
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
  maybeSingle() { this._single = true; return this; }
  then(res) {
    const applyFilters = (rows) => rows.filter((r) => {
      for (const [c, v] of this._filters) if (r[c] !== v) return false;
      return true;
    });
    if (this._op === "upsert" && this.table === "push_subscriptions") {
      upsertedRows.push({ table: this.table, row: this._row, onConflict: this._onConflict });
      const existing = FAKE_SUBS.find((s) => s.user_id === this._row.user_id && s.endpoint === this._row.endpoint);
      if (existing) Object.assign(existing, this._row);
      else FAKE_SUBS.push({ id: "ps-" + (FAKE_SUBS.length + 1), ...this._row });
    }
    if (this._op === "delete" && this.table === "push_subscriptions") {
      deletedRows.push({ table: this.table, filters: this._filters });
      const ep = (this._filters.find((f) => f[0] === "endpoint") || [])[1];
      const uid = (this._filters.find((f) => f[0] === "user_id") || [])[1];
      FAKE_SUBS = FAKE_SUBS.filter((s) => !(s.endpoint === ep && s.user_id === uid));
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") data = { ...FAKE_PROFILE };
      else if (this.table === "push_subscriptions") data = applyFilters(FAKE_SUBS)[0] ? { ...applyFilters(FAKE_SUBS)[0] } : null;
      else data = null;
    } else if (this.table === "profiles") {
      data = [{ ...FAKE_PROFILE }];
    } else if (this.table === "push_subscriptions") {
      data = applyFilters(FAKE_SUBS).map((s) => ({ ...s }));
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
  rpc: async (fn, args) => {
    if (fn === "register_push_subscription") {
      const row = { user_id: FAKE_USER.id, endpoint: args.p_endpoint, p256dh: args.p_p256dh, auth: args.p_auth };
      upsertedRows.push({ table: "push_subscriptions", row, onConflict: "rpc" });
      FAKE_SUBS = FAKE_SUBS.filter((x) => x.endpoint !== row.endpoint);
      FAKE_SUBS.push({ id: "ps-rpc", ...row });
      return { data: true, error: null };
    }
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

// pushCfg: { supported, permission, requestPermissionResult, preSubscribed, preSeedDb }
async function boot(pushCfg) {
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
  window.confirm = () => true;

  // ---- fake Web Push environment for this boot ----
  const pushState = { sub: null, subscribeCalls: [] };
  if (pushCfg.supported) {
    window.PushManager = class PushManager {};
    window.Notification = {
      permission: pushCfg.permission || "default",
      requestPermission: async () => pushCfg.requestPermissionResult || "granted",
    };
    const reg = {
      pushManager: {
        getSubscription: async () => pushState.sub,
        subscribe: async (opts) => {
          pushState.subscribeCalls.push(opts);
          const sub = makeFakeSub(pushState);
          pushState.sub = sub;
          return sub;
        },
      },
    };
    if (pushCfg.preSubscribed) pushState.sub = makeFakeSub(pushState);
    Object.defineProperty(window.navigator, "serviceWorker", {
      value: { ready: Promise.resolve(reg), register: async () => reg },
      configurable: true,
    });
  }
  // pre-seed a DB row for the fake endpoint when asked
  if (pushCfg.preSeedDb) {
    FAKE_SUBS.push({ id: "ps-seed", user_id: FAKE_USER.id, endpoint: FAKE_ENDPOINT, p256dh: "fake-p256dh-key", auth: "fake-auth-key" });
  }

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return { window, pushState };
}

async function openSettings(window) {
  window.location.hash = "#settings";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(900);
  const doc = window.document;
  if (doc.getElementById("page-settings").classList.contains("hidden")) throw new Error("settings page did not open");
  return {
    state: doc.getElementById("pushState").textContent,
    btn: doc.getElementById("pushToggleBtn"),
  };
}

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const _V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
  check("?v= cache-buster in index.html", !!_V && html.indexOf("styles.css?v=" + _V) !== -1);
  check("push row markup in index.html",
    html.indexOf('id="pushRow"') !== -1 && html.indexOf('id="pushState"') !== -1 &&
    html.indexOf('id="pushToggleBtn"') !== -1 && html.indexOf('data-i18n="push_notifications"') !== -1);
  check("app.js has push code",
    appSrc.indexOf("subscribePush") !== -1 && appSrc.indexOf("unsubscribePush") !== -1 &&
    appSrc.indexOf("paintPushSettings") !== -1 && appSrc.indexOf("push_subscriptions") !== -1 &&
    appSrc.indexOf("urlBase64ToUint8Array") !== -1 && appSrc.indexOf("VAPID_PUBLIC_KEY") !== -1 &&
    appSrc.indexOf("applicationServerKey") !== -1 && appSrc.indexOf("pushManager") !== -1);
  check("i18n keys for push (en+bn)",
    appSrc.indexOf('push_notifications: "Push notifications"') !== -1 &&
    appSrc.indexOf('push_on: "On — this device gets push notifications"') !== -1 &&
    appSrc.indexOf('push_off: "Off"') !== -1 &&
    appSrc.indexOf('push_unsupported: "Not supported in this browser"') !== -1 &&
    appSrc.indexOf('push_turn_on: "Turn on"') !== -1 &&
    appSrc.indexOf('push_notifications: "পুশ নোটিফিকেশন"') !== -1 &&
    appSrc.indexOf('push_turn_on: "চালু করুন"') !== -1 &&
    appSrc.indexOf('push_unsupported: "এই ব্রাউজারে সমর্থিত নয়"') !== -1);
  check("sw.js CACHE_VERSION matches ?v=", swSrc.indexOf('CACHE_VERSION = "v' + _V + '"') !== -1 &&
    swSrc.indexOf("styles.css?v=" + _V) !== -1 && swSrc.indexOf("app.js?v=" + _V) !== -1);
  check("sw.js push + notificationclick handlers",
    swSrc.indexOf('addEventListener("push"') !== -1 &&
    swSrc.indexOf("showNotification") !== -1 &&
    swSrc.indexOf('addEventListener("notificationclick"') !== -1 &&
    swSrc.indexOf("openWindow") !== -1);
  check("config.js has VAPID public key", configSrc.indexOf("VAPID_PUBLIC_KEY") !== -1);
  const vapidMatch = configSrc.match(/VAPID_PUBLIC_KEY:\s*"([^"]+)"/);
  let vapidOk = false;
  if (vapidMatch) {
    const raw = Buffer.from(vapidMatch[1], "base64url");
    vapidOk = raw.length === 65 && raw[0] === 0x04;
  }
  check("VAPID public key is a 65-byte uncompressed P-256 point", vapidOk);
  check("migration-v18 content",
    migSrc.indexOf("create table if not exists public.push_subscriptions") !== -1 &&
    migSrc.indexOf("push_subscriptions_unique_user_endpoint") !== -1 &&
    migSrc.indexOf("push_subscriptions_unique_endpoint") !== -1 &&
    migSrc.indexOf("push_subscriptions_select_own") !== -1 &&
    migSrc.indexOf("push_subscriptions_insert_own") !== -1 &&
    migSrc.indexOf("push_subscriptions_update_own") !== -1 &&
    migSrc.indexOf("push_subscriptions_delete_own") !== -1 &&
    migSrc.indexOf("notify_push_on_notification") !== -1 &&
    migSrc.indexOf("notifications_push_trigger") !== -1 &&
    migSrc.indexOf("pg_net") !== -1 && migSrc.indexOf("net.http_post") !== -1 &&
    migSrc.indexOf("app.push_webhook_url") !== -1 &&
    migSrc.indexOf("push_subscriptions 4 (select/insert/update/delete)") !== -1);
  check("Edge Function send-push source",
    edgeSrc.indexOf("x-push-secret") !== -1 && edgeSrc.indexOf("PUSH_WEBHOOK_SECRET") !== -1 &&
    edgeSrc.indexOf("setVapidDetails") !== -1 && edgeSrc.indexOf("sendNotification") !== -1 &&
    edgeSrc.indexOf("push_subscriptions") !== -1 && edgeSrc.indexOf("SUPABASE_SERVICE_ROLE_KEY") !== -1 &&
    edgeSrc.indexOf("410") !== -1 && edgeSrc.indexOf("404") !== -1 &&
    edgeSrc.indexOf("liked your post") !== -1 && edgeSrc.indexOf("/#notifications") !== -1);
  if (secretsSrc) {
    const priv = (secretsSrc.match(/VAPID_PRIVATE_KEY=([A-Za-z0-9_-]+)/) || [])[1] || "";
    const secret = (secretsSrc.match(/PUSH_WEBHOOK_SECRET=([A-Za-z0-9_-]+)/) || [])[1] || "";
    const shipped = [migSrc, edgeSrc, appSrc, configSrc, swSrc, html, css].join("\n");
    check("no VAPID private key or webhook secret in any shipped file",
      priv.length > 10 && secret.length > 10 &&
      shipped.indexOf(priv) === -1 && shipped.indexOf(secret) === -1);
    // the private key must actually match the public key in config.js
    const crypto = require("crypto");
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(priv, "base64url"));
    const derived = ecdh.getPublicKey(null, "uncompressed").toString("base64")
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    check("VAPID private key matches the public key in config.js",
      vapidMatch && derived === vapidMatch[1]);
  } else {
    check("push-secrets.local.txt present (holds the private key + webhook secret)", false, "file missing");
  }

  // ---------- boot A: supported, no subscription -> Off, then Turn on -> On ----------
  FAKE_SUBS = []; upsertedRows.length = 0; deletedRows.length = 0;
  const a = await boot({ supported: true, permission: "default", requestPermissionResult: "granted" });
  const docA = a.window.document;
  check("boot A: appView visible", !docA.getElementById("appView").classList.contains("hidden"));
  let s = await openSettings(a.window);
  check("settings A: push state is Off with no subscription", s.state === "Off", JSON.stringify(s.state));
  check("settings A: Turn on button visible", !s.btn.classList.contains("hidden") && s.btn.textContent === "Turn on", s.btn.textContent);
  s.btn.click();
  await sleep(800);
  check("subscribe: pushManager.subscribe called once", a.pushState.subscribeCalls.length === 1, "calls=" + a.pushState.subscribeCalls.length);
  const subOpts = a.pushState.subscribeCalls[0] || {};
  check("subscribe: userVisibleOnly + 65-byte VAPID applicationServerKey",
    subOpts.userVisibleOnly === true && subOpts.applicationServerKey instanceof a.window.Uint8Array &&
    subOpts.applicationServerKey.length === 65, "len=" + (subOpts.applicationServerKey && subOpts.applicationServerKey.length));
  check("subscribe: register_push_subscription RPC (B9)",
    upsertedRows.length === 1 && upsertedRows[0].onConflict === "rpc",
    JSON.stringify(upsertedRows));
  const upRow = upsertedRows[0] && upsertedRows[0].row;
  check("subscribe: RPC row has endpoint + p256dh + auth for me",
    !!upRow && upRow.endpoint === FAKE_ENDPOINT && upRow.p256dh === "fake-p256dh-key" &&
    upRow.auth === "fake-auth-key" && upRow.user_id === FAKE_USER.id, JSON.stringify(upRow));
  s = { state: docA.getElementById("pushState").textContent, btn: docA.getElementById("pushToggleBtn") };
  check("settings A: state flips to On after subscribe", s.state.indexOf("On") === 0, JSON.stringify(s.state));
  check("settings A: button now says Turn off", s.btn.textContent === "Turn off", s.btn.textContent);

  // ---------- Turn off -> DB row deleted + unsubscribed, back to Off ----------
  s.btn.click();
  await sleep(800);
  check("unsubscribe: DB row deleted by endpoint", deletedRows.length === 1 &&
    deletedRows[0].filters.some((f) => f[0] === "endpoint" && f[1] === FAKE_ENDPOINT),
    JSON.stringify(deletedRows));
  check("unsubscribe: browser subscription cleared", a.pushState.sub === null);
  s = { state: docA.getElementById("pushState").textContent, btn: docA.getElementById("pushToggleBtn") };
  check("settings A: state back to Off after unsubscribe", s.state === "Off", JSON.stringify(s.state));
  a.window.close();

  // ---------- boot B: subscribed + DB row -> On ----------
  FAKE_SUBS = []; upsertedRows.length = 0; deletedRows.length = 0;
  const b = await boot({ supported: true, permission: "granted", preSubscribed: true, preSeedDb: true });
  s = await openSettings(b.window);
  check("settings B: subscribed + DB row shows On", s.state.indexOf("On") === 0, JSON.stringify(s.state));
  check("settings B: button says Turn off", s.btn.textContent === "Turn off", s.btn.textContent);
  b.window.close();

  // ---------- boot C: subscribed but NO DB row -> Off (DB is source of truth) ----------
  FAKE_SUBS = [];
  const c = await boot({ supported: true, permission: "granted", preSubscribed: true, preSeedDb: false });
  s = await openSettings(c.window);
  check("settings C: browser sub without DB row shows Off", s.state === "Off", JSON.stringify(s.state));
  c.window.close();

  // ---------- boot D: permission denied -> blocked, button hidden ----------
  FAKE_SUBS = [];
  const d = await boot({ supported: true, permission: "denied" });
  s = await openSettings(d.window);
  check("settings D: denied shows blocked hint", s.state.indexOf("Blocked") === 0, JSON.stringify(s.state));
  check("settings D: button hidden when blocked", s.btn.classList.contains("hidden"));
  d.window.close();

  // ---------- boot E: unsupported browser -> not supported, button hidden ----------
  FAKE_SUBS = [];
  const e = await boot({ supported: false });
  s = await openSettings(e.window);
  check("settings E: unsupported shows not-supported hint", s.state.indexOf("Not supported") === 0, JSON.stringify(s.state));
  check("settings E: button hidden when unsupported", s.btn.classList.contains("hidden"));
  check("boot E: no window errors from the push code", errors.length === 0, errors.slice(0, 2).join(" | "));
  e.window.close();

  // ---------- service worker vm test: push + notificationclick ----------
  const handlers = {};
  const shown = [];
  let openedUrl = null;
  let navigatedUrl = null;
  let focused = false;
  const sandbox = {
    console,
    URL,
    Promise,
    self: {
      location: { origin: "http://localhost" },
      skipWaiting: () => Promise.resolve(),
      clients: {
        claim: () => Promise.resolve(),
        matchAll: async () => [{ focus: async () => { focused = true; return "focused"; }, navigate: (u) => { navigatedUrl = u; } }],
        openWindow: async (u) => { openedUrl = u; return {}; },
      },
      registration: {
        showNotification: async (title, opts) => { shown.push({ title, opts }); },
      },
      addEventListener: (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); },
    },
    caches: { open: async () => ({ addAll: async () => {}, match: async () => undefined }), keys: async () => [], delete: async () => true, match: async () => undefined },
    fetch: async () => { throw new Error("offline"); },
  };
  vm.createContext(sandbox);
  vm.runInContext(swSrc, sandbox);
  check("sw: push + notificationclick handlers registered", !!handlers.push && !!handlers.notificationclick);

  let waited = null;
  const pushPayload = { title: "Sakib Hasan", body: "liked your post", url: "/#post/p123", tag: "ds-notif-n1", icon: "/icon-192.png" };
  await handlers.push[0]({ data: { json: () => pushPayload }, waitUntil: (p) => { waited = p; } });
  await waited;
  check("sw push: notification shown with payload title/body",
    shown.length === 1 && shown[0].title === "Sakib Hasan" && shown[0].opts.body === "liked your post",
    JSON.stringify(shown));
  check("sw push: tag + url carried in notification data",
    shown[0] && shown[0].opts.tag === "ds-notif-n1" && shown[0].opts.data && shown[0].opts.data.url === "/#post/p123",
    JSON.stringify(shown[0] && shown[0].opts));
  check("sw push: icon set", shown[0] && shown[0].opts.icon === "/icon-192.png");

  waited = null;
  await handlers.push[0]({ data: null, waitUntil: (p) => { waited = p; } });
  await waited;
  check("sw push: no data falls back to DigitalSheba + /#notifications",
    shown.length === 2 && shown[1].title === "DigitalSheba" && shown[1].opts.data.url === "/#notifications",
    JSON.stringify(shown[1]));

  waited = null;
  let closed = false;
  await handlers.notificationclick[0]({
    notification: { close: () => { closed = true; }, data: { url: "/#post/p123" } },
    waitUntil: (p) => { waited = p; },
  });
  await waited;
  check("sw notificationclick: notification closed", closed === true);
  check("sw notificationclick: open tab focused + navigated to payload URL", focused === true && navigatedUrl === "/#post/p123",
    "focused=" + focused + " navigated=" + navigatedUrl);

  // no open tab -> opens a new window at the URL
  sandbox.self.clients.matchAll = async () => [];
  focused = false; navigatedUrl = null; openedUrl = null;
  waited = null;
  await handlers.notificationclick[0]({
    notification: { close: () => {}, data: { url: "/#notifications" } },
    waitUntil: (p) => { waited = p; },
  });
  await waited;
  check("sw notificationclick: no open tab opens a new window", openedUrl === "/#notifications", "opened=" + openedUrl);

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
