-- ============================================================================
-- DigitalSheba Social — migration v39
-- ইভেন্ট রিমাইন্ডার নোটিফিকেশন (batch-3 item 15, v8.22):
-- আগামীকাল শুরু হওয়া ইভেন্টে Going/Interested RSVP দেওয়া থাকলে অ্যাপ
-- লোডে একবার 'event_reminder' নোটিফিকেশন আসে (প্রতি ইভেন্টে একবার)।
-- ক্লিকে ইভেন্ট পেজ খোলে (notifications.event_id)।
-- কেন SECURITY DEFINER ফাংশন: notifications-এর insert RLS
-- (notifications_insert_actor) শুধু actor = নিজে আর user_id <> নিজে
-- ঢোকাতে দেয় — রিমাইন্ডারে প্রাপক নিজেই (user_id = নিজে), তাই সরাসরি
-- INSERT আটকায় (item 7-এর birthday/memory-র মতোই)। তাই
-- create_event_reminder() ফাংশনটাই সারি বসায়, আর সার্ভার-পাশে যাচাই
-- করে: RSVP সত্যিই going/interested কি না, ইভেন্ট সত্যিই আগামীকাল
-- (Asia/Dhaka তারিখে) শুরু কি না, পছন্দ চালু কি না, আর আজ ইতিমধ্যে
-- একই ইভেন্টের রিমাইন্ডার আছে কি না। ফাংশন শুধু auth.uid()-এর নিজের
-- জন্য সারি বসাতে পারে। detail-এ ইভেন্টের শিরোনাম থাকে, যাতে
-- নোটিফিকেশনে "আগামীকাল: <শিরোনাম>" দেখানো যায়।
-- "আগামীকাল" মানে Asia/Dhaka তারিখের পরের দিন (DB-র UTC current_date নয়)।
-- শুধু যোগ-ধর্মী: একটা কলাম + একটা type মান দুটো চেকে + একটা ফাংশন;
-- কোনো পুরনো ডেটা/পলিসি বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) notifications-এ event_id কলাম (ইভেন্ট মুছলে নোটিফিকেশনও মুছে যায়)
alter table public.notifications
  add column if not exists event_id uuid references public.events (id) on delete cascade;

-- ২) notifications-এর type চেকে 'event_reminder' যোগ (v13/v27/v28/v32 প্যাটার্ন)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%event_reminder%'
  ) then
    for c in select conname
             from pg_constraint
             where conrelid = 'public.notifications'::regclass
               and contype = 'c'
               and pg_get_constraintdef(oid) ilike '%type%' loop
      execute format('alter table public.notifications drop constraint %I', c);
    end loop;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept',
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request',
        'follow_request', 'verification', 'birthday', 'memory', 'event_reminder'));
  end if;
end $$;

-- ৩) notification_preferences-এর type চেকেও একই মান (সেটিংস টগল)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notification_preferences'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%event_reminder%'
  ) then
    for c in select conname
             from pg_constraint
             where conrelid = 'public.notification_preferences'::regclass
               and contype = 'c'
               and pg_get_constraintdef(oid) ilike '%type%' loop
      execute format('alter table public.notification_preferences drop constraint %I', c);
    end loop;
    alter table public.notification_preferences
      add constraint notification_preferences_type_check
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept',
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request',
        'follow_request', 'verification', 'birthday', 'memory', 'event_reminder'));
  end if;
end $$;

-- ৪) ইভেন্ট রিমাইন্ডার — একবার/দিন/ইভেন্ট, সার্ভার-যাচাইসহ।
--    p_event_id: রিমাইন্ডার চাওয়া ইভেন্টের id
--    ফেরত: true = নতুন সারি বসেছে; false = ইতিমধ্যে আছে / পছন্দ বন্ধ /
--    যাচাই ব্যর্থ (RSVP going/interested নয়, ইভেন্ট আগামীকাল শুরু নয়)
create or replace function public.create_event_reminder(p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
  v_ev public.events%rowtype;
begin
  if v_me is null or p_event_id is null then
    return false;
  end if;
  -- প্রাপকের পছন্দ বন্ধ থাকলে কিছু বসে না (v24 notif_type_enabled)
  if not public.notif_type_enabled(v_me, 'event_reminder') then
    return false;
  end if;
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    return false;
  end if;
  -- RSVP going/interested থাকতে হবে (not_going হলে রিমাইন্ডার নয়)
  if not exists (
    select 1 from public.event_rsvps r
    where r.event_id = p_event_id and r.user_id = v_me
      and r.status in ('going', 'interested')
  ) then
    return false;
  end if;
  -- ইভেন্ট সত্যিই আগামীকাল (ঢাকা তারিখে) শুরু কি না
  if (v_ev.starts_at at time zone 'Asia/Dhaka')::date <> v_today + 1 then
    return false;
  end if;
  -- ডিডাপ: আজ (ঢাকা তারিখে) একই ইভেন্টের রিমাইন্ডার ইতিমধ্যে থাকলে নয়
  if exists (
    select 1 from public.notifications n
    where n.user_id = v_me and n.type = 'event_reminder'
      and n.event_id = p_event_id
      and (n.created_at at time zone 'Asia/Dhaka')::date = v_today
  ) then
    return false;
  end if;

  insert into public.notifications (user_id, actor_id, type, event_id, detail)
    values (v_me, v_ev.created_by, 'event_reminder', p_event_id, v_ev.title);
  return true;
end;
$$;
revoke all on function public.create_event_reminder(uuid) from public;
grant execute on function public.create_event_reminder(uuid) to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'notifications'
--   and column_name = 'event_id';
--   -- আশা: event_id, uuid
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--   and conname = 'notifications_type_check';
--   -- আশা: তালিকায় 'event_reminder' থাকবে
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass
--   and conname = 'notification_preferences_type_check';
--   -- আশা: তালিকায় 'event_reminder' থাকবে
-- select proname, prosecdef from pg_proc where proname = 'create_event_reminder';
--   -- আশা: create_event_reminder, prosecdef true
-- select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname = 'create_event_reminder';
--   -- আশা: 1
