#!/usr/bin/env node
/* DigitalSheba — batch-4 B10 (profile) static probe.
 * Asserts migration-v57 closes the profile holes and app.js carries the
 * client fixes. Functional flows live in album/highlight/qr/friendship/
 * profileviews/verify/datadownload/private probes.
 * Usage: node profileb10-probe.js [dir]  Exit 0 = PASS, 1 = FAIL. */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = process.argv[2] || __dirname;
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8");
const html = read("index.html"), app = read("app.js"), sw = read("sw.js");
const mig = read("migration-v57.sql");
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

// migration: every B10 hole closed server-side
[
  "profiles_guard",
  "protected profile fields cannot change",
  "only super_admin can modify a super_admin",
  "banned account cannot update profile",
  "get_visible_profile_details",
  "revoke select on public.profiles from anon, authenticated",
  "get_profile_counts",
  "can_view_album_row",
  "albums_guard",
  "album_items_guard",
  "photo does not belong to you",
  "revoke select on public.highlights from anon, authenticated",
  "profile_views_guard",
  "post_views_guard",
  "only viewed_at can change",
  "verification_requests_guard",
  "verification cooldown",
  "decide_verification",
  "cannot decide your own request",
  "reported_user_id",
  "reports_guard",
  "already reported",
  "anon_questions_insert_anyone",
].forEach((s) => check("migration-v57 has: " + s, mig.indexOf(s) !== -1));

// app.js client fixes
[
  "mergeProfileDetails",
  "get_visible_profile_details",
  "get_profile_counts",
  "clearProfileSurfaces",
  "profilePostsMore",
  "loadMoreProfilePosts",
  "profilePhotoUrls",
  "openReportProfile",
  "decide_verification",
  "dataDownloadBusy",
  "deleteAccountBusy",
  "profile_unavailable_h",
].forEach((s) => check("app.js has: " + s, app.indexOf(s) !== -1));

check("app.js: PROFILE_COLS has no private detail columns",
  !/PROFILE_COLS = "[^"]*\b(bio|status_note|hide_read_receipts|gender)\b/.test(app));
check("app.js: highlights select has no cover_url",
  app.indexOf('.select("id, user_id, title, cover_url, created_at")') === -1);
check("app.js: QR url text not painted (username hidden)",
  app.indexOf('$("qrUrlText").textContent = url') === -1);
check("app.js: delete RPC before storage wipe",
  app.indexOf('sb.rpc("delete_my_account")') !== -1 &&
  app.indexOf('sb.rpc("delete_my_account")') < app.indexOf("await deleteMyStorageFiles(meId)"));
check("index: report + unavailable + load-more present",
  html.indexOf("reportProfileBtn") !== -1 &&
  html.indexOf("profUnavailable") !== -1 &&
  html.indexOf("profilePostsMore") !== -1);

console.log(fails ? "RESULT: FAIL (" + fails + ")" : "RESULT: PASS");
process.exit(fails ? 1 : 0);
