-- ============================================================================
-- DigitalSheba Social — migration v46
-- পোস্ট ভিউ (batch-3 item 24, v8.31): কে কোন পোস্ট দেখল তার রেকর্ড।
-- post_views: viewer_id (দর্শক), post_id (পোস্ট), view_day (UTC তারিখ —
-- একই দর্শক একদিনে একই পোস্ট যতবারই দেখুক, একটাই সারি), viewed_at
-- (সর্বশেষ দেখার সময় — upsert-এ আপডেট হয়)। profile_views (v14)-এর
-- হুবহু ধাঁচ — শুধু profile_id-এর জায়গায় post_id।
-- RLS: সারি দেখতে পারে শুধু দর্শক নিজে, পোস্টের লেখক অথবা অ্যাডমিন
-- (তাই ভিউ-সংখ্যা শুধু লেখকই দেখে — অন্যের পোস্টের ভিউ-সংখ্যা গোপন);
-- লেখা শুধু নিজের নামে, নিজের পোস্টে নয় (WITH CHECK-এর সাবকোয়েরি
-- নিজের পোস্টে ভিউ লেখা আটকায় — ক্লায়েন্টও একই নিয়মে বাঁধা)।
-- post_view_counts RPC: নিজের (বা অ্যাডমিন হলে যেকোনো) পোস্টের
-- ভিউ-সংখ্যা এক কলে দেয় — PostgREST-এর ১০০০-সারির ক্যাপ এড়াতে
-- সারি না এনে সার্ভারেই গোনা হয়; শূন্য-ভিউ পোস্টের সারি আসে না
-- (ক্লায়েন্ট ০ ধরে)। শুধু যোগ-ধর্মী (additive): পুরনো কিছু বদলায় না।
-- delete_my_account (v38) / adminEraseUser-এ কোনো বদল লাগে না —
-- viewer_id ও post_id দুটোতেই ON DELETE CASCADE আছে, তাই প্রোফাইল
-- বা পোস্ট মুছলে ভিউ-সারি আপনা-আপনি মুছে যায়।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.post_views (
  id          uuid primary key default gen_random_uuid(),
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  view_day    date not null default CURRENT_DATE,
  viewed_at   timestamptz not null default now(),
  constraint post_views_unique_day unique (viewer_id, post_id, view_day)
);

create index if not exists idx_post_views_post
  on public.post_views (post_id, viewed_at desc);
create index if not exists idx_post_views_viewer
  on public.post_views (viewer_id);

alter table public.post_views enable row level security;

-- ভিউ-সারি: শুধু দর্শক নিজে, পোস্টের লেখক অথবা অ্যাডমিন দেখতে পারে
create policy "post_views_select_own_or_author" on public.post_views for select
  using (auth.uid() = viewer_id
    or auth.uid() = (select user_id from public.posts where id = post_id)
    or public.is_admin(auth.uid()));

-- ভিউ লেখা: শুধু নিজের নামে, নিজের পোস্টে নয়
create policy "post_views_insert_own" on public.post_views for insert
  with check (auth.uid() = viewer_id
    and auth.uid() <> (select user_id from public.posts where id = post_id));

-- একই দিনে আবার দেখলে viewed_at আপডেট (upsert conflict path): শুধু নিজের সারি
create policy "post_views_update_own" on public.post_views for update
  using (auth.uid() = viewer_id) with check (auth.uid() = viewer_id);

-- ----------------------------------------------------------------------------
-- post_view_counts(p_post_ids uuid[]) — নিজের পোস্টগুলোর ভিউ-সংখ্যা
-- (SECURITY DEFINER: RLS বাইপাস করে, কিন্তু শুধু নিজের — বা অ্যাডমিন
-- হলে যেকোনো — পোস্টের সংখ্যাই ফেরায়; অন্যের পোস্টের সংখ্যা ফাঁস হয় না)
-- ----------------------------------------------------------------------------
create or replace function public.post_view_counts(p_post_ids uuid[])
returns table (post_id uuid, view_count bigint)
language sql
security definer
set search_path = public
as $$
  select pv.post_id, count(*)::bigint
  from public.post_views pv
  join public.posts p on p.id = pv.post_id
  where pv.post_id = any (p_post_ids)
    and (p.user_id = auth.uid() or public.is_admin(auth.uid()))
  group by pv.post_id;
$$;

revoke all on function public.post_view_counts(uuid[]) from public;
grant execute on function public.post_view_counts(uuid[]) to authenticated;

-- ============================================================================
-- যাচাই (Supabase SQL editor — আলাদা query হিসেবে চালান):
--   select count(*) from pg_policies where tablename = 'post_views';
--   -- প্রত্যাশা: 3 (select/insert/update)।
--   select policyname from pg_policies where tablename = 'post_views' order by 1;
--   -- প্রত্যাশা: post_views_insert_own, post_views_select_own_or_author,
--   --   post_views_update_own।
--   select conname from pg_constraint where conrelid = 'public.post_views'::regclass;
--   -- প্রত্যাশা: post_views_unique_day সহ সব কনস্ট্রেইন্ট।
--   select prosecdef, has_function_privilege('authenticated',
--     'public.post_view_counts(uuid[])', 'execute')
--     from pg_proc where proname = 'post_view_counts';
--   -- প্রত্যাশা: prosecdef true, has_function_privilege true।
-- ============================================================================
