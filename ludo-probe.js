#!/usr/bin/env node
/* DigitalSheba — Ludo game probe (batch-3 item 16, v8.23).
 * Boots the real app in jsdom with a stubbed Supabase client and drives the
 * feature end-to-end:
 *  - static: migration-v40 (table, 4 policies, 3 SECURITY DEFINER RPCs,
 *    realtime publication, 'ludo_invite' in both type checks), ?v=104,
 *    i18n en+bn, CSS classes, send-push ludo_invite text + deep-link,
 *    menu item, 17 notif pref toggles
 *  - boot A (host): lobby lists open + my rooms; cancel own waiting room;
 *    create 2-player room; invite Sakib (ludo_invite notification);
 *    Sakib joins (rpc); host starts (rpc: red+yellow, 8 tokens); roll 6
 *    (stubbed random) -> token out of base, extra turn; roll 1 -> single
 *    legal move auto-plays, turn passes to yellow; leave mid-game ->
 *    Sakib wins by default
 *  - boot B (Sakib's view): Join a Rahim room via lobby (rpc); seeded
 *    ludo_invite notification renders "invited you to play Ludo" and
 *    clicking it opens the game room; Settings shows 17 toggles
 *  - boot C (capture): red token at p=9, yellow token on the same track
 *    square (p=36 -> track 10) -> roll 1 -> red lands, yellow returns to
 *    base, extra turn stays with red
 *  - boot D (safe square): yellow token on the safe star (track 8, p=34) ->
 *    red lands on it, no capture, turn passes
 *  - boot E (three 6s + win): sixes=2, roll 6 -> turn lost to yellow;
 *    then red [56,56,56,55], roll 1 -> last token home -> game finished,
 *    winner red, "You win!", Rematch creates a new room + invites Sakib
 * The stub rpc emulates the migration-v40 functions (join/start/leave with
 * the same validation rules) and the stub update enforces the updated_at
 * optimistic-concurrency guard the app relies on.
 * Usage: NODE_PATH=$HOME/workspace/.smoke-node/node_modules node ludo-probe.js [dir]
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
const migSrc = fs.readFileSync(path.join(DIR, "migration-v40.sql"), "utf8");
const pushSrc = fs.readFileSync(path.join(DIR, "supabase/functions/send-push/index.ts"), "utf8");

const errors = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => errors.push("jsdomError: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : String(e))));
virtualConsole.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));

const ME_ID = "11111111-2222-3333-4444-555555555555";
const SAKIB_ID = "22222222-3333-4444-5555-666666666666";
const RAHIM_ID = "33333333-4444-5555-6666-777777777777";
let FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
const SAKIB_USER = { id: SAKIB_ID, email: "sakib@test.local", user_metadata: { name: "Sakib Hasan", username: "sakib_test" } };
const NOW = new Date();
const pad2 = (n) => String(n).padStart(2, "0");
const todayKey = (d) => { const x = new Date(d); return x.getFullYear() + "-" + pad2(x.getMonth() + 1) + "-" + pad2(x.getDate()); };
let FAKE_PROFILE = { id: ME_ID, name: "Smoke Test", username: "smoke_test", email: FAKE_USER.email, avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: "1990-01-15", created_at: new Date().toISOString() };
const SAKIB = { id: SAKIB_ID, name: "Sakib Hasan", username: "sakib_test", email: "sakib@test.local", avatar_url: null, cover_url: null, city: "Dhaka", bio: "", verified: false, show_active: true, dob: "1998-05-10", created_at: new Date().toISOString() };
const RAHIM = { id: RAHIM_ID, name: "Rahim Uddin", username: "rahim_test", email: "rahim@test.local", avatar_url: null, cover_url: null, city: "Chattogram", bio: "", verified: false, show_active: true, dob: "1997-03-20", created_at: new Date().toISOString() };
const ALL_PROFILES = [FAKE_PROFILE, SAKIB, RAHIM];
function profOf(id) { return ALL_PROFILES.find((p) => p.id === id); }

const FAKE_FRIEND_REQS = [
  { id: "fr1", sender_id: ME_ID, receiver_id: SAKIB_ID, status: "accepted", created_at: new Date().toISOString() },
  { id: "fr2", sender_id: ME_ID, receiver_id: RAHIM_ID, status: "accepted", created_at: new Date().toISOString() },
];
let FAKE_NOTIFICATIONS = [];
let FAKE_PREFS = [];
let RPC_CALLS = [];
let UPDATE_CALLS = [];
let notifSeq = 1;
let gameSeq = 100;
function prefOn(type) {
  const row = FAKE_PREFS.find((p) => p.user_id === FAKE_USER.id && p.type === type);
  return !row || row.enabled !== false;
}

// ---------- ludo fixtures ----------
function defaultState() {
  return { players: [], tokens: {}, turn: null, phase: "roll", dice: null, sixes: 0, winner: null, moves: 0 };
}
let FAKE_GAMES = [];
function seedGames(kind) {
  const base = (o) => Object.assign({
    winner_id: null, created_at: "2026-12-08T00:00:00.000Z",
    updated_at: "2026-12-08T00:00:00.000Z", finished_at: null,
  }, o);
  if (kind === "lobby") {
    FAKE_GAMES = [
      base({ id: "g-open", host_id: SAKIB_ID, status: "waiting", max_players: 4, state: Object.assign(defaultState(), { players: [{ user_id: SAKIB_ID }] }), updated_at: "2026-12-08T00:00:01.000Z" }),
      base({ id: "g-mine", host_id: ME_ID, status: "waiting", max_players: 4, state: Object.assign(defaultState(), { players: [{ user_id: ME_ID }] }), updated_at: "2026-12-08T00:00:02.000Z" }),
    ];
  } else if (kind === "join") {
    FAKE_GAMES = [
      base({ id: "g-open2", host_id: RAHIM_ID, status: "waiting", max_players: 4, state: Object.assign(defaultState(), { players: [{ user_id: RAHIM_ID }] }), updated_at: "2026-12-08T00:00:01.000Z" }),
    ];
  } else if (kind === "capture") {
    // লাল p=9 (ট্র্যাক 10), হলুদ p=36 → (26+36)%52 = 10 — একই ঘর
    FAKE_GAMES = [
      base({ id: "g-play", host_id: ME_ID, status: "playing", max_players: 2,
        state: { players: [{ user_id: ME_ID, color: "red" }, { user_id: SAKIB_ID, color: "yellow" }],
          tokens: { red: [9, -1, -1, -1], yellow: [36, -1, -1, -1] },
          turn: "red", phase: "roll", dice: null, sixes: 0, winner: null, moves: 3 } }),
    ];
  } else if (kind === "safe") {
    // লাল p=7 → 1 পড়লে p=8 (ট্র্যাক 8, নিরাপদ তারা); হলুদ p=34 →
    // (26+34)%52 = 8 — একই নিরাপদ ঘরে, তবু খাওয়া যাবে না
    FAKE_GAMES = [
      base({ id: "g-safe", host_id: ME_ID, status: "playing", max_players: 2,
        state: { players: [{ user_id: ME_ID, color: "red" }, { user_id: SAKIB_ID, color: "yellow" }],
          tokens: { red: [7, -1, -1, -1], yellow: [34, -1, -1, -1] },
          turn: "red", phase: "roll", dice: null, sixes: 0, winner: null, moves: 2 } }),
    ];
  } else if (kind === "sixes") {
    FAKE_GAMES = [
      base({ id: "g-sixes", host_id: ME_ID, status: "playing", max_players: 2,
        state: { players: [{ user_id: ME_ID, color: "red" }, { user_id: SAKIB_ID, color: "yellow" }],
          tokens: { red: [-1, -1, -1, -1], yellow: [-1, -1, -1, -1] },
          turn: "red", phase: "roll", dice: null, sixes: 2, winner: null, moves: 5 } }),
    ];
  } else FAKE_GAMES = [];
}
function findGame(id) { return FAKE_GAMES.find((g) => g.id === id); }
function ludoColorsFor(n) { return n === 2 ? ["red", "yellow"] : n === 3 ? ["red", "green", "yellow"] : ["red", "green", "yellow", "blue"]; }
// Emulates migration-v40 ludo_join_game (server rules).
function emulateJoin(params, uid) {
  const g = findGame(params.p_game_id);
  if (!g) return { ok: false, error: "game_not_found" };
  if (g.status !== "waiting") return { ok: false, error: "game_not_waiting" };
  if (g.state.players.some((p) => p.user_id === uid)) return { ok: false, error: "already_joined" };
  if (g.state.players.length >= g.max_players) return { ok: false, error: "game_full" };
  g.state.players.push({ user_id: uid });
  g.updated_at = new Date().toISOString();
  return { ok: true, players: g.state.players.length };
}
// Emulates migration-v40 ludo_start_game (server rules).
function emulateStart(params, uid) {
  const g = findGame(params.p_game_id);
  if (!g) return { ok: false, error: "game_not_found" };
  if (g.host_id !== uid) return { ok: false, error: "not_host" };
  if (g.status !== "waiting") return { ok: false, error: "game_not_waiting" };
  if (g.state.players.length < 2) return { ok: false, error: "need_two_players" };
  const cols = ludoColorsFor(g.state.players.length);
  g.state.players.forEach((p, i) => { p.color = cols[i]; });
  const tokens = {};
  cols.forEach((c) => { tokens[c] = [-1, -1, -1, -1]; });
  g.state.tokens = tokens;
  g.state.turn = "red"; g.state.phase = "roll"; g.state.dice = null; g.state.sixes = 0; g.state.winner = null; g.state.moves = 0;
  g.status = "playing";
  g.updated_at = new Date().toISOString();
  return { ok: true, players: g.state.players.length };
}
// Emulates migration-v40 ludo_leave_game (server rules, faithful subset).
function emulateLeave(params, uid) {
  const g = findGame(params.p_game_id);
  if (!g) return { ok: false, error: "game_not_found" };
  if (g.status === "finished" || g.status === "cancelled") return { ok: false, error: "game_over" };
  const idx = g.state.players.findIndex((p) => p.user_id === uid);
  if (idx === -1) return { ok: false, error: "not_a_player" };
  const myColor = g.state.players[idx].color || null;
  g.state.players.splice(idx, 1);
  if (myColor) delete g.state.tokens[myColor];
  if (g.status === "waiting") {
    if (!g.state.players.length) { g.status = "cancelled"; g.finished_at = new Date().toISOString(); return { ok: true, cancelled: true }; }
    if (g.host_id === uid) g.host_id = g.state.players[0].user_id;
    g.updated_at = new Date().toISOString();
    return { ok: true, players: g.state.players.length };
  }
  if (!g.state.players.length) { g.status = "cancelled"; g.finished_at = new Date().toISOString(); return { ok: true, cancelled: true }; }
  if (g.state.players.length === 1) {
    g.status = "finished"; g.winner_id = g.state.players[0].user_id;
    g.state.winner = g.state.players[0].color; g.state.phase = "over"; g.finished_at = new Date().toISOString();
    return { ok: true, winner: g.state.players[0].user_id };
  }
  if (g.state.turn === myColor) {
    const next = g.state.players[idx % g.state.players.length];
    g.state.turn = next.color; g.state.phase = "roll"; g.state.dice = null; g.state.sixes = 0;
  }
  if (g.host_id === uid) g.host_id = g.state.players[0].user_id;
  g.updated_at = new Date().toISOString();
  return { ok: true, players: g.state.players.length };
}

class Query {
  constructor(table) { this.table = table; this._single = false; this._maybe = false; this._op = null; this._row = null; this._filters = []; this._in = null; this._isNull = null; this._neq = []; this._gt = []; this._gte = []; this._lt = []; this._lte = []; this._sel = null; this._order = null; this._inserted = null; }
  select(s) { this._sel = s; return this; }
  eq(c, v) { this._filters.push([c, v]); return this; }
  neq(c, v) { this._neq.push([c, v]); return this; }
  in(col, vals) { this._in = { col, vals }; return this; }
  order(col, opts) { this._order = { col, asc: !opts || opts.ascending !== false }; return this; }
  limit() { return this; }
  range() { return this; }
  gte(c, v) { this._gte.push([c, v]); return this; }
  lte(c, v) { this._lte.push([c, v]); return this; }
  gt(c, v) { this._gt.push([c, v]); return this; }
  lt(c, v) { this._lt.push([c, v]); return this; }
  like() { return this; } ilike() { return this; }
  is(c, v) { if (v === null) this._isNull = c; return this; }
  not() { return this; }
  or(s) { this._or = s; return this; } match() { return this; } filter() { return this; }
  contains(c, v) { this._contains = [c, v]; return this; } textSearch() { return this; }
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
      if (this._contains) {
        const uid = this._contains[1].players[0].user_id;
        if (!((r.state && r.state.players) || []).some((x) => x.user_id === uid)) return false;
      }
      if (this._in && this._in.vals.indexOf(r[this._in.col]) === -1) return false;
      if (this._isNull && r[this._isNull] !== null && r[this._isNull] !== undefined) return false;
      for (const [c, v] of this._neq) if (r[c] === v) return false;
      for (const [c, v] of this._gt) if (!(r[c] > v)) return false;
      for (const [c, v] of this._gte) if (!(r[c] >= v)) return false;
      for (const [c, v] of this._lt) if (!(r[c] < v)) return false;
      for (const [c, v] of this._lte) if (!(r[c] <= v)) return false;
      if (this._or) {
        const andGroups = [...this._or.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1]);
        let ok;
        if (andGroups.length) {
          ok = andGroups.some((g) => g.split(",").every((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          }));
        } else {
          ok = this._or.split(",").some((term) => {
            const [c, v] = term.split(".eq.");
            return String(r[c]) === v;
          });
        }
        if (!ok) return false;
      }
      return true;
    });
    const sortRows = (rows) => {
      if (!this._order) return rows;
      const { col, asc } = this._order;
      return [...rows].sort((a, b) => {
        if (a[col] < b[col]) return asc ? -1 : 1;
        if (a[col] > b[col]) return asc ? 1 : -1;
        return 0;
      });
    };
    if (this._op === "insert") {
      if (this.table === "notifications") {
        const row = { id: "n" + (notifSeq++), created_at: new Date().toISOString(), is_read: false, ...this._row };
        FAKE_NOTIFICATIONS.push(row);
        this._inserted = row;
      } else if (this.table === "ludo_games") {
        const row = {
          id: "g-new-" + (gameSeq++), host_id: this._row.host_id, status: this._row.status || "waiting",
          max_players: this._row.max_players || 4, state: defaultState(), winner_id: null,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(), finished_at: null,
        };
        FAKE_GAMES.push(row);
        this._inserted = row;
      }
    }
    if (this._op === "update") {
      if (this.table === "notifications") {
        applyFilters(FAKE_NOTIFICATIONS).forEach((x) => Object.assign(x, this._row));
      } else if (this.table === "ludo_games") {
        // মেলানো সারি আগে ধরি — payload-এ updated_at বদলে গেলে পরে
        // একই ফিল্টারে আর মিলবে না।
        this._matchedRows = applyFilters(FAKE_GAMES);
        this._matchedRows.forEach((x) => Object.assign(x, this._row));
        UPDATE_CALLS.push({ table: "ludo_games", row: { ...this._row }, matched: this._matchedRows.length });
      }
    }
    if (this._op === "delete") {
      if (this.table === "ludo_games") {
        const matched = applyFilters(FAKE_GAMES);
        this._deletedRows = matched.map((g) => ({ id: g.id }));
        matched.forEach((x) => { const i = FAKE_GAMES.indexOf(x); if (i !== -1) FAKE_GAMES.splice(i, 1); });
      }
    }
    let data = [];
    if (this._single) {
      if (this.table === "profiles") {
        if (eqVal("username")) data = ALL_PROFILES.find((p) => p.username === eqVal("username")) || null;
        else if (eqVal("id")) data = ALL_PROFILES.find((p) => p.id === eqVal("id")) || null;
        else data = { ...FAKE_PROFILE };
      } else if (this.table === "ludo_games") {
        data = this._inserted ? { ...this._inserted, state: JSON.parse(JSON.stringify(this._inserted.state)) }
          : (findGame(eqVal("id")) ? { ...findGame(eqVal("id")), state: JSON.parse(JSON.stringify(findGame(eqVal("id")).state)) } : null);
      } else data = null;
    } else if (this.table === "profiles") {
      if (this._in && this._in.col === "id") data = ALL_PROFILES.filter((p) => this._in.vals.indexOf(p.id) !== -1).map((p) => ({ ...p }));
      else data = ALL_PROFILES.map((p) => ({ ...p }));
    } else if (this.table === "friend_requests") {
      data = applyFilters(FAKE_FRIEND_REQS).map((r) => ({ ...r }));
    } else if (this.table === "follows") {
      data = [];
    } else if (this.table === "posts") {
      data = [];
    } else if (this.table === "ludo_games") {
      if (this._op === "delete") {
        data = this._deletedRows || [];
      } else if (this._op === "update") {
        data = (this._matchedRows || []).map((g) => ({ ...g, state: JSON.parse(JSON.stringify(g.state)) }));
      } else {
        data = sortRows(applyFilters(FAKE_GAMES)).map((g) => ({ ...g, state: JSON.parse(JSON.stringify(g.state)) }));
      }
    } else if (this.table === "notifications") {
      data = applyFilters(FAKE_NOTIFICATIONS).map((n) => ({ ...n, profiles: profOf(n.actor_id) || { name: "Someone" } }));
      if (this._order && this._order.col === "created_at") {
        data.sort((a, b) => this._order.asc ? new Date(a.created_at) - new Date(b.created_at) : new Date(b.created_at) - new Date(a.created_at));
      }
    } else if (this.table === "notification_preferences") {
      data = applyFilters(FAKE_PREFS).map((r) => ({ ...r }));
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
  rpc: async (fn, params) => {
    if (fn === "notif_type_enabled") return { data: prefOn(params.p_type), error: null };
    if (fn === "create_event_reminder") return { data: false, error: null };
    if (fn === "create_daily_notification") return { data: false, error: null };
    if (fn === "ludo_join_game") {
      const out = emulateJoin(params || {}, FAKE_USER.id);
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: out });
      return { data: out, error: null };
    }
    if (fn === "ludo_start_game") {
      const out = emulateStart(params || {}, FAKE_USER.id);
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: out });
      return { data: out, error: null };
    }
    if (fn === "ludo_save_state") {
      const g = findGame(params.p_game_id);
      let out;
      if (!g) out = { ok: false, error: "game_not_found" };
      else if (g.updated_at !== params.p_expected_updated_at) out = { ok: false, error: "conflict" };
      else {
        g.state = JSON.parse(JSON.stringify(params.p_state));
        if (g.state.phase === "over") { g.status = "finished"; g.winner_id = FAKE_USER.id; g.finished_at = new Date().toISOString(); }
        g.updated_at = new Date(Date.now() + 1).toISOString();
        out = { ok: true, game: { ...g, state: JSON.parse(JSON.stringify(g.state)) } };
      }
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: out });
      return { data: out, error: null };
    }
    if (fn === "ludo_kick_player") {
      const g = findGame(params.p_game_id);
      let out = { ok: false, error: "not_a_player" };
      if (g && g.host_id === FAKE_USER.id && g.status === "waiting") {
        const before = g.state.players.length;
        g.state.players = g.state.players.filter((x) => x.user_id !== params.p_user_id);
        if (g.state.players.length < before) out = { ok: true, players: g.state.players.length };
      }
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: out });
      return { data: out, error: null };
    }
    if (fn === "ludo_leave_game") {
      const out = emulateLeave(params || {}, FAKE_USER.id);
      RPC_CALLS.push({ fn, params: { ...(params || {}) }, data: out });
      return { data: out, error: null };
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
  window.RTCPeerConnection = class { constructor() { this.state = "inactive"; } createOffer = async () => ({}); createAnswer = async () => ({}); setLocalDescription = async () => {}; setRemoteDescription = async () => {}; addEventListener() {}; addTrack() {}; close() {}; get onicecandidate() { return null; } set onicecandidate(v) {} get ontrack() { return null; } set ontrack(v) {} };
  window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [], getVideoTracks: () => [], getAudioTracks: [] }), enumerateDevices: async () => [] };
  if (!window.crypto || !window.crypto.randomUUID) { try { Object.defineProperty(window, "crypto", { value: { randomUUID: () => "00000000-0000-4000-8000-000000000000", getRandomValues: (a) => a } }); } catch (e) {} }
  window.confirm = () => true;

  window.eval(configSrc);
  window.eval(appSrc);
  await sleep(1800);
  return window;
}
function navToHash(w, hash) {
  w.location.hash = hash;
  w.dispatchEvent(new w.Event("hashchange"));
}
const ludoRpcs = () => RPC_CALLS.filter((c) => c.fn.indexOf("ludo_") === 0);

async function main() {
  // ---------- static file checks ----------
  check("google-site-verification meta still present", html.indexOf("google-site-verification") !== -1);
  const VM = (html.match(/styles\.css\?v=(\d+)/) || [])[1];
  check("index.html serves current ?v=", !!VM && html.indexOf("app.js?v=" + VM) !== -1);
  check("sw.js CACHE_VERSION matches ?v=", !!VM && swSrc.indexOf('CACHE_VERSION = "v' + VM + '"') !== -1 && swSrc.indexOf("styles.css?v=" + VM) !== -1 && swSrc.indexOf("app.js?v=" + VM) !== -1);
  check("menu has Ludo item", html.indexOf('data-nav="ludo"') !== -1 && html.indexOf('data-i18n="ludo"') !== -1);
  check("ludo pages exist in index.html",
    html.indexOf('id="page-ludo"') !== -1 && html.indexOf('id="page-ludogame"') !== -1 &&
    html.indexOf('id="ludoBoard"') !== -1 && html.indexOf('id="ludoTokens"') !== -1 &&
    html.indexOf('id="ludoDice"') !== -1 && html.indexOf('id="ludoRollBtn"') !== -1 &&
    html.indexOf('id="ludoStartBtn"') !== -1 && html.indexOf('id="ludoInviteBtn"') !== -1 &&
    html.indexOf('id="ludoJoinRoomBtn"') !== -1 &&
    html.indexOf('id="ludoRematchBtn"') !== -1);
  check("app.js has Ludo engine + UI",
    appSrc.indexOf("LUDO_TRACK") !== -1 && appSrc.indexOf("ludoApplyMove") !== -1 &&
    appSrc.indexOf("ludoLegalMoves") !== -1 && appSrc.indexOf("LUDO_SAFE") !== -1 &&
    appSrc.indexOf("ludo_join_game") !== -1 && appSrc.indexOf("ludo_start_game") !== -1 &&
    appSrc.indexOf("ludo_leave_game") !== -1 && appSrc.indexOf("buildLudoBoard") !== -1 &&
    appSrc.indexOf("ludoSaveState") !== -1 && appSrc.indexOf('"ludo_invite"') !== -1 &&
    appSrc.indexOf('navTo("ludogame", lgid)') !== -1 &&
    appSrc.indexOf("ludo_invite") !== -1 && appSrc.indexOf("invited you to play Ludo") !== -1 &&
    (appSrc.match(/LUDO_TRACK/g) || []).length >= 2);
  check("Ludo track has 52 cells", (() => {
    const m = appSrc.match(/var LUDO_TRACK = \[([\s\S]*?)\];/);
    if (!m) return false;
    return (m[1].match(/\[[0-9]+, [0-9]+\]/g) || []).length === 52;
  })());
  check("i18n keys for Ludo (en+bn)",
    appSrc.indexOf('ludo: "Ludo"') !== -1 && appSrc.indexOf('ludo: "লুডু"') !== -1 &&
    appSrc.indexOf('roll_dice: "Roll dice"') !== -1 && appSrc.indexOf('roll_dice: "ছক্কা ফেলুন"') !== -1 &&
    appSrc.indexOf('notif_pref_ludo_invite: "Ludo invites"') !== -1 &&
    appSrc.indexOf('notif_pref_ludo_invite: "লুডু আমন্ত্রণ"') !== -1 &&
    appSrc.indexOf('you_win: "You win!"') !== -1 && appSrc.indexOf('you_win: "আপনি জিতেছেন!"') !== -1);
  check("CSS has Ludo board/token/dice rules",
    css.indexOf(".ludo-board") !== -1 && css.indexOf(".ludo-token-movable") !== -1 &&
    css.indexOf(".ludo-dice") !== -1 && css.indexOf(".ludo-center") !== -1 &&
    css.indexOf(".ludo-cell-safe") !== -1 && css.indexOf(".ludo-player-chip") !== -1 &&
    css.indexOf(".ludo-room-row") !== -1);
  check("send-push has ludo_invite text + game deep-link",
    pushSrc.indexOf('ludo_invite: "invited you to play Ludo"') !== -1 &&
    pushSrc.indexOf('n.type === "ludo_invite"') !== -1 &&
    pushSrc.indexOf("/#ludogame/") !== -1);
  check("migration-v40 content",
    migSrc.indexOf("create table if not exists public.ludo_games") !== -1 &&
    migSrc.indexOf("ludo_games_select") !== -1 && migSrc.indexOf("ludo_games_insert_own") !== -1 &&
    migSrc.indexOf("ludo_games_update_player") !== -1 && migSrc.indexOf("ludo_games_delete_host") !== -1 &&
    migSrc.indexOf("ludo_join_game") !== -1 && migSrc.indexOf("ludo_start_game") !== -1 &&
    migSrc.indexOf("ludo_leave_game") !== -1 && migSrc.indexOf("security definer") !== -1 &&
    migSrc.indexOf("supabase_realtime add table public.ludo_games") !== -1 &&
    migSrc.indexOf("'ludo_invite'") !== -1 &&
    migSrc.indexOf("grant execute on function public.ludo_join_game") !== -1 &&
    migSrc.indexOf("grant execute on function public.ludo_start_game") !== -1 &&
    migSrc.indexOf("grant execute on function public.ludo_leave_game") !== -1);

  // ---------- boot A: host flow (lobby -> cancel -> create -> invite -> join -> start -> play -> leave) ----------
  FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = []; UPDATE_CALLS = [];
  seedGames("lobby");
  let w = await boot();
  check("boot A: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navToHash(w, "#ludo");
  await sleep(700);
  let openRows = [...w.document.querySelectorAll("#ludoOpenList .ludo-room-row")];
  let myRows = [...w.document.querySelectorAll("#ludoMyList .ludo-room-row")];
  check("boot A: lobby shows 2 open rooms", openRows.length === 2, "got " + openRows.length);
  check("boot A: lobby shows 1 of my games", myRows.length === 1, "got " + myRows.length);
  check("boot A: Sakib's room has Join, mine has Open",
    openRows.some((r) => r.textContent.indexOf("Join") !== -1) &&
    openRows.some((r) => r.textContent.indexOf("Open") !== -1));
  // নিজের waiting রুম খুলে বাতিল করি
  const mineOpenBtn = openRows.find((r) => r.textContent.indexOf("Open") !== -1).querySelector("button");
  mineOpenBtn.click();
  await sleep(700);
  check("boot A: waiting room shows 1 player + Start disabled",
    w.document.querySelectorAll("#ludoWaitingList .ludo-wait-row").length === 1 &&
    w.document.getElementById("ludoStartBtn").disabled === true);
  const invSel = w.document.getElementById("ludoInviteSelect");
  await sleep(500);
  check("boot A: invite select lists Sakib + Rahim",
    invSel && invSel.options.length === 2, invSel ? "got " + invSel.options.length : "no select");
  w.document.getElementById("ludoCancelBtn").click();
  await sleep(700);
  check("boot A: cancel removes the room, back in lobby",
    w.location.hash.indexOf("#ludo") !== -1 && !findGame("g-mine"),
    "hash=" + w.location.hash + " games=" + FAKE_GAMES.map((g) => g.id).join(","));
  // ২ জনের রুম তৈরি করি
  const maxSel = w.document.getElementById("ludoMaxPlayers");
  maxSel.value = "2";
  w.document.getElementById("ludoCreateBtn").click();
  await sleep(800);
  const newGame = FAKE_GAMES.find((g) => g.id.indexOf("g-new-") === 0);
  check("boot A: room created + navigated to it",
    !!newGame && w.location.hash.indexOf("#ludogame/" + newGame.id) !== -1,
    "hash=" + w.location.hash);
  check("boot A: new room is waiting, 1 player (me), max 2",
    !!newGame && newGame.status === "waiting" && newGame.state.players.length === 1 && newGame.max_players === 2);
  // Sakib-কে আমন্ত্রণ জানাই
  const invSel2 = w.document.getElementById("ludoInviteSelect");
  await sleep(500);
  invSel2.value = SAKIB_ID;
  w.document.getElementById("ludoInviteBtn").click();
  await sleep(600);
  const invNotif = FAKE_NOTIFICATIONS.find((n) => n.type === "ludo_invite" && n.user_id === SAKIB_ID);
  check("boot A: invite sends ludo_invite notification to Sakib",
    !!invNotif && invNotif.detail === "ludo:" + newGame.id && invNotif.actor_id === ME_ID,
    JSON.stringify(invNotif));
  // Sakib যোগ দেয় (rpc — অন্য ব্যবহারকারী হিসেবে)
  FAKE_USER = SAKIB_USER;
  const joinOut = await stubClient.rpc("ludo_join_game", { p_game_id: newGame.id });
  FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
  check("boot A: Sakib joins via rpc", joinOut.data && joinOut.data.ok === true && joinOut.data.players === 2,
    JSON.stringify(joinOut.data));
  navToHash(w, "#ludo");
  await sleep(500);
  navToHash(w, "#ludogame/" + newGame.id);
  await sleep(700);
  check("boot A: waiting room now shows 2 players, Start enabled",
    w.document.querySelectorAll("#ludoWaitingList .ludo-wait-row").length === 2 &&
    w.document.getElementById("ludoStartBtn").disabled === false);
  // হোস্ট শুরু করে
  w.document.getElementById("ludoStartBtn").click();
  await sleep(700);
  const started = findGame(newGame.id);
  check("boot A: game started (rpc) — playing, turn red, 8 tokens",
    started.status === "playing" && started.state.turn === "red" && started.state.phase === "roll" &&
    started.state.tokens.red.join(",") === "-1,-1,-1,-1" && started.state.tokens.yellow.join(",") === "-1,-1,-1,-1",
    JSON.stringify(started.state));
  check("boot A: board renders 77 cells + 8 tokens",
    w.document.querySelectorAll("#ludoBoard > div").length === 77 &&
    w.document.querySelectorAll("#ludoTokens .ludo-token").length === 8,
    "cells=" + w.document.querySelectorAll("#ludoBoard > div").length +
    " tokens=" + w.document.querySelectorAll("#ludoTokens .ludo-token").length);
  check("boot A: Roll enabled on my turn", w.document.getElementById("ludoRollBtn").disabled === false);
  // ছক্কায় ৬ — গুটি বের হয়, আবার চাল
  w.Math.random = () => 0.99;
  w.document.getElementById("ludoRollBtn").click();
  await sleep(700);
  let st = findGame(newGame.id).state;
  check("boot A: rolled 6 -> phase move, dice shown as 6",
    st.dice === 6 && st.phase === "move" &&
    w.document.getElementById("ludoDice").getAttribute("data-dice") === "6" &&
    w.document.querySelectorAll("#ludoDice .ludo-pip.on").length === 6,
    JSON.stringify(st));
  check("boot A: 4 movable tokens with a 6",
    w.document.querySelectorAll("#ludoTokens .ludo-token-movable").length === 4);
  const tok0 = w.document.querySelector('.ludo-token-movable[data-idx="0"]');
  tok0.click();
  await sleep(700);
  st = findGame(newGame.id).state;
  check("boot A: token 0 leaves base (p=0), extra turn (phase roll, still red)",
    st.tokens.red[0] === 0 && st.phase === "roll" && st.turn === "red" && st.sixes === 1,
    JSON.stringify(st));
  // আবার ফেলি — ১ পড়ে, একটাই বৈধ চাল নিজে থেকে চলে
  w.Math.random = () => 0.05;
  w.document.getElementById("ludoRollBtn").click();
  await sleep(1200);
  st = findGame(newGame.id).state;
  check("boot A: rolled 1 -> single legal move auto-plays, token at p=1, turn passes to yellow",
    st.tokens.red[0] === 1 && st.turn === "yellow" && st.phase === "roll" && st.sixes === 0,
    JSON.stringify(st));
  check("boot A: Roll disabled when not my turn", w.document.getElementById("ludoRollBtn").disabled === true);
  const saveCalls = RPC_CALLS.filter((c) => c.fn === "ludo_save_state");
  check("boot A: state saves went through ludo_save_state RPC (B11)",
    saveCalls.length >= 3 && saveCalls.every((c) => c.data && c.data.ok === true && c.params.p_expected_updated_at),
    JSON.stringify(saveCalls.map((c) => c.data)));
  // মাঝখানে গেম ছাড়ি — Sakib একা থাকে, সে-ই জয়ী
  w.document.getElementById("ludoPlayingLeaveBtn").click();
  await sleep(700);
  const left = findGame(newGame.id);
  check("boot A: leaving mid-game finishes it with Sakib as winner",
    left.status === "finished" && left.winner_id === SAKIB_ID && left.state.winner === "yellow",
    JSON.stringify({ status: left.status, winner: left.state.winner }));
  check("boot A: left the game, back in lobby", w.location.hash.indexOf("#ludo") !== -1, "hash=" + w.location.hash);

  // ---------- boot B: Sakib joins + invite notification click + 17 toggles ----------
  FAKE_USER = SAKIB_USER;
  FAKE_NOTIFICATIONS = [
    { id: "n-seed", user_id: SAKIB_ID, actor_id: ME_ID, type: "ludo_invite", post_id: null, event_id: null, detail: "ludo:g-open2", is_read: false, created_at: new Date().toISOString() },
  ];
  FAKE_PREFS = []; RPC_CALLS = []; UPDATE_CALLS = [];
  seedGames("join");
  w = await boot();
  check("boot B: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navToHash(w, "#ludo");
  await sleep(700);
  const joinBtn = [...w.document.querySelectorAll("#ludoOpenList .ludo-room-row button")]
    .find((b) => b.textContent.indexOf("Join") !== -1);
  check("boot B: Sakib sees Join on Rahim's room", !!joinBtn);
  if (joinBtn) { joinBtn.click(); await sleep(800); }
  const joined = findGame("g-open2");
  check("boot B: join rpc added Sakib, opened the room",
    joined.state.players.length === 2 && w.location.hash.indexOf("#ludogame/g-open2") !== -1,
    "hash=" + w.location.hash + " players=" + JSON.stringify(joined.state.players));
  navToHash(w, "#notifications");
  await sleep(700);
  const notifRows = [...w.document.querySelectorAll("#notifList .notif-row")];
  const invRow = notifRows.find((r) => r.textContent.indexOf("invited you to play Ludo") !== -1);
  check("boot B: invite notification renders with the right text", !!invRow && invRow.textContent.indexOf("Smoke Test") !== -1);
  if (invRow) { invRow.click(); await sleep(600); }
  check("boot B: invite click opens the game room",
    w.location.hash.indexOf("#ludogame/g-open2") !== -1, "hash=" + w.location.hash);
  navToHash(w, "#settings");
  await sleep(600);
  const prefsList = w.document.getElementById("notifPrefsList");
  const allToggles = prefsList ? [...prefsList.querySelectorAll('input[data-ntype]')] : [];
  check("boot B: 17 notif pref toggles", allToggles.length === 17, "got " + allToggles.length);
  const ludoCb = prefsList && prefsList.querySelector('input[data-ntype="ludo_invite"]');
  check("boot B: ludo_invite toggle present + ON by default", !!ludoCb && ludoCb.checked === true);

  // ---------- boot C: capture ----------
  FAKE_USER = { id: ME_ID, email: "smoke@test.local", user_metadata: { name: "Smoke Test", username: "smoke_test" } };
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = []; UPDATE_CALLS = [];
  seedGames("capture");
  w = await boot();
  check("boot C: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navToHash(w, "#ludogame/g-play");
  await sleep(700);
  check("boot C: my turn shown", w.document.getElementById("ludoStatusText").textContent.indexOf("Your turn") !== -1);
  w.Math.random = () => 0.05; // dice 1
  w.document.getElementById("ludoRollBtn").click();
  await sleep(1200);
  st = findGame("g-play").state;
  check("boot C: red lands on yellow -> yellow back to base, extra turn stays red",
    st.tokens.red[0] === 10 && st.tokens.yellow[0] === -1 && st.turn === "red" && st.phase === "roll",
    JSON.stringify(st));

  // ---------- boot D: safe square — no capture ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = []; UPDATE_CALLS = [];
  seedGames("safe");
  w = await boot();
  check("boot D: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navToHash(w, "#ludogame/g-safe");
  await sleep(700);
  w.Math.random = () => 0.05; // dice 1
  w.document.getElementById("ludoRollBtn").click();
  await sleep(1200);
  st = findGame("g-safe").state;
  check("boot D: landing on safe star does NOT capture, turn passes to yellow",
    st.tokens.red[0] === 8 && st.tokens.yellow[0] === 34 && st.turn === "yellow" && st.phase === "roll",
    JSON.stringify(st));

  // ---------- boot E: three 6s + win + rematch ----------
  FAKE_NOTIFICATIONS = []; FAKE_PREFS = []; RPC_CALLS = []; UPDATE_CALLS = [];
  seedGames("sixes");
  w = await boot();
  check("boot E: no window errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  navToHash(w, "#ludogame/g-sixes");
  await sleep(700);
  w.Math.random = () => 0.99; // dice 6, third in a row
  w.document.getElementById("ludoRollBtn").click();
  await sleep(700);
  st = findGame("g-sixes").state;
  check("boot E: third 6 in a row -> turn lost to yellow, sixes reset",
    st.turn === "yellow" && st.phase === "roll" && st.sixes === 0 && st.dice === 6,
    JSON.stringify(st));
  // জয়ের অবস্থা বসিয়ে আবার খুলি
  const gw = findGame("g-sixes");
  gw.state.tokens = { red: [56, 56, 56, 55], yellow: [20, -1, -1, -1] };
  gw.state.turn = "red"; gw.state.phase = "roll"; gw.state.dice = null; gw.state.sixes = 0; gw.state.moves = 9;
  gw.updated_at = new Date().toISOString();
  navToHash(w, "#ludo");
  await sleep(500);
  navToHash(w, "#ludogame/g-sixes");
  await sleep(700);
  w.Math.random = () => 0.05; // dice 1
  w.document.getElementById("ludoRollBtn").click();
  await sleep(1200);
  const won = findGame("g-sixes");
  check("boot E: last token home -> game finished, winner red (me)",
    won.status === "finished" && won.state.winner === "red" && won.winner_id === ME_ID && won.state.phase === "over",
    JSON.stringify({ status: won.status, winner: won.state.winner }));
  check("boot E: over card shows 'You win!' + Rematch",
    !w.document.getElementById("ludoOverCard").classList.contains("hidden") &&
    w.document.getElementById("ludoOverTitle").textContent.indexOf("You win!") !== -1 &&
    !w.document.getElementById("ludoRematchBtn").classList.contains("hidden"));
  w.document.getElementById("ludoRematchBtn").click();
  await sleep(800);
  const rematch = FAKE_GAMES.find((g) => g.id.indexOf("g-new-") === 0 && g.id !== newGame.id);
  const rematchInv = FAKE_NOTIFICATIONS.find((n) => n.type === "ludo_invite" && n.user_id === SAKIB_ID);
  check("boot E: rematch creates a new waiting room + invites Sakib",
    !!rematch && rematch.status === "waiting" &&
    !!rematchInv && rematchInv.detail === "ludo:" + rematch.id,
    "rematch=" + (rematch && rematch.id) + " notif=" + JSON.stringify(rematchInv));
  check("boot E: navigated to the rematch room",
    w.location.hash.indexOf("#ludogame/" + (rematch && rematch.id)) !== -1, "hash=" + w.location.hash);

  if (errors.length) {
    console.log("\nFAIL: " + errors.length + " error(s)");
    process.exit(1);
  }
  console.log("\nPASS: ludo probe — all checks passed");
  process.exit(0);
}

main().catch((e) => { console.error("probe crashed: " + (e && e.stack ? e.stack : e)); process.exit(1); });
