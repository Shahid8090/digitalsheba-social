// B12 Admin Panel probe — static regression checks for v8.59 / migration v59.
// (Behavioural flows live in admin/admin2/adminaudit/verify probes; RLS itself
// is verified live via pg_policies after applying migration-v59.sql.)
const fs = require("fs");
const app = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const mig = fs.readFileSync("migration-v59.sql", "utf8");
let fails = 0;
function check(name, cond) {
  console.log((cond ? "ok   " : "FAIL ") + name);
  if (!cond) fails++;
}
// DB: banned admin loses powers
check("is_admin excludes banned", /is_admin[\s\S]{0,300}not coalesce\(p\.is_banned/.test(mig));
check("is_super_admin excludes banned", /is_super_admin[\s\S]{0,300}not coalesce\(p\.is_banned/.test(mig));
// DB: plain admin cannot delete profiles / change settings / forge audit
check("profiles_delete super-only", mig.includes('create policy "profiles_delete_admin"') &&
  mig.includes("is_super_admin(auth.uid())") && mig.includes("role <> 'super_admin'"));
check("site_settings write super-only + guard", mig.includes("site_settings_guard") &&
  mig.includes("unknown setting key"));
check("audit guard forces actor/time", mig.includes("admin_audit_guard") &&
  mig.includes("new.actor_id := auth.uid()") && mig.includes("new.created_at := now()"));
check("verification_reject in audit CHECK", mig.includes("'verification_reject'"));
check("verification direct UPDATE dropped", mig.includes(
  'drop policy if exists "verification_requests_update_admin"'));
check("reports update guard + FK set null", mig.includes("reports_update_guard") &&
  mig.includes("on delete set null"));
check("erase/group/page RPCs", mig.includes("admin_erase_user") &&
  mig.includes("admin_delete_group") && mig.includes("admin_delete_page"));
check("dashboard counts RPC", mig.includes("admin_dashboard_counts"));
check("admin storage delete policy", mig.includes('"media_delete_admin"'));
check("anon questions admin moderation policies", mig.includes("anon_questions_select_admin") &&
  mig.includes("anon_questions_delete_admin"));
check("signups-closed enforced on profile insert", mig.includes("signups are closed"));
check("role change super-only in guard", mig.includes("only super_admin can change roles"));
// Client
check("client isAdmin excludes banned", app.includes("!state.me.is_banned"));
check("resetAdminState wired", app.includes("function resetAdminState()") &&
  app.includes("resetAdminState(); } catch"));
check("erase via RPC", app.includes('sb.rpc("admin_erase_user"'));
check("group/page delete via RPC", app.includes('sb.rpc("admin_delete_group"') &&
  app.includes('sb.rpc("admin_delete_page"'));
check("dashboard via counts RPC", app.includes('sb.rpc("admin_dashboard_counts"'));
check("row-checked deletes", app.includes('.delete().eq("id", post.id).select("id")') &&
  app.includes('.delete().eq("id", st.id).select("id")'));
check("report resolve-before-delete + open guard", app.includes('.eq("status", "open").select("id")'));
check("group messages separated in oversight", app.includes('.is("conversation_id", null)') &&
  app.includes("openAdminGroupThread"));
check("questions tab markup", html.includes('data-atab="questions"') &&
  html.includes('id="adminViewQuestions"'));
check("load-more buttons", html.includes('id="adminUsersMore"') &&
  html.includes('id="adminAuditMore"'));
check("version bumped", /app\.js\?v=(\d+)/.test(html) && html.includes("styles.css?v=" + html.match(/app\.js\?v=(\d+)/)[1]));
check("google verification intact", html.includes("google-site-verification"));
console.log(fails ? "\nFAIL (" + fails + ")" : "\nPASS — adminb12-probe");
process.exit(fails ? 1 : 0);
