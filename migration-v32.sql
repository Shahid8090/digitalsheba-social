-- ============================================================================
-- DigitalSheba Social — migration v32
-- জন্মদিন + স্মৃতি নোটিফিকেশন (batch-3 item 7, v8.14):
-- (a) বন্ধুর জন্মদিন আজ হলে তার বন্ধুদের 'birthday' নোটিফিকেশন;
-- (b) নিজের ঠিক ১ বছর / ৬ মাস আগের আজকের দিনের পোস্ট থাকলে 'memory'
-- নোটিফিকেশন (পোস্টের লিংকসহ)। দুটোই অ্যাপ লোডে ক্লায়েন্ট-পাশে একবার
-- চেক হয়; ডিডাপ প্রতিদিন-প্রতি-জোড়ায় একবার (ফাংশনেই গার্ড)।
-- কেন SECURITY DEFINER ফাংশন: notifications-এর insert RLS
-- (notifications_insert_actor) শুধু actor = নিজে আর user_id <> নিজে
-- ঢোকাতে দেয় — জন্মদিনে actor বন্ধু (নিজে নয়), আর স্মৃতিতে প্রাপক
-- নিজেই (user_id = নিজে) — দুটোই সরাসরি INSERT-এ আটকায়। তাই
-- create_daily_notification() ফাংশনটাই সারি বসায়, আর সার্ভার-পাশে
-- যাচাই করে: জন্মদিন সত্যিই আজ কি না, বন্ধুত্ব আছে কি না, স্মৃতির
-- পোস্ট সত্যিই নিজের ও ঠিক ১ বছর/৬ মাস আগের কি না, পছন্দ চালু কি না,
-- আর আজ ইতিমধ্যে একই নোটিফিকেশন আছে কি না। RLS-এ কোনো ঢিল নেই —
-- ফাংশন শুধু auth.uid()-এর নিজের জন্য সারি বসাতে পারে।
-- "আজ" মানে Asia/Dhaka তারিখ (সাইটের ব্যবহারকারীর টাইমজোন) — DB-র
-- UTC current_date নয়।
-- শুধু যোগ-ধর্মী: দুটো type চেকে দুটো মান যোগ + একটা ফাংশন; কোনো
-- পুরনো ডেটা/পলিসি বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) notifications-এর type চেকে 'birthday' + 'memory' যোগ (v13/v27/v28 প্যাটার্ন)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and (pg_get_constraintdef(oid) not ilike '%birthday%'
           or pg_get_constraintdef(oid) not ilike '%memory%')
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
        'follow_request', 'verification', 'birthday', 'memory'));
  end if;
end $$;

-- ২) notification_preferences-এর type চেকেও একই দুটো মান (সেটিংস টগল)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notification_preferences'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and (pg_get_constraintdef(oid) not ilike '%birthday%'
           or pg_get_constraintdef(oid) not ilike '%memory%')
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
        'follow_request', 'verification', 'birthday', 'memory'));
  end if;
end $$;

-- ৩) দৈনিক নোটিফিকেশন — একবার/দিন/জোড়া, সার্ভার-যাচাইসহ।
--    p_type: 'birthday' | 'memory'
--    p_actor_id: জন্মদিনে বন্ধুর id; স্মৃতিতে নিজের id
--    p_post_id: জন্মদিনে null; স্মৃতিতে পুরনো পোস্টের id
--    p_detail: জন্মদিনে null; স্মৃতিতে '1y' (১ বছর) বা '6m' (৬ মাস)
--    ফেরত: true = নতুন সারি বসেছে; false = ইতিমধ্যে আছে / পছন্দ বন্ধ /
--    যাচাই ব্যর্থ (জন্মদিন আজ নয়, বন্ধু নয়, পোস্ট নিজের নয়, তারিখ মেলে না)
create or replace function public.create_daily_notification(
  p_type text, p_actor_id uuid, p_post_id uuid, p_detail text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
  v_post public.posts%rowtype;
  v_want date;
begin
  if v_me is null then
    return false;
  end if;
  if p_type not in ('birthday', 'memory') then
    return false;
  end if;
  -- প্রাপকের পছন্দ বন্ধ থাকলে কিছু বসে না (v24 notif_type_enabled)
  if not public.notif_type_enabled(v_me, p_type) then
    return false;
  end if;
  -- ডিডাপ: আজ (ঢাকা তারিখে) একই type + actor (+ post) ইতিমধ্যে থাকলে নয়
  if exists (
    select 1 from public.notifications n
    where n.user_id = v_me and n.type = p_type and n.actor_id = p_actor_id
      and n.post_id is not distinct from p_post_id
      and (n.created_at at time zone 'Asia/Dhaka')::date = v_today
  ) then
    return false;
  end if;

  if p_type = 'birthday' then
    if p_post_id is not null or p_actor_id is null or p_actor_id = v_me then
      return false;
    end if;
    -- বন্ধুত্ব: গৃহীত friend_requests (যেকোনো দিকে) বা পারস্পরিক ফলো
    if not exists (
      select 1 from public.friend_requests fr
      where fr.status = 'accepted'
        and ((fr.sender_id = v_me and fr.receiver_id = p_actor_id)
             or (fr.sender_id = p_actor_id and fr.receiver_id = v_me))
    ) and not (
      exists (select 1 from public.follows f1
              where f1.follower_id = v_me and f1.following_id = p_actor_id)
      and exists (select 1 from public.follows f2
                  where f2.follower_id = p_actor_id and f2.following_id = v_me)
    ) then
      return false;
    end if;
    -- বন্ধুর জন্মদিন সত্যিই আজ (মাস+দিন) কি না — ২৯ ফেব্রুয়ারি জন্ম
    -- অধিবর্ষ ছাড়া বছরে ২৮ ফেব্রুয়ারিতে ধরা হয় না (সরল নিয়ম)
    if not exists (
      select 1 from public.profiles p
      where p.id = p_actor_id and p.dob is not null
        and extract(month from p.dob) = extract(month from v_today)
        and extract(day from p.dob) = extract(day from v_today)
    ) then
      return false;
    end if;
  else -- 'memory'
    if p_actor_id <> v_me or p_post_id is null
       or p_detail not in ('1y', '6m') then
      return false;
    end if;
    select * into v_post from public.posts where id = p_post_id;
    if not found then
      return false;
    end if;
    -- নিজের ব্যক্তিগত প্রকাশিত পোস্ট হতে হবে (পেজ/গ্রুপের নয়)
    if v_post.user_id <> v_me or v_post.page_id is not null
       or v_post.group_id is not null or v_post.status <> 'published' then
      return false;
    end if;
    v_want := case when p_detail = '1y'
                   then v_today - interval '1 year'
                   else v_today - interval '6 months' end;
    if (v_post.created_at at time zone 'Asia/Dhaka')::date <> v_want then
      return false;
    end if;
  end if;

  insert into public.notifications (user_id, actor_id, type, post_id, detail)
    values (v_me, p_actor_id, p_type, p_post_id, p_detail);
  return true;
end;
$$;
revoke all on function public.create_daily_notification(text, uuid, uuid, text) from public;
grant execute on function public.create_daily_notification(text, uuid, uuid, text) to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--   and conname = 'notifications_type_check';
--   -- আশা: তালিকায় 'birthday' ও 'memory' থাকবে
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass
--   and conname = 'notification_preferences_type_check';
--   -- আশা: তালিকায় 'birthday' ও 'memory' থাকবে
-- select proname, prosecdef from pg_proc where proname = 'create_daily_notification';
--   -- আশা: create_daily_notification, prosecdef true
-- select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname = 'create_daily_notification';
--   -- আশা: 1
