/* B4 regression probe (static): stories/highlights/polls/reels/watch fixes. */
const fs = require("fs");
const path = require("path");
const dir = __dirname;
const app = fs.readFileSync(path.join(dir, "app.js"), "utf8");
const mig = fs.readFileSync(path.join(dir, "migration-v51.sql"), "utf8");
const css = fs.readFileSync(path.join(dir, "styles.css"), "utf8");
let fails = 0;
function check(name, cond) {
  console.log((cond ? "ok   " : "FAIL ") + name);
  if (!cond) fails++;
}
const hlCreateBody = app.slice(app.indexOf("async function openHlCreate"), app.indexOf("function closeHlCreate"));
check("openHlCreate B3 copy-paste gone", hlCreateBody.indexOf("reactorsSeq") === -1 && hlCreateBody.indexOf("x.profiles") === -1);
check("highlight create has own seq", app.indexOf("hlCreateSeq") !== -1);
check("story poll results via RPC", app.indexOf('sb.rpc("story_poll_results"') !== -1);
check("no direct story_poll_votes select for results", app.indexOf('from("story_poll_votes").select') === -1);
check("reels/watch fetch-until-filled", app.indexOf("fetchVideoPosts") !== -1 && app.indexOf(".range(batch * 50") !== -1);
check("reel upload snapshots audience", app.indexOf("var audience = $(\"reelAudience\").value") !== -1);
check("reel observer release", app.indexOf("function releaseReels") !== -1);
check("story timer generation token", app.indexOf("storyRenderSeq") !== -1 && app.indexOf("hlRenderSeq") !== -1);
check("hold-to-pause + arrows", app.indexOf("storyHoldSuppress") !== -1 && app.indexOf('"ArrowRight"') !== -1);
check("caption clamp css", css.indexOf(".reel-caption.expanded") !== -1);
check("migration can_view_story", mig.indexOf("create or replace function public.can_view_story") !== -1);
check("migration stories guard", mig.indexOf("stories_guard_trg") !== -1);
check("migration highlight own-story insert", mig.indexOf("highlight_items_insert_own_story") !== -1);
check("migration poll votes own-or-owner select", mig.indexOf("story_poll_votes_select_own_or_owner") !== -1);
check("migration poll results RPC", mig.indexOf("create or replace function public.story_poll_results") !== -1);
check("migration can_view_post visibility", mig.indexOf("visibility সব সারফেসে") !== -1);
check("migration post_views visible", mig.indexOf("post_views_insert_visible") !== -1);
console.log("=== STORY B4 PROBE ===");
console.log("checks failed: " + fails);
console.log("RESULT: " + (fails ? "FAIL" : "PASS"));
process.exit(fails ? 1 : 0);
