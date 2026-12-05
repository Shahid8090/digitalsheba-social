-- ============================================================================
-- DigitalSheba Social — v4 মাইগ্রেশন
-- v3 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) পোস্টে ভিডিও (রিলস ও ভিডিও পোস্টের জন্য)
-- ----------------------------------------------------------------------------
alter table public.posts add column if not exists video_url text;

-- ----------------------------------------------------------------------------
-- ২) মেসেজে ভয়েস নোট, ভিডিও ও কলের রেকর্ড
--    call_info-র ফরম্যাট: '<kind>:<outcome>'
--    যেমন 'video:ended 03:25', 'audio:missed', 'video:declined', 'audio:busy'
-- ----------------------------------------------------------------------------
alter table public.messages add column if not exists audio_url text;
alter table public.messages add column if not exists video_url text;
alter table public.messages add column if not exists call_info text;

-- ----------------------------------------------------------------------------
-- ৩) নোটিফিকেশন: type-এ 'call' যোগ (মিসড কলের নোটিফিকেশন)
--    পুরনো চেক কনস্ট্রেইন্ট (যেটির সংজ্ঞায় 'type' আছে) খুঁজে ফেলে দিয়ে নতুনটি বসাই
-- ----------------------------------------------------------------------------
do $$
declare c text;
begin
  for c in select conname
           from pg_constraint
           where conrelid = 'public.notifications'::regclass
             and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%type%' loop
    execute format('alter table public.notifications drop constraint %I', c);
  end loop;
end $$;

alter table public.notifications
  add constraint notifications_type_check
  check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'share', 'call'));

-- কল (অডিও/ভিডিও) কোনো টেবিল ব্যবহার করে না — সিগন্যালিং হয়
-- Supabase Realtime broadcast চ্যানেল ("calls-<user_id>") দিয়ে।

-- ============================================================================
-- শেষ।
-- ============================================================================
