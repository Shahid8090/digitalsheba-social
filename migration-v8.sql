-- ============================================================================
-- DigitalSheba Social — v8 মাইগ্রেশন
-- v7 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)। additive-only: পোস্টে নতুন কলাম +
-- দুটি নতুন টেবিল + ইনডেক্স + RLS পলিসি; পুরনো ডেটা বা কলামে কোনো পরিবর্তন নেই।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) গ্রুপ: নাম + বিবরণ + তৈরি করেছে যে
-- ----------------------------------------------------------------------------
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text not null default '',
  created_by  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists groups_created_by_idx on public.groups (created_by);

-- ----------------------------------------------------------------------------
-- ২) পোস্টে গ্রুপ চিহ্ন: group_id সেট থাকলে পোস্টটি ওই গ্রুপের;
--    গ্রুপ মুছে গেলে পোস্ট থেকে যায় (group_id null হয়)
--    (groups টেবিল আগে তৈরি হতে হবে — তাই এই ধাপটি পরে)
-- ----------------------------------------------------------------------------
alter table public.posts
  add column if not exists group_id uuid references public.groups (id) on delete set null;

-- ----------------------------------------------------------------------------
-- ৩) গ্রুপের সদস্য: একজন ব্যবহারকারী একটি গ্রুপে একবারই (unique);
--    role: 'admin' (তৈরি করেছে যে) বা 'member'
-- ----------------------------------------------------------------------------
create table if not exists public.group_members (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null default 'member'
             constraint group_members_role_check check (role in ('member', 'admin')),
  created_at timestamptz not null default now(),
  constraint group_members_one_per_user unique (group_id, user_id)
);
create index if not exists group_members_group_id_idx on public.group_members (group_id);
create index if not exists group_members_user_id_idx on public.group_members (user_id);

-- ----------------------------------------------------------------------------
-- ৪) RLS: গ্রুপ সবাই দেখতে পারে; তৈরি শুধু নিজের নামে; বদল/মোছা শুধু নির্মাতা;
--    সদস্যতা সবাই দেখতে পারে; যোগ/ছাড়া শুধু নিজের নামে
-- ----------------------------------------------------------------------------
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

drop policy if exists "groups_select_all"   on public.groups;
drop policy if exists "groups_insert_own"   on public.groups;
drop policy if exists "groups_update_owner" on public.groups;
drop policy if exists "groups_delete_owner" on public.groups;
drop policy if exists "group_members_select_all" on public.group_members;
drop policy if exists "group_members_insert_own" on public.group_members;
drop policy if exists "group_members_delete_own" on public.group_members;

create policy "groups_select_all" on public.groups for select using (true);
create policy "groups_insert_own" on public.groups for insert with check (auth.uid() = created_by);
create policy "groups_update_owner" on public.groups for update using (auth.uid() = created_by) with check (auth.uid() = created_by);
create policy "groups_delete_owner" on public.groups for delete using (auth.uid() = created_by);

create policy "group_members_select_all" on public.group_members for select using (true);
create policy "group_members_insert_own" on public.group_members for insert with check (auth.uid() = user_id);
create policy "group_members_delete_own" on public.group_members for delete using (auth.uid() = user_id);

-- ============================================================================
-- শেষ।
-- ============================================================================
