-- ============================================================================
-- DigitalSheba Social — migration v19
-- পুশ নোটিফিকেশন ফিক্স (batch-2 item 9, v8.1): webhook কনফিগ টেবিলে রাখা।
-- কেন: Supabase SQL editor থেকে ALTER DATABASE ... SET করা যায় না —
--   ERROR 42501: permission denied to set parameter "app.push_webhook_url"
--   (2026-12-07 03:13, browser task; pg_net ইনস্টল হয়েছে, কিন্তু দুটি
--   ALTER DATABASE SET-ই ব্লকড)। তাই ট্রিগার এখন current_setting() না পড়ে
--   push_config টেবিল থেকে URL + secret পড়ে।
-- push_config: একটাই সারি (id = 1)। RLS চালু, কোনো পলিসি নেই — API দিয়ে
--   কেউ পড়তে/লিখতে পারে না; শুধু SECURITY DEFINER ফাংশন (postgres মালিক)
--   RLS বাইপাস করে পড়ে। সিক্রেট এই ফাইলে নেই — সারিটি SQL editor-এ
--   আলাদা INSERT দিয়ে বসাতে হয় (মান push-secrets.local.txt-এ)।
-- শুধু যোগ-ধর্মী (additive): পুরনো টেবিল/পলিসি/ডেটা বদলায় না; v18-এর
--   ট্রিগার + ফাংশনের নাম একই থাকে, শুধু কনফিগ পড়ার জায়গা বদলায়।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.push_config (
  id             int primary key default 1,
  webhook_url    text not null,
  webhook_secret text not null,
  updated_at     timestamptz not null default now(),
  constraint push_config_single_row check (id = 1)
);

alter table public.push_config enable row level security;
-- ইচ্ছাকৃতভাবে কোনো পলিসি নেই: RLS চালু + পলিসি শূন্য = API দিয়ে কেউ
-- এই টেবিল ছুঁতে পারে না। SECURITY DEFINER ফাংশন মালিক হিসেবে পড়ে।

-- ট্রিগার ফাংশন: current_setting() এর বদলে push_config থেকে পড়ে।
create or replace function public.notify_push_on_notification()
returns trigger
language plpgsql
security definer
as $$
declare
  v_url text;
  v_secret text;
  v_has_pg_net boolean;
begin
  select pc.webhook_url, pc.webhook_secret
    into v_url, v_secret
    from public.push_config pc where pc.id = 1;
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

-- যাচাই (আলাদা query হিসেবে চালান):
-- select webhook_url, (webhook_secret is not null) as secret_set from public.push_config;
-- প্রত্যাশা: 1 সারি — webhook_url = https://zpgpcyksjqkrgfxhotpw.supabase.co/functions/v1/send-push, secret_set = true।
--   (webhook_secret-এর মান কখনো SELECT করবেন না / কোথাও লিখবেন না।)
-- select pg_get_functiondef('public.notify_push_on_notification'::regprocedure);
-- প্রত্যাশা: ফাংশন বডিতে push_config থাকে, current_setting থাকে না।
-- select tgname from pg_trigger where tgrelid = 'public.notifications'::regclass and not tgisinternal;
-- প্রত্যাশা: notifications_push_trigger।
-- select count(*) from pg_extension where extname = 'pg_net';
-- প্রত্যাশা: 1।

-- সেটআপ ধাপ (migration-এর পরে, SQL editor-এ আলাদা করে চালান — এই ফাইলে
-- সিক্রেট লিখবেন না, আর এই INSERT কখনো রিপোতে কমিট করবেন না):
--   insert into public.push_config (id, webhook_url, webhook_secret) values
--     (1, 'https://zpgpcyksjqkrgfxhotpw.supabase.co/functions/v1/send-push', '<PUSH_WEBHOOK_SECRET>')
--   on conflict (id) do update set webhook_url = excluded.webhook_url,
--     webhook_secret = excluded.webhook_secret, updated_at = now();
