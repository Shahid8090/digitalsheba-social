-- DigitalSheba migration v24 — notification preferences (batch-2 item 14, v8.5).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- One row per (user, notification type) the user has explicitly switched.
-- ABSENCE of a row means ON (all types default to on) — so existing users
-- keep getting every notification until they turn a type off in Settings.
-- The app checks the recipient's preference before inserting a notification
-- (notify() calls public.notif_type_enabled via rpc); the send-push Edge
-- Function checks the same table with the service-role key before sending
-- a push, so a disabled type is silenced on both paths.
-- ============================================================================

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in (
    'like', 'comment', 'follow', 'friend_request', 'friend_accept',
    'share', 'call', 'tag', 'mention', 'story_reaction'
  )),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_preferences_unique_user_type unique (user_id, type)
);

alter table public.notification_preferences enable row level security;

-- নিজের পছন্দ শুধু নিজেই পড়ে (অন্যের পছন্দ পড়তে হলে নিচের
-- SECURITY DEFINER ফাংশনটি ব্যবহার করতে হয় — সরাসরি SELECT নয়)
drop policy if exists "notification_preferences_select_own" on public.notification_preferences;
create policy "notification_preferences_select_own" on public.notification_preferences
  for select using (auth.uid() = user_id);

drop policy if exists "notification_preferences_insert_own" on public.notification_preferences;
create policy "notification_preferences_insert_own" on public.notification_preferences
  for insert with check (auth.uid() = user_id);

drop policy if exists "notification_preferences_update_own" on public.notification_preferences;
create policy "notification_preferences_update_own" on public.notification_preferences
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "notification_preferences_delete_own" on public.notification_preferences;
create policy "notification_preferences_delete_own" on public.notification_preferences
  for delete using (auth.uid() = user_id);

-- কোনো প্রাপকের জন্য একটি ধরন চালু আছে কি না — সারি না থাকলে true
-- (ডিফল্ট চালু)। SECURITY DEFINER, তাই পোস্ট/কমেন্টকারী (actor) প্রাপকের
-- পছন্দ পড়তে পারে, RLS-এর নিজের-সারি-শুধু নিয়ম ভেঙে নয় — ফাংশনটি
-- শুধু একটি boolean ফেরত দেয়, কারো পছন্দের তালিকা ফাঁস করে না।
create or replace function public.notif_type_enabled(p_recipient uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select enabled from public.notification_preferences
     where user_id = p_recipient and type = p_type),
    true
  );
$$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies
--   where tablename = 'notification_preferences' group by tablename;
--   -- আশা: notification_preferences 4
-- select conname, contype from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass;
--   -- আশা: notification_preferences_pkey +
--   --       notification_preferences_user_id_fkey +
--   --       notification_preferences_type_check +
--   --       notification_preferences_unique_user_type
-- select public.notif_type_enabled('00000000-0000-0000-0000-000000000000', 'like');
--   -- আশা: true (সারি নেই = ডিফল্ট চালু)
-- select proname from pg_proc where proname = 'notif_type_enabled';
--   -- আশা: notif_type_enabled (1 row)
-- ============================================================================
