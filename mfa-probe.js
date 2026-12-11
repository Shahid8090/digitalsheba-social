#!/usr/bin/env node
/* DigitalSheba — P2 two-step verification (Supabase TOTP MFA) probe.
 * Boots the real app in jsdom with a stateful stubbed MFA API:
 * A) session restore with verified factor at aal1 -> code challenge gates
 *    the app; wrong code rejected; right code (123456) enters.
 * B) no factor -> app opens; Security page cleans an abandoned unverified
 *    factor, enrol shows QR+secret, wrong confirm code rejected, right
 *    code turns 2FA on; disable requires the code, then 2FA is off.
 * C) cancelling the login challenge signs out back to the login form.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node mfa-probe.js [dir]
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

const errors = [];
const check = (name, cond, extra) => {
  console.log((cond ? "ok   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) errors.push("check failed: " + name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const USER = { id: "11111111-2222-3333-4444-555555555555", email: "mfa@test.local",
  created_at: new Date(Date.now() - 7 * 864e5).toISOString(),
  user_metadata: { name: "Mfa Test", username: "mfa_test" } };
const PROFILE = { id: USER.id, name: "Mfa Test", username: "mfa_test", email: USER.email,
  avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false,
  show_active: true, role: "user", is_banned: false, created_at: USER.created_at };

async function boot(opts = {}) {
  const calls = { signOut: 0, enroll: 0, unenroll: [], verify: [] };
  const mfa = {
    factors: (opts.factors || []).map((f) => ({ ...f })),
    currentLevel: opts.currentLevel || "aal1",
  };
  class Query {
    constructor(table) { this.table = table; this._single = false; }
    select() { return this; }
    eq() { return this; } neq() { return this; } in() { return this; }
    order() { return this; } limit() { return this; } range() { return this; }
    gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
    like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
    or() { return this; } match() { return this; } filter() { return this; }
    contains() { return this; } textSearch() { return this; }
    insert() { return this; } update() { return this; }
    delete() { return this; } upsert() { return this; }
    single() { this._single = true; return this; }
    maybeSingle() { this._single = true; return this; }
    then(res) {
      let data = [];
      if (this.table === "profiles") data = this._single ? { ...PROFILE } : [{ ...PROFILE }];
      else if (this._single) data = null;
      res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
      return undefined;
    }
    catch() { return this; }
  }
  const channelStub = () => {
    const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; },
      unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
    return ch;
  };
  const stubClient = {
    auth: {
      getSession: async () => ({ data: { session: { user: USER, access_token: "fake" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => { calls.signOut++; return { error: null }; },
      signInWithPassword: async () => ({ data: { user: USER, session: { user: USER } }, error: null }),
      signUp: async () => ({ data: { user: USER, session: null }, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      resend: async () => ({ data: {}, error: null }),
      updateUser: async () => ({ data: { user: USER }, error: null }),
      getUser: async () => ({ data: { user: USER }, error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: {
            currentLevel: mfa.currentLevel,
            nextLevel: mfa.factors.some((f) => f.status === "verified") ? "aal2" : mfa.currentLevel,
            currentAuthenticationMethods: [],
          }, error: null }),
        listFactors: async () => ({
          data: {
            all: mfa.factors.map((f) => ({ ...f })),
            totp: mfa.factors.filter((f) => f.status === "verified").map((f) => ({ ...f })),
          }, error: null }),
        enroll: async (a) => {
          calls.enroll++;
          const f = { id: "factor-new", factor_type: "totp", status: "unverified", friendly_name: a.friendlyName };
          mfa.factors.push(f);
          return { data: { id: f.id, type: "totp",
            totp: { qr_code: "data:image/svg+xml;utf-8,<svg></svg>", secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/x" } },
            error: null };
        },
        challenge: async (a) => ({ data: { id: "challenge-1", factor_id: a.factorId }, error: null }),
        verify: async (a) => {
          calls.verify.push(a);
          if (a.code !== "123456") return { data: null, error: { message: "Invalid TOTP code entered" } };
          const f = mfa.factors.find((x) => x.id === a.factorId);
          if (f) f.status = "verified";
          mfa.currentLevel = "aal2";
          return { data: { user: USER, access_token: "fake2" }, error: null };
        },
        unenroll: async (a) => {
          calls.unenroll.push(a.factorId);
          mfa.factors = mfa.factors.filter((f) => f.id !== a.factorId);
          return { data: { id: a.factorId }, error: null };
        },
      },
    },
    from: (t) => new Query(t),
    rpc: async () => ({ data: null, error: null }),
    channel: () => channelStub(),
    removeChannel: () => {},
    storage: { from: () => ({ upload: async () => ({ data: { path: "x" }, error: null }),
      getPublicUrl: () => ({ data: { publicUrl: "https://example.com/x" } }),
      remove: async () => ({ data: [], error: null }), list: async () => ({ data: [], error: null }),
      download: async () => ({ data: new Blob([]), error: null }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  };
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
  const { window } = dom;
  window.addEventListener("error", (e) => errors.push("window.onerror: " + (e.message || e.error)));
  window.supabase = { createClient: () => stubClient };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  window.scrollTo = () => {}; window.scrollBy = () => {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function () {};
  window.HTMLMediaElement.prototype.load = function () {};
  window.URL.createObjectURL = () => "blob:fake"; window.URL.revokeObjectURL = () => {};
  window.navigator.clipboard = { writeText: async () => {}, readText: async () => "" };
  window.navigator.share = async () => {};
  window.HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({}, { get: (t, k) => (k === "canvas" ? this : () => ({})), set: () => true });
  };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); }
    createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; }
    createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; }
    get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({});
    setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {};
    get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(200);
  return { window, doc: window.document, calls, mfa };
}
const vis = (doc, id) => !doc.getElementById(id).classList.contains("hidden");
function submit(doc, formId) {
  doc.getElementById(formId).dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true, cancelable: true }));
}

async function main() {
  // static
  const _v=(html.match(/app\.js\?v=(\d+)/)||[])[1]; check("version bumped", !!_v && html.includes("styles.css?v="+_v));
  check("i18n en+bn", (appSrc.match(/two_factor:/g) || []).length >= 2 &&
    (appSrc.match(/mfa_login_title:/g) || []).length >= 2);
  check("google verification intact", html.includes("google-site-verification"));
  check("no marketplace", !/marketplace/i.test(html + appSrc));

  // A) verified factor + aal1 session -> challenge gates the app
  {
    const { doc } = await boot({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }] });
    check("A challenge shown, app hidden", vis(doc, "mfaForm") && !vis(doc, "appView") && !vis(doc, "loginForm"));
    doc.getElementById("mfaCode").value = "000000";
    submit(doc, "mfaForm"); await sleep(80);
    check("A wrong code rejected, still gated", vis(doc, "mfaForm") && !vis(doc, "appView") &&
      /isn't right/.test(doc.getElementById("authMsg").textContent), doc.getElementById("authMsg").textContent);
    doc.getElementById("mfaCode").value = "123456";
    submit(doc, "mfaForm"); await sleep(250);
    check("A right code enters app", vis(doc, "appView") && !vis(doc, "mfaForm"));
  }

  // B) enrol + disable from the Security page (with abandoned-factor cleanup)
  {
    const { window, doc, calls, mfa } = await boot({
      factors: [{ id: "factor-stale", factor_type: "totp", status: "unverified" }] });
    check("B no verified factor -> app opens directly", vis(doc, "appView") && !vis(doc, "mfaForm"));
    window.location.hash = "#security";
    window.dispatchEvent(new window.Event("hashchange"));
    await sleep(200);
    check("B abandoned unverified factor cleaned", calls.unenroll.includes("factor-stale"),
      JSON.stringify(calls.unenroll));
    check("B status off + enable offered", vis(doc, "mfaEnableBtn") && !vis(doc, "mfaDisableBtn") &&
      /Off/.test(doc.getElementById("mfaStatus").textContent));
    doc.getElementById("mfaEnableBtn").click(); await sleep(80);
    check("B enrol shows QR + secret", vis(doc, "mfaEnrollArea") &&
      doc.getElementById("mfaQr").src.startsWith("data:image/svg") &&
      doc.getElementById("mfaSecret").textContent === "JBSWY3DPEHPK3PXP");
    doc.getElementById("mfaEnrollCode").value = "000000";
    doc.getElementById("mfaEnrollConfirmBtn").click(); await sleep(80);
    check("B wrong confirm code keeps enrol open, factor unverified",
      vis(doc, "mfaEnrollArea") && mfa.factors.every((f) => f.status !== "verified"));
    doc.getElementById("mfaEnrollCode").value = "123456";
    doc.getElementById("mfaEnrollConfirmBtn").click(); await sleep(120);
    check("B right code turns 2FA on", !vis(doc, "mfaEnrollArea") && vis(doc, "mfaDisableBtn") &&
      /On/.test(doc.getElementById("mfaStatus").textContent) &&
      mfa.factors.some((f) => f.status === "verified"));
    doc.getElementById("mfaDisableBtn").click(); await sleep(40);
    check("B disable asks for code first", vis(doc, "mfaDisableArea"));
    doc.getElementById("mfaDisableCode").value = "000000";
    doc.getElementById("mfaDisableConfirmBtn").click(); await sleep(80);
    check("B wrong disable code keeps 2FA on", mfa.factors.some((f) => f.status === "verified"));
    doc.getElementById("mfaDisableCode").value = "123456";
    doc.getElementById("mfaDisableConfirmBtn").click(); await sleep(120);
    check("B right disable code turns 2FA off", vis(doc, "mfaEnableBtn") &&
      !mfa.factors.some((f) => f.status === "verified"));
  }

  // C) cancel at the login challenge
  {
    const { doc, calls } = await boot({ factors: [{ id: "factor-1", factor_type: "totp", status: "verified" }] });
    check("C challenge shown", vis(doc, "mfaForm"));
    doc.getElementById("mfaCancelBtn").click(); await sleep(80);
    check("C cancel signs out to login form", calls.signOut === 1 && vis(doc, "loginForm") && !vis(doc, "mfaForm"));
  }

  const real = errors.filter((e) => !/check failed/.test(e));
  check("no window/jsdom errors", real.length === 0, real.slice(0, 3).join(" | "));
  console.log(errors.length ? "\nFAIL (" + errors.length + ")" : "\nPASS — mfa-probe");
  process.exit(errors.length ? 1 : 0);
}
main();
