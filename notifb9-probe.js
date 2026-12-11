#!/usr/bin/env node
/* DigitalSheba — batch-4 B9 (notifications + explore + search + calendar)
 * static probe. Asserts migration-v56 closes the forgery/spam/push/DOB
 * holes and app.js carries the client fixes. Functional flows live in
 * notifprefs/push/explore/calendar/birthday-memory/eventreminder probes.
 * Usage: node notifb9-probe.js [dir]  Exit 0 = PASS, 1 = FAIL. */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = process.argv[2] || __dirname;
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
const html = read("index.html"), app = read("app.js"), sw = read("sw.js");
const mig = read("migration-v56.sql");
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

// migration: forgery/spam/push/DOB holes closed
[
  "notifications_guard",
  "notification does not match a real event",
  "notification rate limit",
  "pg_advisory_xact_lock",
  "notifications_update_guard",
  "only is_read can change",
  "notifications_select_own",
  "register_push_subscription",
  "invalid push endpoint",
  "get_visible_dobs",
  "revoke select on public.profiles from anon, authenticated",
  "profiles_dob_sane",
  "can_view_post",
  "banned actor",
].forEach((s) => check("migration-v56 has: " + s, mig.indexOf(s) !== -1));
check("migration: direct push insert/update policies dropped",
  mig.indexOf('drop policy if exists "push_subscriptions_insert_own"') !== -1 &&
  mig.indexOf('drop policy if exists "push_subscriptions_update_own"') !== -1);
check("migration: every notif type validated",
  ["like", "comment", "share", "tag", "mention", "friend_request",
   "friend_accept", "follow", "follow_request", "story_reaction", "call",
   "group_request", "ludo_invite", "verification", "birthday", "memory",
   "event_reminder"].every((t) => mig.indexOf("new.type = '" + t + "'") !== -1));

// app.js client fixes
[
  "PROFILE_COLS",
  "mergeVisibleDobs",
  "get_visible_dobs",
  "resetNotifState",
  "subscribeNotifRealtime",
  "loadMoreNotifications",
  "register_push_subscription",
  "notifLoadMoreBtn",
  "exploreSeq",
  "hashtagSeq",
  "Asia/Dhaka",
  "page:\" + currentPage.id",
  '"reply"',
].forEach((s) => check("app.js has: " + s, app.indexOf(s) !== -1));
check("app.js: no profiles select(\"*\") left (dob column revoked)",
  app.indexOf('from("profiles").select("*")') === -1);
check("app.js: ilikePat escapes *", app.indexOf("[\\\\%_*]") !== -1);
check("app.js: banned author hidden in canViewPost",
  app.indexOf("(p.author.is_banned || p.author.deactivated_at) && !isAdmin()") !== -1);
check("index: notif load-more + cal legend",
  html.indexOf("notifLoadMoreBtn") !== -1 && html.indexOf("cal-legend") !== -1);
check("sw: same-origin push url + subscriptionchange",
  sw.indexOf("pushsubscriptionchange") !== -1 &&
  sw.indexOf("u.origin === self.location.origin") !== -1);

console.log(fails ? "RESULT: FAIL (" + fails + ")" : "RESULT: PASS");
process.exit(fails ? 1 : 0);
