// DigitalSheba — Edge Function "send-push" (batch-2 item 9, v8.1; item 14, v8.5; item 15, v8.6).
// Called by the `notifications_push_trigger` DB trigger (migration v18) via
// pg_net whenever a row is inserted into public.notifications.
// For every push_subscriptions row of the notification's recipient it sends
// one Web Push message (VAPID) and deletes subscriptions the push service
// reports as dead (410 Gone / 404 Not Found), so stale devices stop piling up.
// v8.5: before sending, the recipient's notification_preferences row for this
// type is checked (migration v24) — a type the user switched off is never
// pushed, even if the row reached the function through a non-app insert path
// (the app's notify() already blocks creating such rows at all).
// v8.14 (batch-3 item 7): birthday + memory push text; birthday pushes
// deep-link to the friend's profile (actor_id is passed to pushUrl).
// v8.22 (batch-3 item 15): event_reminder push text (detail = event title)
// deep-links to the event page (event_id is passed to pushUrl).
// v8.23 (batch-3 item 16): ludo_invite push text (detail = "ludo:<game-id>")
// deep-links to the game room (/#ludogame/<id>).
//
// Deploy: Supabase Dashboard -> Edge Functions -> send-push (paste this file
// as index.ts) OR `supabase functions deploy send-push`.
// Secrets (Dashboard -> Edge Functions -> send-push -> Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (e.g. mailto:...),
//   PUSH_WEBHOOK_SECRET — must match app.push_webhook_secret in the DB.
// SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
// Auth: the caller must send header `x-push-secret: <PUSH_WEBHOOK_SECRET>`;
// anything else gets 401. The function never trusts the caller for the
// recipient list — it reads subscriptions with the service-role key.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

// Same wording as NOTIF_TEXT / notifText() in app.js (en) — the push body
// must read like the in-app notification.
const NOTIF_TEXT: Record<string, string> = {
  like: "liked your post",
  comment: "commented on your post",
  follow: "started following you",
  follow_request: "sent you a follow request",
  friend_request: "sent you a friend request",
  friend_accept: "accepted your friend request",
  share: "shared your post",
  tag: "tagged you in a post",
  mention: "mentioned you in a post",
  story_reaction: "reacted to your story",
  verification: "reviewed your verification request",
  birthday: "has a birthday today",
  ludo_invite: "invited you to play Ludo",
};

function notifText(n: { type: string; detail?: string | null }): string {
  if (n.type === "call") return n.detail || "called you";
  if (n.type === "announcement") return "announced: " + (n.detail || "");
  if (n.type === "mention") {
    return n.detail === "comment"
      ? "mentioned you in a comment"
      : "mentioned you in a post";
  }
  if (n.type === "like") {
    const d = n.detail || "";
    if (d.startsWith("comment:")) {
      const ct = d.slice("comment:".length);
      if (ct === "like" || !ct) return "liked your comment";
      if (ct === "love") return "loved your comment";
      return `gave a ${ct} reaction to your comment`;
    }
    if (!d || d === "like") return "liked your post";
    if (d === "love") return "loved your post";
    return `gave a ${d} reaction to your post`;
  }
  if (n.type === "story_reaction") {
    const sd = n.detail || "";
    if (!sd || sd === "like") return "liked your story";
    if (sd === "love") return "loved your story";
    return `gave a ${sd} reaction to your story`;
  }
  if (n.type === "group_request") {
    // detail: "request:<group-id>" (to admins) or "approved:<group-id>" (to requester)
    const gd = (n.detail || "").split(":");
    if (gd[0] === "approved") return "approved your request to join the group";
    return "requested to join your group";
  }
  if (n.type === "verification") {
    // detail: "approved" / "rejected" (the admin's decision)
    if (n.detail === "approved") return "approved your verification request";
    if (n.detail === "rejected") return "rejected your verification request";
    return "reviewed your verification request";
  }
  if (n.type === "memory") {
    if (n.detail === "6m") return "posted this 6 months ago — see your memory";
    return "posted this 1 year ago — see your memory";
  }
  if (n.type === "event_reminder") {
    return "has an event tomorrow: " + (n.detail || "");
  }
  return NOTIF_TEXT[n.type] || "sent you a notification";
}

function pushUrl(n: { post_id?: string | null; event_id?: string | null; type?: string; detail?: string | null; actor_id?: string | null }): string {
  // Deep-link: a post notification opens that post, an event reminder
  // opens the event, a group-request notification opens the group, a
  // birthday opens the friend's profile, everything else opens
  // notifications. The SW notificationclick handler navigates here.
  if (n.post_id) return `/#post/${n.post_id}`;
  if (n.type === "event_reminder" && n.event_id) return `/#event/${n.event_id}`;
  if (n.type === "ludo_invite") {
    // detail: "ludo:<game-id>" — ক্লিকে গেমের রুম খোলে
    const gid = (n.detail || "").split(":")[1];
    if (gid) return `/#ludogame/${gid}`;
    return "/#ludo";
  }
  if (n.type === "group_request") {
    const gid = (n.detail || "").split(":")[1];
    if (gid) return `/#group/${gid}`;
    return "/#groups";
  }
  if (n.type === "birthday" && n.actor_id) return `/#profile/${n.actor_id}`;
  return "/#notifications";
}

Deno.serve(async (req: Request) => {
  // Health check for the dashboard / curl.
  if (req.method === "GET") {
    return new Response(JSON.stringify({ ok: true, fn: "send-push" }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const secret = Deno.env.get("PUSH_WEBHOOK_SECRET");
  const provided = req.headers.get("x-push-secret");
  if (!secret || provided !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  const n = (body as { notification?: Record<string, unknown> })?.notification;
  if (!n || typeof n.user_id !== "string" || typeof n.type !== "string") {
    return new Response("Missing notification", { status: 400 });
  }

  const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY");
  const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY");
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@digitalsheba.pro.bd";
  if (!vapidPublic || !vapidPrivate) {
    return new Response("VAPID keys not configured", { status: 500 });
  }
  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // v8.5 (migration v24): a notification type the recipient switched off in
  // Settings is never pushed. No row = on (default). A read error fails
  // open — a preferences lookup failure must not silently drop pushes.
  const { data: pref, error: prefErr } = await supabase
    .from("notification_preferences")
    .select("enabled")
    .eq("user_id", n.user_id as string)
    .eq("type", n.type as string)
    .maybeSingle();
  if (!prefErr && pref && pref.enabled === false) {
    return new Response(JSON.stringify({ sent: 0, failed: 0, removed: 0, note: "disabled by preference" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  // Actor name for the title ("Sakib Hasan liked your post").
  let actorName = "DigitalSheba";
  if (typeof n.actor_id === "string") {
    const { data } = await supabase
      .from("profiles")
      .select("name")
      .eq("id", n.actor_id)
      .maybeSingle();
    if (data?.name) actorName = data.name as string;
  }

  const { data: subs, error: subsErr } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", n.user_id as string);
  if (subsErr) {
    return new Response("Failed to load subscriptions", { status: 500 });
  }
  if (!subs || subs.length === 0) {
    return new Response(JSON.stringify({ sent: 0, failed: 0, removed: 0, note: "no subscriptions" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const payload = JSON.stringify({
    title: actorName,
    body: notifText({ type: n.type as string, detail: (n.detail as string | null) ?? null }),
    url: pushUrl({ post_id: (n.post_id as string | null) ?? null, event_id: (n.event_id as string | null) ?? null, type: n.type as string, detail: (n.detail as string | null) ?? null, actor_id: (n.actor_id as string | null) ?? null }),
    tag: `ds-notif-${n.id}`,
    icon: "/icon-192.png",
  });

  let sent = 0;
  let failed = 0;
  const deadIds: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint as string, keys: { p256dh: s.p256dh as string, auth: s.auth as string } },
          payload,
          { TTL: 24 * 3600 },
        );
        sent++;
      } catch (e) {
        failed++;
        const status = (e as { statusCode?: number })?.statusCode;
        if (status === 410 || status === 404) deadIds.push(s.id as string);
      }
    }),
  );
  if (deadIds.length) {
    await supabase.from("push_subscriptions").delete().in("id", deadIds);
  }

  return new Response(JSON.stringify({ sent, failed, removed: deadIds.length }), {
    headers: { "Content-Type": "application/json" },
  });
});
