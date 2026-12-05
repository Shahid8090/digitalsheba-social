-- ============================================================================
-- DigitalSheba Social — v7 মাইগ্রেশন
-- v6 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)। additive-only: পোস্টে নতুন কলাম +
-- দুটি নতুন টেবিল + ইনডেক্স + RLS পলিসি; পুরনো ডেটা বা কলামে কোনো পরিবর্তন নেই।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) পোস্টে পোল চিহ্ন: is_poll = true হলে পোস্টটি একটি পোল
-- ----------------------------------------------------------------------------
alter table public.posts
  add column if not exists is_poll boolean not null default false;

-- ----------------------------------------------------------------------------
-- ২) পোলের অপশন (২–৪টি): পোস্ট মুছলে অপশনগুলোও মুছে যায়
-- ----------------------------------------------------------------------------
create table if not exists public.poll_options (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  option_text text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists poll_options_post_id_idx on public.poll_options (post_id);

-- ----------------------------------------------------------------------------
-- ৩) পোলের ভোট: একজন ব্যবহারকারী একটি পোলে একটি ভোটই দিতে পারে
--    (post_id, user_id) unique — ভোট বদলাতে চাইলে update হয়, নতুন সারি নয়
-- ----------------------------------------------------------------------------
create table if not exists public.poll_votes (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  option_id  uuid not null references public.poll_options (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint poll_votes_one_per_user unique (post_id, user_id)
);
create index if not exists poll_votes_post_id_idx on public.poll_votes (post_id);
create index if not exists poll_votes_option_id_idx on public.poll_votes (option_id);

-- ----------------------------------------------------------------------------
-- ৪) RLS: অপশন সবাই পড়তে পারে; লেখা/মোছা শুধু পোস্টের মালিক;
--    ভোট সবাই দেখতে পারে; দেওয়া/বদলানো/তোলা শুধু নিজের নামে
-- ----------------------------------------------------------------------------
alter table public.poll_options enable row level security;
alter table public.poll_votes   enable row level security;

drop policy if exists "poll_options_select_all"        on public.poll_options;
drop policy if exists "poll_options_insert_post_author" on public.poll_options;
drop policy if exists "poll_options_delete_post_author" on public.poll_options;
drop policy if exists "poll_votes_select_all"   on public.poll_votes;
drop policy if exists "poll_votes_insert_own"   on public.poll_votes;
drop policy if exists "poll_votes_update_own"   on public.poll_votes;
drop policy if exists "poll_votes_delete_own"   on public.poll_votes;

create policy "poll_options_select_all" on public.poll_options for select using (true);
create policy "poll_options_insert_post_author" on public.poll_options for insert
  with check (exists (
    select 1 from public.posts p where p.id = post_id and p.user_id = auth.uid()
  ));
create policy "poll_options_delete_post_author" on public.poll_options for delete
  using (exists (
    select 1 from public.posts p where p.id = post_id and p.user_id = auth.uid()
  ));

create policy "poll_votes_select_all" on public.poll_votes for select using (true);
create policy "poll_votes_insert_own" on public.poll_votes for insert with check (auth.uid() = user_id);
create policy "poll_votes_update_own" on public.poll_votes for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "poll_votes_delete_own" on public.poll_votes for delete using (auth.uid() = user_id);

-- ============================================================================
-- শেষ।
-- ============================================================================
