#!/usr/bin/env node
/* DigitalSheba — batch-4 B8 (groups + pages + events) static probe.
 * Asserts migration-v55 closes the privilege/privacy holes and app.js
 * carries the client fixes. Functional flows live in groups/groups2/
 * pages/insights/events/eventreminder probes.
 * Usage: node groupb8-probe.js [dir]  Exit 0 = PASS, 1 = FAIL. */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = process.argv[2] || __dirname;
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
const html = read("index.html"), app = read("app.js"), sw = read("sw.js");
const mig = read("migration-v55.sql");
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

// migration: privilege holes closed
[
  "only the group creator can be admin",
  "group identity cannot change",
  "page identity cannot change",
  "event identity cannot change",
  "group_members_select_visible",
  "page_admins_insert_creator",
  "page_admins_delete_creator_or_self",
  "approve_group_join_request",
  "group_member_counts",
  "page_follower_counts",
  "posts_group_page_guard",
  "post cannot move between groups/pages",
  "public group can be joined directly",
  "event cannot start in the past",
  "event is over",
  "events_update_admin",
  "is_group_member(group_id, auth.uid())",
  "update public.group_members gm set role = 'member'",
].forEach((s) => check("migration-v55 has: " + s, mig.indexOf(s) !== -1));
check("migration: anon revoked on helpers",
  (mig.match(/revoke all on function/g) || []).length >= 6);
check("migration: no anon-open select using(true) for B8 tables",
  !/create policy "(groups|pages|events|group_members|page_admins|page_followers|event_rsvps)[^"]*"[^;]*using \(true\)/.test(mig));

// app.js client fixes
[
  "refreshMyGroups",
  "group_member_counts",
  "page_follower_counts",
  "approve_group_join_request",
  "event_in_past",
  "পুরনো লোড currentGroup দখল করবে না",
  "পুরনো লোড currentPage দখল করবে না",
  "পুরনো লোড currentEvent দখল করবে না",
  "অনাথ গ্রুপ ফেলে রাখি না",
  "সদস্য গ্রুপের পোস্টও ফিডে",
  "count: \"exact\", head: true",
].forEach((s) => check("app.js has: " + s, app.indexOf(s) !== -1));
check("app.js: no Business page-category placeholder",
  html.indexOf("e.g. Business") === -1);

console.log(fails ? ("FAIL: " + fails + " error(s)") : "RESULT: PASS");
process.exit(fails ? 1 : 0);
