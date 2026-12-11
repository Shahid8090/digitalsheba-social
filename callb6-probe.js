#!/usr/bin/env node
/* B6 probe: calls + group calls + audio rooms bug-hunt fixes (static). */
"use strict";
const fs = require("fs"); const path = require("path");
const DIR = process.argv[2] || __dirname;
const app = fs.readFileSync(path.join(DIR, "app.js"), "utf8");
const html = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
const mig = fs.existsSync(path.join(DIR, "migration-v53.sql"))
  ? fs.readFileSync(path.join(DIR, "migration-v53.sql"), "utf8") : "";
let fails = 0;
const check = (n, c) => { console.log((c ? "ok   " : "FAIL ") + n); if (!c) fails++; };
check("verification meta", html.indexOf("google-site-verification") !== -1);
check("canonical profile for invites", app.indexOf("canonicalProfile(from.id)") !== -1);
check("duplicate invite ignored", app.indexOf("call.id === payload.callId") !== -1);
check("self-call rejected", app.indexOf("You can't call yourself") !== -1);
check("terminal channel linger", app.indexOf("removeChannelSoon(c.peerChannel") !== -1);
check("offer state gate", app.indexOf('c.state !== "connecting" && c.state !== "active"') !== -1);
check("group no-answer timer", app.indexOf("noAnswerTimer") !== -1);
check("group cancel invitees", app.indexOf("gcall-cancel") !== -1);
check("group offer cap", app.indexOf("সরাসরি offer-এও cap") !== -1);
check("room_end rpc awaited (.then)", app.indexOf('sb.rpc("room_end"') !== -1 && app.indexOf("er.then") !== -1);
check("room roster reconcile", app.indexOf("missed promote/demote") !== -1);
check("room heartbeat", app.indexOf("room_heartbeat") !== -1);
check("room host-only ended", app.indexOf("payload.from.id !== c.hostId") !== -1);
check("migration v53 heartbeat+cleanup", mig.indexOf("room_cleanup_stale") !== -1 && mig.indexOf("last_seen_at") !== -1);
check("migration v53 call_info combo guard", mig.indexOf("call record cannot carry other content") !== -1);
check("migration v53 notif policy", mig.indexOf("notif_type_enabled(user_id, type)") !== -1);
console.log(fails ? "FAIL " + fails : "PASS");
process.exit(fails ? 1 : 0);
