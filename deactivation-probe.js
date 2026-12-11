// P1 deactivation + sessions/login-history probe — static regression checks
// for v8.60 / migration v60. (RLS itself verified live via pg_policies /
// information_schema after applying migration-v60.sql.)
const fs = require("fs");
const app = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const mig = fs.readFileSync("migration-v60.sql", "utf8");
let fails = 0;
function check(name, cond) {
  console.log((cond ? "ok   " : "FAIL ") + name);
  if (!cond) fails++;
}
// DB
check("deactivated_at column + grant", mig.includes("add column if not exists deactivated_at") &&
  mig.includes("grant select (deactivated_at) on public.profiles to anon, authenticated"));
check("only owner changes deactivation", mig.includes("only the account owner can change deactivation"));
check("server sets deactivation time + clears last_seen",
  mig.includes("new.deactivated_at := now()") && mig.includes("new.last_seen := null"));
check("insert forces not-deactivated", mig.includes("new.deactivated_at := null"));
check("can_view_post excludes deactivated author",
  mig.includes("bp.is_banned or bp.deactivated_at is not null"));
check("can_view_story excludes deactivated owner",
  mig.includes("dp.id = s.user_id and dp.deactivated_at is not null"));
check("login_events table + own-only policies",
  mig.includes("create table if not exists public.login_events") &&
  mig.includes('"login_events_select_own"') && mig.includes('"login_events_insert_own"') &&
  mig.includes('"login_events_delete_own"') && !mig.includes('"login_events_update'));
check("login guard forces id/time + rate limit",
  mig.includes("new.created_at := now()") && mig.includes("too many login records"));
// Client
check("PROFILE_COLS carries deactivated_at", app.includes("ask_enabled, deactivated_at"));
check("fresh login reactivates", app.includes("_ls > _da") &&
  app.includes('update({ deactivated_at: null })'));
check("old session gets deactivated gate", app.includes('showGate("deactivated")') &&
  html.includes('id="gateReactivateBtn"'));
check("deactivate flow global sign-out", app.includes("deactivateBtn") &&
  app.includes('signOut({ scope: "global" })'));
check("login event recorded once per sign-in", app.includes("function recordLoginEvent") &&
  app.includes("ds_login_evt_") && app.includes('from("login_events").insert'));
check("security page sessions + history + others logout",
  html.includes('id="sessionInfo"') && html.includes('id="loginHistoryList"') &&
  html.includes('id="othersLogoutBtn"') && html.includes('id="deactivateBtn"') &&
  app.includes('signOut({ scope: "others" })') && app.includes("function loadSecurityPage"));
check("deactivated hidden like banned (post/profile/ask)",
  app.includes("(p.author.is_banned || p.author.deactivated_at)") &&
  app.includes("!!(p.is_banned || p.deactivated_at)") &&
  app.includes("(askTarget.is_banned || askTarget.deactivated_at)"));
check("i18n en+bn", (app.match(/deactivate_account:/g) || []).length >= 2 &&
  (app.match(/login_history:/g) || []).length >= 2);
check("login history in data download", app.includes('login_history: await section(byUser("login_events"))'));
const _v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
check("version bumped", !!_v && html.includes("styles.css?v=" + _v));
check("google verification intact", html.includes("google-site-verification"));
check("no marketplace", !/marketplace/i.test(html + app));
console.log(fails ? "\nFAIL (" + fails + ")" : "\nPASS — deactivation-probe");
process.exit(fails ? 1 : 0);
