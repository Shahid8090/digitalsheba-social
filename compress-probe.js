#!/usr/bin/env node
/* DigitalSheba — Image auto-compression probe (batch-3 item 1).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * quick-avatar upload path (#avatarQuickFile change -> uploadImage):
 *  - a 4000x3000, 2.4 MB JPEG is downscaled + re-encoded: the file that
 *    reaches storage.upload is the ~800 KB compressed blob, and a toast
 *    shows the saved size ("2.4 MB -> 800 KB").
 *  - a 200 KB JPEG is uploaded untouched (below the 300 KB threshold).
 *  - a 1 MB GIF is uploaded untouched (GIFs are never compressed).
 *  - a 2 MB PNG is re-encoded as PNG (transparency preserved: type stays
 *    image/png) when downscaling is needed.
 *  - a >5 MB image is rejected before any upload.
 * Canvas/Image are stubbed: FakeImage reports 4000x3000, toBlob returns a
 * fixed 800 KB blob of the requested type.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node compress-probe.js [dir]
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
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const FAKE_USER = { id: "11111111-2222-3333-4444-555555555555", email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const FAKE_PROFILE = { id: FAKE_USER.id, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, created_at: new Date().toISOString() };

class Query {
  constructor(table) { this.table = table; this._single = false; }
  select() { return this; }
  eq() { return this; } neq() { return this; } in() { return this; }
  order() { return this; } limit() { return this; } range() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  like() { return this; } ilike() { return this; } is() { return this; } not() { return this; }
  or() { return this; } match() { return this; } filter() { return this; }
  contains() { return this; } textSearch() { return this; }
  insert() { return this; } update() { return this; } delete() { return this; } upsert() { return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; return this; }
  then(res) {
    let data = [];
    if (this._single) data = this.table === "profiles" ? { ...FAKE_PROFILE } : null;
    else if (this.table === "profiles") data = [{ ...FAKE_PROFILE }];
    res({ data, error: null, count: Array.isArray(data) ? data.length : 0 });
    return undefined;
  }
  catch() { return this; }
}
function channelStub() {
  const ch = { on() { return ch; }, subscribe(cb) { if (cb) { try { cb("SUBSCRIBED"); } catch (e) {} } return ch; }, unsubscribe() { return ch; }, track() { return Promise.resolve(); }, presenceState() { return {}; }, send() { return Promise.resolve(); } };
  return ch;
}

// ---- storage.upload captures the file that would go to Supabase ----
const uploads = [];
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
  storage: {
    from: () => ({
      upload: async (p, file, opts) => { uploads.push({ path: p, file, contentType: opts && opts.contentType }); return { data: { path: p }, error: null }; },
      getPublicUrl: (p) => ({ data: { publicUrl: "https://example.com/" + p } }),
      remove: async () => ({ data: [], error: null }),
      list: async () => ({ data: [], error: null }),
      download: async () => ({ data: new Blob([]), error: null }),
    }),
  },
  functions: { invoke: async () => ({ data: null, error: null }) },
};

const COMPRESSED_BYTES = 800 * 1024;

async function main() {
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
  // toBlob pretends the re-encode produced an 800 KB blob of the requested type
  window.HTMLCanvasElement.prototype.toBlob = function (cb, type) {
    cb(new window.Blob([new Uint8Array(COMPRESSED_BYTES)], { type: type || "image/jpeg" }));
  };
  // Fake Image: any photo decodes as 4000x3000 (needs downscaling to 1920)
  window.Image = class {
    constructor() { this.naturalWidth = 4000; this.naturalHeight = 3000; this.onload = null; this.onerror = null; }
    set src(v) { const self = this; setTimeout(() => { if (self.onload) self.onload(); }, 0); }
    get src() { return ""; }
  };
  window.AudioContext = class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); } createOscillator() { return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } }; } createGain() { return { connect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; } get currentTime() { return 0; } get destination() { return {}; } };
  window.webkitAudioContext = window.AudioContext;
  window.MediaRecorder = class { constructor() { this.state = "inactive"; } start() {} stop() {} addEventListener() {} };
  window.RTCPeerConnection = class { constructor() {} createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }

  window.eval(configSrc);
  window.eval(appSrc);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(1500);

  const failures = [];
  function check(name, ok, detail) {
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? " — " + detail : ""));
    if (!ok) failures.push(name);
  }
  check("app boots without window/jsdom errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  check("app view visible after boot", !window.document.getElementById("appView").classList.contains("hidden"));

  const input = window.document.getElementById("avatarQuickFile");
  const toastText = () => window.document.getElementById("toastWrap").textContent || "";
  async function uploadFile(file) {
    uploads.length = 0;
    window.document.getElementById("toastWrap").innerHTML = "";
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
    await sleep(400);
    return uploads[0] || null;
  }
  function makeFile(kb, name, type) {
    return new window.File([new Uint8Array(kb * 1024)], name, { type });
  }

  // 1. Big JPEG: 2.4 MB, 4000x3000 -> compressed to ~800 KB JPEG, toast shows saving
  let up = await uploadFile(makeFile(2400, "photo.jpg", "image/jpeg"));
  check("big JPEG reaches storage compressed (~800 KB)", !!up && up.file.size === COMPRESSED_BYTES, up ? up.file.size + " bytes, type=" + up.file.type : "no upload");
  check("big JPEG stays image/jpeg", !!up && up.file.type === "image/jpeg");
  check("big JPEG storage path keeps .jpg", !!up && /\.jpg$/.test(up.path), up ? up.path : "");
  check("compression toast shows saved size", /2\.3 MB/.test(toastText()) && /800 KB/.test(toastText()), JSON.stringify(toastText().slice(0, 120)));

  // 2. Small JPEG: 200 KB -> untouched
  up = await uploadFile(makeFile(200, "small.jpg", "image/jpeg"));
  check("small JPEG uploaded untouched (200 KB)", !!up && up.file.size === 200 * 1024, up ? up.file.size + " bytes" : "no upload");
  check("small JPEG triggers no compression toast", !/ছবি ছোট করা হয়েছে/.test(toastText()), JSON.stringify(toastText().slice(0, 120)));

  // 3. GIF: 1 MB -> untouched (never compressed)
  up = await uploadFile(makeFile(1024, "anim.gif", "image/gif"));
  check("GIF uploaded untouched (1 MB)", !!up && up.file.size === 1024 * 1024 && up.file.type === "image/gif", up ? up.file.size + " bytes, type=" + up.file.type : "no upload");

  // 4. Big PNG: 2 MB, 4000x3000 -> downscaled but stays image/png
  up = await uploadFile(makeFile(2048, "shot.png", "image/png"));
  check("big PNG reaches storage compressed (~800 KB)", !!up && up.file.size === COMPRESSED_BYTES, up ? up.file.size + " bytes" : "no upload");
  check("big PNG stays image/png (transparency kept)", !!up && up.file.type === "image/png", up ? up.file.type : "");
  check("big PNG storage path keeps .png", !!up && /\.png$/.test(up.path), up ? up.path : "");

  // 5. B5: 6 MB phone photo compresses first, then uploads (was rejected
  //    before compression — most phone photos failed to send)
  up = await uploadFile(makeFile(6144, "huge.jpg", "image/jpeg"));
  check("6 MB image compresses and uploads", !!up && up.file.size === COMPRESSED_BYTES, up ? "uploaded " + up.file.size + " bytes" : "no upload");

  // 6. Static check: compression wired into both image uploaders, videos untouched
  check("compressBeforeUpload called by uploadImage + uploadImageTo", (appSrc.match(/await compressBeforeUpload\(file\)/g) || []).length === 2);
  const mediaFn = appSrc.slice(appSrc.indexOf("async function uploadMediaFile"));
  const mediaBody = mediaFn.slice(0, mediaFn.indexOf("\n  // "));
  check("uploadMediaFile (video/voice) does NOT compress", mediaBody.indexOf("compress") === -1);

  console.log(failures.length === 0 ? "\nCOMPRESS PROBE: PASS" : "\nCOMPRESS PROBE: FAIL (" + failures.length + " failures)");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error("probe crashed:", e && e.stack ? e.stack : e); process.exit(1); });
