#!/usr/bin/env node
/* DigitalSheba — batch-4 B11 (Ludo + anonymous questions) static probe.
 * Asserts migration-v58 closes the server holes and app.js carries the
 * client fixes. Functional flows live in ludo-probe.js + ask-probe.js.
 * Usage: node ludob11-probe.js [dir]  Exit 0 = PASS, 1 = FAIL. */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = process.argv[2] || __dirname;
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
const html = read("index.html"), app = read("app.js"), sw = read("sw.js");
const mig = read("migration-v58.sql");
let fails = 0;
const check = (name, cond) => {
  console.log((cond ? "ok   " : "FAIL ") + name);
  if (!cond) fails++;
};
const V = (html.match(/app\.js\?v=(\d+)/) || [])[1];
check("?v= in index.html + sw matches", !!V &&
  html.indexOf("styles.css?v=" + V) !== -1 &&
  sw.indexOf('CACHE_VERSION = "v' + V + '"') !== -1);
check("google-site-verification intact", html.indexOf("google-site-verification") !== -1);

// migration: every B11 hole closed server-side
[
  "revoke all on public.ludo_games from anon",
  "drop policy if exists ludo_games_update_player",
  "ludo_save_state",
  "roster",
  "ludo_games_insert_guard",
  "too many waiting rooms",
  "ludo_kick_player",
  "notifications_ludo_guard",
  "ludo invite rate limit",
  "anon_question_text",
  "posts_anon_guard",
  "app.anon_answer",
  "anon_questions_insert_guard",
  "too many questions right now",
  "for update",
].forEach((s) => check("migration-v58 has: " + s, mig.indexOf(s) !== -1));
check("migration-v58: no direct ludo update policy recreated",
  mig.indexOf("create policy ludo_games_update") === -1);
check("migration-v58: save validates players unchanged",
  mig.indexOf("(p_state -> 'players') is distinct from v_players") !== -1);
check("migration-v58: answer allows re-answer after post delete",
  mig.indexOf("v_q.answer is not null and v_q.post_id is not null") !== -1);

// app.js client fixes
[
  "ludo_save_state",
  "ludo_kick_player",
  "resetLudoState",
  "resetAskState",
  "anon_question_text",
  "askInboxMore",
  "codePointLen",
  "askSelfNote",
].forEach((s) => check("app.js has: " + s, app.indexOf(s) !== -1));
check("app.js: no direct ludo_games update",
  !/from\("ludo_games"\)\.update/.test(app));
check("app.js: POST_SELECT no owner-only anon join",
  app.indexOf("posts_anon_question_id_fkey") === -1);
check("index: ask load-more + self note present",
  html.indexOf("askInboxMore") !== -1 && html.indexOf("askSelfNote") !== -1);

console.log(fails ? "RESULT: FAIL (" + fails + ")" : "RESULT: PASS");
process.exit(fails ? 1 : 0);
