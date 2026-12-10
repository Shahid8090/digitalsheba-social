#!/usr/bin/env node
/* DigitalSheba — B1 Auth functional probe (batch-4 bug hunt).
 * Boots the real app in jsdom with a stubbed Supabase client per scenario:
 * logged-out boot, login success/failure/unconfirmed, forgot password,
 * signup wizard validation + taken username + duplicate email + verify
 * screen + resend, signups-closed, banned/maintenance/gone gates,
 * password-recovery landing, expired auth link, onboarding flag scoping,
 * logout cleanup, profile-load error handling.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node auth-probe.js [dir]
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

const USER = { id: "11111111-2222-3333-4444-555555555555", email: "auth@test.local",
  created_at: new Date(Date.now() - 7 * 864e5).toISOString(),
  user_metadata: { name: "Auth Test", username: "auth_test" } };
const PROFILE = { id: USER.id, name: "Auth Test", username: "auth_test", email: USER.email,
  avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false,
  show_active: true, role: "user", is_banned: false, created_at: USER.created_at };

async function boot(opts = {}) {
  const calls = { signIn: [], signUp: [], reset: [], resend: [], signOut: 0, upsert: [] };
  const profile = opts.profile === undefined ? { ...PROFILE } : opts.profile;
  const settings = opts.settings || [];
  class Query {
    constructor(table) { this.table = table; this._single = false; this._eqs = {}; this._op = "select"; }
    select() { return this; }
    eq(col, val) { this._eqs[col] = val; return this; }
    neq() { return this; } in() { return this; }
    order() { return this; } limit() { return this; } range() { return this; }
    gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
    like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
    or() { return this; } match() { return this; } filter() { return this; }
    contains() { return this; } textSearch() { return this; }
    insert() { this._op = "insert"; return this; }
    update() { this._op = "update"; return this; }
    delete() { this._op = "delete"; return this; }
    upsert(row) { this._op = "upsert"; calls.upsert.push({ table: this.table, row }); return this; }
    single() { this._single = true; return this; }
    maybeSingle() { this._single = true; return this; }
    then(res) {
      let data = [], error = null;
      if (opts.profileError && this.table === "profiles" && this._op === "select" && this._eqs.id) {
        res({ data: null, error: { message: "network down" }, count: 0 }); return undefined;
      }
      if (this.table === "site_settings") data = settings;
      else if (this.table === "profiles") {
        if (this._single) {
          if (this._eqs.username) data = this._eqs.username === "taken_name" ? { id: "99999999-8888-7777-6666-555555555555" } : null;
          else data = profile ? { ...profile } : null;
        } else data = profile ? [{ ...profile }] : [];
      } else if (this._single) data = null;
      res({ data, error, count: Array.isArray(data) ? data.length : 0 });
      return undefined;
    }
    catch() { return this; }
  }
  const channelStub = () => {
    const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; },
      unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
    return ch;
  };
  let authCb = null;
  const stubClient = {
    auth: {
      getSession: async () => ({ data: { session: opts.session ? { user: USER, access_token: "fake" } : null }, error: null }),
      onAuthStateChange: (cb) => { authCb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: async () => { calls.signOut++; return { error: null }; },
      signInWithPassword: async (a) => { calls.signIn.push(a); return opts.signInResult || { data: { user: USER, session: { user: USER } }, error: null }; },
      signUp: async (a) => { calls.signUp.push(a); return opts.signUpResult || { data: { user: { ...USER, identities: [{ id: "i1" }] }, session: null }, error: null }; },
      resetPasswordForEmail: async (e, o) => { calls.reset.push({ e, o }); return { data: {}, error: null }; },
      resend: async (a) => { calls.resend.push(a); return { data: {}, error: null }; },
      updateUser: async () => ({ data: { user: USER }, error: null }),
      getUser: async () => ({ data: { user: USER }, error: null }),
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
  const dom = new JSDOM(html, { url: opts.url || "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc });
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
  if (opts.localStorage) for (const [k, v] of Object.entries(opts.localStorage)) window.localStorage.setItem(k, v);
  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(120);
  return { window, doc: window.document, calls, fireAuth: (ev) => authCb && authCb(ev) };
}
const vis = (doc, id) => !doc.getElementById(id).classList.contains("hidden");
const stepVis = (doc, n) => !doc.querySelector(`[data-wiz-step="${n}"]`).classList.contains("hidden");

async function fillWizard(doc, { username = "new_user", email = "new@test.local", password = "secret1" } = {}) {
  doc.getElementById("showSignupBtn").click(); await sleep(10);
  doc.getElementById("wzFirst").value = "New"; doc.getElementById("wzLast").value = "User";
  doc.getElementById("wizNextBtn").click(); await sleep(10);
  doc.getElementById("wzDob").value = "2000-01-15";
  doc.getElementById("wizNextBtn").click(); await sleep(10);
  const radio = doc.querySelector('input[name="wzGender"][value="Male"]');
  radio.checked = true; radio.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
  doc.getElementById("wizNextBtn").click(); await sleep(10);
  doc.getElementById("wzEmail").value = email;
  doc.getElementById("wzUsername").value = username;
  doc.getElementById("wzUsername").dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
  doc.getElementById("wizNextBtn").click(); await sleep(10);
  doc.getElementById("wzPassword").value = password;
}

async function main() {
  // 1. logged-out boot + login failure + forgot validation + unconfirmed resend path
  {
    const { doc, calls } = await boot({ signInResult: { data: {}, error: { message: "Invalid login credentials" } } });
    check("logged-out boot shows auth", vis(doc, "authView") && !vis(doc, "appView"));
    doc.getElementById("loginEmail").value = "auth@test.local";
    doc.getElementById("loginPassword").value = "wrong";
    doc.getElementById("loginForm").dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(60);
    check("login failure shows friendly error", /Incorrect email or password/.test(doc.getElementById("authMsg").textContent), doc.getElementById("authMsg").textContent);
    check("login button re-enabled", !doc.getElementById("loginBtn").disabled);
    doc.getElementById("loginEmail").value = "not-an-email";
    doc.getElementById("forgotBtn").click(); await sleep(30);
    check("forgot with invalid email does not call reset", calls.reset.length === 0, JSON.stringify(calls.reset));
    check("forgot invalid email explains", /valid email/i.test(doc.getElementById("authMsg").textContent), doc.getElementById("authMsg").textContent);
    doc.getElementById("loginEmail").value = "auth@test.local";
    doc.getElementById("forgotBtn").click(); await sleep(30);
    check("forgot sends reset email", calls.reset.length === 1 && calls.reset[0].e === "auth@test.local");
  }
  {
    const { doc, calls } = await boot({ signInResult: { data: {}, error: { message: "Email not confirmed" } } });
    doc.getElementById("loginEmail").value = "auth@test.local";
    doc.getElementById("loginPassword").value = "secret1";
    doc.getElementById("loginForm").dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true, cancelable: true }));
    await sleep(60);
    check("unconfirmed login offers resend", vis(doc, "loginResendBtn"));
    doc.getElementById("loginResendBtn").click(); await sleep(60);
    check("resend calls auth.resend + verify screen", calls.resend.length === 1 && vis(doc, "verifyForm"));
    check("resend cooldown disables button", doc.getElementById("resendCodeBtn").disabled);
  }
  // 2. wizard validation, label, taken username, duplicate email, success verify
  {
    const { doc } = await boot({});
    doc.getElementById("showSignupBtn").click(); await sleep(10);
    check("wizard step1", stepVis(doc, 1));
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard blocks empty name", stepVis(doc, 1) && vis(doc, "wizError"));
    doc.getElementById("wzFirst").value = "New"; doc.getElementById("wzLast").value = "User";
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    const tomorrow = new Date(Date.now() + 864e5);
    const iso = tomorrow.getFullYear() + "-" + String(tomorrow.getMonth() + 1).padStart(2, "0") + "-" + String(tomorrow.getDate()).padStart(2, "0");
    doc.getElementById("wzDob").value = iso;
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard blocks future dob", stepVis(doc, 2) && /future/i.test(doc.getElementById("wizError").textContent));
    doc.getElementById("wzDob").value = "2000-01-15";
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard blocks missing gender", stepVis(doc, 3));
    const radio = doc.querySelector('input[name="wzGender"][value="Female"]');
    radio.checked = true; radio.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("username suggested from name", doc.getElementById("wzUsername").value === "newuser", doc.getElementById("wzUsername").value);
    doc.getElementById("wzEmail").value = "bad";
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard blocks bad email", stepVis(doc, 4));
    doc.getElementById("wzEmail").value = "new@test.local";
    doc.getElementById("wzUsername").value = "Bad Name!";
    doc.getElementById("wzUsername").dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard blocks bad username", stepVis(doc, 4));
    doc.getElementById("wzUsername").value = "new_user";
    doc.getElementById("wizNextBtn").focus();
    doc.getElementById("wizNextBtn").click(); await sleep(10);
    check("wizard step5", stepVis(doc, 5));
    check("step5 button says Create account (even focused)", /create/i.test(doc.getElementById("wizNextBtn").textContent), doc.getElementById("wizNextBtn").textContent);
    doc.getElementById("wizBackBtn").click(); await sleep(10);
    check("back to step4 label Next", stepVis(doc, 4) && /next/i.test(doc.getElementById("wizNextBtn").textContent), doc.getElementById("wizNextBtn").textContent);
  }
  {
    const { doc, calls } = await boot({});
    await fillWizard(doc, { username: "taken_name" });
    doc.getElementById("wizNextBtn").click(); await sleep(80);
    check("taken username blocked before signUp", calls.signUp.length === 0 && /taken/i.test(doc.getElementById("wizError").textContent), doc.getElementById("wizError").textContent);
  }
  {
    // Supabase: existing email + confirmations on => user with identities: [], no session, no error
    const { doc, window } = await boot({ signUpResult: { data: { user: { ...USER, identities: [] }, session: null }, error: null } });
    await fillWizard(doc, { email: "auth@test.local" });
    doc.getElementById("wizNextBtn").click(); await sleep(80);
    check("duplicate email does NOT show verify step", !stepVis(doc, 6));
    check("duplicate email explains already exists", /already/i.test(doc.getElementById("wizError").textContent), doc.getElementById("wizError").textContent);
    check("duplicate email sets no onboarding flag", !window.localStorage.getItem("ds_onboard"));
  }
  {
    const { doc, calls, window } = await boot({});
    await fillWizard(doc, {});
    doc.getElementById("wizNextBtn").click(); await sleep(80);
    check("signup success shows verify step", stepVis(doc, 6) && doc.getElementById("wzVerifyEmail").textContent === "new@test.local");
    check("signup passes metadata", calls.signUp.length === 1 && calls.signUp[0].options.data.username === "new_user" && calls.signUp[0].options.data.dob === "2000-01-15");
    check("onboarding flag scoped to signup email", window.localStorage.getItem("ds_onboard") === "new@test.local", window.localStorage.getItem("ds_onboard"));
    doc.getElementById("wzResendBtn").click(); await sleep(60);
    check("wizard resend works + cooldown", calls.resend.length === 1 && doc.getElementById("wzResendBtn").disabled);
  }
  // 3. signups closed
  {
    const { doc } = await boot({ settings: [{ key: "signups", value: "closed" }] });
    doc.getElementById("showSignupBtn").click(); await sleep(20);
    check("signups closed notice instead of wizard", vis(doc, "signupClosed") && !vis(doc, "signupForm"));
  }
  // 4. gates: banned / maintenance (user vs admin) / gone / profile error
  {
    const { doc } = await boot({ session: true, profile: { ...PROFILE, is_banned: true } });
    check("banned gate", vis(doc, "gateView") && !vis(doc, "appView") && /suspended/i.test(doc.getElementById("gateTitle").textContent));
    doc.getElementById("gateLogoutBtn").click(); await sleep(60);
    check("gate logout returns to login", !vis(doc, "gateView") && vis(doc, "authView") && vis(doc, "loginForm"));
  }
  {
    const { doc } = await boot({ session: true, settings: [{ key: "maintenance", value: "on" }] });
    check("maintenance gate for normal user", vis(doc, "gateView") && /maintenance/i.test(doc.getElementById("gateTitle").textContent));
  }
  {
    const { doc } = await boot({ session: true, profile: { ...PROFILE, role: "super_admin" }, settings: [{ key: "maintenance", value: "on" }] });
    check("admin bypasses maintenance", vis(doc, "appView") && !vis(doc, "gateView"));
  }
  {
    const { doc } = await boot({ session: true, profile: null });
    check("deleted-account gate", vis(doc, "gateView") && /no longer exists/i.test(doc.getElementById("gateTitle").textContent), doc.getElementById("gateTitle").textContent);
  }
  {
    const { doc } = await boot({ session: true, profileError: true });
    check("profile load error is NOT treated as deleted account", !vis(doc, "gateView") && vis(doc, "authView"));
  }
  // 5. recovery landing + expired link
  {
    const { doc } = await boot({ session: true, url: "http://localhost/#access_token=fake&type=recovery" });
    check("recovery lands on security page", vis(doc, "appView") && vis(doc, "page-security"));
    check("recovery tells user to set new password", /set a new password/i.test(doc.getElementById("toastWrap").textContent), doc.getElementById("toastWrap").textContent);
  }
  {
    const { doc, window } = await boot({ url: "http://localhost/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired" });
    check("expired auth link shows explanation", vis(doc, "authView") && /expired|invalid/i.test(doc.getElementById("authMsg").textContent), doc.getElementById("authMsg").textContent);
    check("expired auth link hash cleaned", !/error=/.test(window.location.hash), window.location.hash);
  }
  // 6. onboarding scoping + finish; logout cleanup
  {
    const { doc, window } = await boot({ session: true, localStorage: { ds_onboard: "someoneelse@test.local" } });
    check("onboarding flag for another account does not show", !vis(doc, "onboardView"));
    check("stale onboarding flag cleared", !window.localStorage.getItem("ds_onboard"));
  }
  {
    const { doc, window, calls } = await boot({ session: true, localStorage: { ds_onboard: USER.email } });
    check("onboarding shows for the new account", vis(doc, "onboardView"));
    doc.getElementById("obAvatarSkipBtn").click(); await sleep(10);
    doc.getElementById("obCoverSkipBtn").click(); await sleep(10);
    doc.getElementById("obFinishBtn").click(); await sleep(30);
    check("onboarding finish hides + clears flag", !vis(doc, "onboardView") && !window.localStorage.getItem("ds_onboard"));
    // logout from a non-feed route
    window.location.hash = "#profile/" + USER.id; await sleep(60);
    doc.getElementById("logoutBtnMenu").click(); await sleep(80);
    check("logout shows login form", vis(doc, "authView") && vis(doc, "loginForm") && !vis(doc, "appView"));
    check("logout clears route hash", !/profile/.test(window.location.hash), window.location.hash);
    check("logout called signOut", calls.signOut === 1);
  }
  // 7. session expiry mid-app
  {
    const { doc, fireAuth } = await boot({ session: true });
    check("session boot enters app", vis(doc, "appView"));
    fireAuth("SIGNED_OUT"); await sleep(60);
    check("session expiry returns to login", vis(doc, "authView") && vis(doc, "loginForm") && !vis(doc, "appView"));
  }
  // 8. version markers
  const v = (html.match(/\?v=(\d+)/) || [])[1];
  check("index has ?v= cache buster", !!v, "v=" + v);
  check("google verification meta intact", /google-site-verification/.test(html));

  if (errors.length) { console.log("\nAUTH PROBE FAIL (" + errors.length + ")"); errors.forEach((e) => console.log(" - " + e)); process.exit(1); }
  console.log("\nAUTH PROBE PASS"); process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
