-- ============================================================================
-- DigitalSheba Social — v45 মাইগ্রেশন
-- v44 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)। additive-only: friend_requests-এ
-- নতুন কলাম + ট্রিগার + backfill; পুরনো ডেটা বা কলামে কোনো পরিবর্তন নেই।
-- বন্ধুত্ব পেজ (batch-3 item 22, v8.29): "Friends since" তারিখের জন্য
-- friend_requests-এ accepted_at লাগে — created_at শুধু অনুরোধের তারিখ,
-- গ্রহণের তারিখ নয়।
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ১) friend_requests.accepted_at — বন্ধুত্ব গৃহীত হওয়ার সময়
-- ----------------------------------------------------------------------------
alter table public.friend_requests
  add column if not exists accepted_at timestamptz;

-- ----------------------------------------------------------------------------
-- ২) ট্রিগার: status 'accepted' হলে accepted_at = now() বসাই (একবারই —
--    পরে আবার accepted লেখা হলেও আগের তারিখ বদলায় না)
--    (v31-এর conversation_members_role_guard ট্রিগারের ধাঁচে)
-- ----------------------------------------------------------------------------
create or replace function public.friend_requests_set_accepted_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'accepted' and (old.status is distinct from 'accepted') then
    new.accepted_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists friend_requests_accepted_at_trg on public.friend_requests;
create trigger friend_requests_accepted_at_trg
before update of status on public.friend_requests
for each row execute function public.friend_requests_set_accepted_at();

-- ----------------------------------------------------------------------------
-- ৩) Backfill: পুরনো গৃহীত বন্ধুত্বের accepted_at নেই — অনুরোধের তারিখই
--    (created_at) সবচেয়ে কাছের অনুমান; নতুন গ্রহণগুলো ট্রিগারেই আসল
--    তারিখ পাবে। ক্লায়েন্টে এটা "অনুরোধের তারিখ" বলে আলাদা করা হয় না —
--    পুরনো বন্ধুত্বে created_at ≈ গ্রহণের তারিখ (সাধারণত একই দিন)।
-- ----------------------------------------------------------------------------
update public.friend_requests
set accepted_at = created_at
where status = 'accepted' and accepted_at is null;

-- ============================================================================
-- যাচাই (Supabase SQL editor):
--   select column_name, data_type from information_schema.columns
--     where table_name = 'friend_requests' and column_name = 'accepted_at';
--   -- আশা: 1 সারি, timestamptz
--   select tgname from pg_trigger
--     where tgrelid = 'public.friend_requests'::regclass and not tgisinternal;
--   -- আশা: friend_requests_accepted_at_trg
--   select count(*) from public.friend_requests
--     where status = 'accepted' and accepted_at is null;
--   -- আশা: 0
--   select proname, prosecdef from pg_proc
--     where proname = 'friend_requests_set_accepted_at';
--   -- আশা: 1 সারি, prosecdef true
-- ============================================================================
