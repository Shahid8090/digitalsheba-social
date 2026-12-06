-- ============================================================================
-- DigitalSheba Social — migration v18
-- পুশ নোটিফিকেশন (batch-2 item 9, v8.1): ব্রাউজার পুশ সাবস্ক্রিপশন সংরক্ষণ
-- ও নতুন নোটিফিকেশন এলে Edge Function-কে জানানো।
-- push_subscriptions: user_id (যার ডিভাইস), endpoint (ব্রাউজারের পুশ ঠিকানা —
-- এক endpoint = এক ডিভাইস), p256dh + auth (Web Push এনক্রিপশনের চাবি),
-- created_at / updated_at।
-- unique(user_id, endpoint) = এক ব্যবহারকারী এক ডিভাইসে একবারই; সাবস্ক্রাইব
-- আবার করলে upsert হয়, নতুন সারি জমে না। unique(endpoint) আলাদা করে রাখা —
-- একই ডিভাইস অন্য অ্যাকাউন্টে গেলে পুরনো সাবস্ক্রিপশন বদলে যায়।
-- RLS: নিজের সারিই দেখা/লেখা/বদলানো/মোছা যায় — অন্যের endpoint কখনো
-- পড়া যায় না (তা দিয়ে অন্যের ডিভাইসে পুশ পাঠানো যেত)।
-- ট্রিগার: notifications-এ INSERT হলে notify_push_on_notification() চলে।
-- এটি শুধু তখনই Edge Function-কে ডাকে যখন (ক) pg_net এক্সটেনশন চালু আছে
-- এবং (খ) app.push_webhook_url সেট করা আছে — দুটোই সেটআপ ধাপে (নিচে)
-- করতে হয়; না থাকলে ট্রিগার নীরবে কিছুই করে না, নোটিফিকেশন INSERT
-- কখনো ভাঙে না (exception ধরা আছে — পুশ best-effort)।
-- শুধু যোগ-ধর্মী (additive): পুরনো টেবিল, পলিসি বা ডেটা বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint push_subscriptions_unique_user_endpoint unique (user_id, endpoint),
  constraint push_subscriptions_unique_endpoint unique (endpoint)
);

create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- দেখা: শুধু নিজের সারি
drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions for select
  using (auth.uid() = user_id);

-- লেখা: শুধু নিজের নামে
drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own" on public.push_subscriptions for insert
  with check (auth.uid() = user_id);

-- বদল: শুধু নিজের সারি
drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own" on public.push_subscriptions for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- মোছা: শুধু নিজের সারি
drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own" on public.push_subscriptions for delete
  using (auth.uid() = user_id);

-- নতুন নোটিফিকেশন এলে Edge Function 'send-push'-কে জানানো (pg_net দিয়ে)।
-- URL + সিক্রেট ডাটাবেস সেটিংসে থাকে (সেটআপ ধাপ দেখুন) — এই ফাইলে কোনো
-- সিক্রেট লেখা নেই। pg_net না থাকলে বা URL না থাকলে নীরবে ফিরে যায়।
create or replace function public.notify_push_on_notification()
returns trigger
language plpgsql
security definer
as $$
declare
  v_url text := current_setting('app.push_webhook_url', true);
  v_secret text := current_setting('app.push_webhook_secret', true);
  v_has_pg_net boolean;
begin
  if v_url is null or v_url = '' then
    return new;
  end if;
  select exists (select 1 from pg_extension where extname = 'pg_net') into v_has_pg_net;
  if not v_has_pg_net then
    return new;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', coalesce(v_secret, '')
    ),
    body := jsonb_build_object('notification', to_jsonb(new))
  );
  return new;
exception when others then
  -- পুশ best-effort: ফ্যান-আউট ব্যর্থ হলেও নোটিফিকেশন INSERT বাঁচে
  return new;
end;
$$;

drop trigger if exists notifications_push_trigger on public.notifications;
create trigger notifications_push_trigger
  after insert on public.notifications
  for each row execute function public.notify_push_on_notification();

-- যাচাই (আলাদা query হিসেবে চালান):
-- select count(*) from pg_policies where tablename = 'push_subscriptions';
-- প্রত্যাশা: push_subscriptions 4 (select/insert/update/delete)।
-- select conname from pg_constraint where conrelid = 'public.push_subscriptions'::regclass;
-- প্রত্যাশা: push_subscriptions_unique_user_endpoint + push_subscriptions_unique_endpoint।
-- select tgname from pg_trigger where tgrelid = 'public.notifications'::regclass and not tgisinternal;
-- প্রত্যাশা: notifications_push_trigger।
-- select proname from pg_proc where proname = 'notify_push_on_notification';
-- প্রত্যাশা: notify_push_on_notification।

-- সেটআপ ধাপ (migration-এর পরে, Edge Function 'send-push' বানানোর পরে —
-- মানগুলো push-secrets.local.txt-এ আছে, এই ফাইলে লিখবেন না):
--   create extension if not exists pg_net;
--   alter database postgres set app.push_webhook_url = 'https://zpgpcyksjqkrgfxhotpw.supabase.co/functions/v1/send-push';
--   alter database postgres set app.push_webhook_secret = '<PUSH_WEBHOOK_SECRET>';
-- (সেটিংস নতুন কানেকশন থেকে কার্যকর হয়; পুরনো কানেকশনে নয়।)
