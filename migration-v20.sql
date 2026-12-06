-- ============================================================================
-- DigitalSheba Social — migration v20 (PAGES, batch-2 item 11)
-- v19 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)। additive-only: তিনটি নতুন
-- টেবিল + posts.page_id কলাম + is_page_admin() হেল্পার + RLS পলিসি;
-- পুরনো ডেটা বা কলামে কোনো পরিবর্তন নেই।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ডিজাইন: গ্রুপের ধাঁচ (v8/v9) — pages ≈ groups, page_admins ≈
-- group_members(role=admin), page_followers ≈ follows (পেজের ক্ষেত্রে)।
-- পেজের পোস্ট: posts.page_id (গ্রুপের group_id-এর মতো, on delete set null)।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) পেজ: নাম + বিভাগ + পরিচিতি + ছবি + তৈরি করেছে যে
-- ----------------------------------------------------------------------------
create table if not exists public.pages (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  category    text not null default '',
  about       text not null default '',
  avatar_url  text,
  cover_url   text,
  created_by  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists pages_created_by_idx on public.pages (created_by);

-- ----------------------------------------------------------------------------
-- ২) পেজের অ্যাডমিন: একজন একটি পেজে একবারই (unique); নির্মাতা নিজেও
--    অ্যাডমিন সারি পায় (অ্যাপ তৈরি করার সময় insert করে)।
-- ----------------------------------------------------------------------------
create table if not exists public.page_admins (
  id         uuid primary key default gen_random_uuid(),
  page_id    uuid not null references public.pages (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint page_admins_one_per_user unique (page_id, user_id)
);
create index if not exists page_admins_page_id_idx on public.page_admins (page_id);
create index if not exists page_admins_user_id_idx on public.page_admins (user_id);

-- ----------------------------------------------------------------------------
-- ৩) পেজের ফলোয়ার: একজন একটি পেজ একবারই ফলো করে (unique)
-- ----------------------------------------------------------------------------
create table if not exists public.page_followers (
  id         uuid primary key default gen_random_uuid(),
  page_id    uuid not null references public.pages (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint page_followers_one_per_user unique (page_id, user_id)
);
create index if not exists page_followers_page_id_idx on public.page_followers (page_id);
create index if not exists page_followers_user_id_idx on public.page_followers (user_id);

-- ----------------------------------------------------------------------------
-- ৪) পোস্টে পেজ চিহ্ন: page_id সেট থাকলে পোস্টটি ওই পেজের;
--    পেজ মুছে গেলে পোস্ট থেকে যায় (page_id null হয়) — গ্রুপের মতো।
-- ----------------------------------------------------------------------------
alter table public.posts
  add column if not exists page_id uuid references public.pages (id) on delete set null;
create index if not exists idx_posts_page on public.posts (page_id);

-- ----------------------------------------------------------------------------
-- ৫) is_page_admin(): কলকারী ওই পেজের অ্যাডমিন কিনা (নির্মাতা বা
--    page_admins সারি)। SECURITY DEFINER রাখা জরুরি: পলিসির ভেতর থেকে
--    pages/page_admins পড়তে গেলে RLS recursion এড়াতে — v11-এর
--    is_admin()-এর একই ধাঁচ।
-- ----------------------------------------------------------------------------
create or replace function public.is_page_admin(pid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.pages p
    where p.id = pid and p.created_by = uid
  ) or exists (
    select 1 from public.page_admins pa
    where pa.page_id = pid and pa.user_id = uid
  );
$$;

-- ----------------------------------------------------------------------------
-- ৬) RLS
-- ----------------------------------------------------------------------------
alter table public.pages enable row level security;
alter table public.page_admins enable row level security;
alter table public.page_followers enable row level security;

drop policy if exists "pages_select_all"        on public.pages;
drop policy if exists "pages_insert_own"        on public.pages;
drop policy if exists "pages_update_page_admin" on public.pages;
drop policy if exists "pages_delete_owner"      on public.pages;
drop policy if exists "pages_delete_admin"      on public.pages;
drop policy if exists "page_admins_select_all"  on public.page_admins;
drop policy if exists "page_admins_insert_admin" on public.page_admins;
drop policy if exists "page_admins_delete_admin_or_self" on public.page_admins;
drop policy if exists "page_followers_select_all" on public.page_followers;
drop policy if exists "page_followers_insert_own" on public.page_followers;
drop policy if exists "page_followers_delete_own" on public.page_followers;

-- পেজ সবাই দেখতে পারে; তৈরি শুধু নিজের নামে; বদল শুধু পেজ-অ্যাডমিন;
-- মোছা শুধু নির্মাতা বা সাইট-অ্যাডমিন (v11/v12-এর is_admin ধাঁচ)
create policy "pages_select_all" on public.pages for select using (true);
create policy "pages_insert_own" on public.pages for insert with check (auth.uid() = created_by);
create policy "pages_update_page_admin" on public.pages for update
  using (public.is_page_admin(id, auth.uid()))
  with check (public.is_page_admin(id, auth.uid()));
create policy "pages_delete_owner" on public.pages for delete using (auth.uid() = created_by);
create policy "pages_delete_admin" on public.pages for delete using (public.is_admin(auth.uid()));

-- অ্যাডমিন তালিকা সবাই দেখতে পারে; যোগ শুধু পেজ-অ্যাডমিন;
-- সরানো শুধু পেজ-অ্যাডমিন বা নিজেকে (অ্যাডমিন পদ ছাড়া)
create policy "page_admins_select_all" on public.page_admins for select using (true);
create policy "page_admins_insert_admin" on public.page_admins for insert
  with check (public.is_page_admin(page_id, auth.uid()));
create policy "page_admins_delete_admin_or_self" on public.page_admins for delete
  using (auth.uid() = user_id or public.is_page_admin(page_id, auth.uid()));

-- ফলোয়ার তালিকা সবাই দেখতে পারে; ফলো/আনফলো শুধু নিজের নামে
create policy "page_followers_select_all" on public.page_followers for select using (true);
create policy "page_followers_insert_own" on public.page_followers for insert with check (auth.uid() = user_id);
create policy "page_followers_delete_own" on public.page_followers for delete using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ৭) পোস্টের পলিসি — পেজ-সংক্রান্ত শক্তকরণ (গ্রুপের আচরণ অপরিবর্তিত)
--    (ক) insert: page_id সেট থাকলে শুধু ওই পেজের অ্যাডমিনই পোস্ট করতে
--        পারে — নইলে যেকেউ যেকোনো পেজের নামে পোস্ট করতে পারত।
--    (খ) delete: পেজ-অ্যাডমিন পেজের যেকোনো পোস্ট মুছতে পারে (মডারেশন);
--        edit (update) আগের মতো শুধু মালিকের।
-- ----------------------------------------------------------------------------
drop policy if exists "posts_insert_own" on public.posts;
create policy "posts_insert_own" on public.posts for insert
  with check (
    auth.uid() = user_id
    and (page_id is null or public.is_page_admin(page_id, auth.uid()))
  );

drop policy if exists "posts_delete_page_admin" on public.posts;
create policy "posts_delete_page_admin" on public.posts for delete
  using (page_id is not null and public.is_page_admin(page_id, auth.uid()));

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies
--   where tablename in ('pages','page_admins','page_followers')
--   group by tablename;
--   -- আশা: pages 5, page_admins 3, page_followers 3
-- select policyname, cmd from pg_policies
--   where tablename = 'posts'
--   and policyname in ('posts_insert_own','posts_delete_page_admin');
-- select conname, contype from pg_constraint
--   where conrelid = 'public.pages'::regclass
--      or conrelid = 'public.page_admins'::regclass
--      or conrelid = 'public.page_followers'::regclass;
--   -- আশা: page_admins_one_per_user, page_followers_one_per_user
-- select column_name, is_nullable from information_schema.columns
--   where table_name = 'posts' and column_name = 'page_id';
--   -- আশা: page_id, YES
-- select public.is_page_admin('00000000-0000-0000-0000-000000000000', auth.uid());
--   -- আশা: false (অস্তিত্বহীন পেজ)
-- ============================================================================
