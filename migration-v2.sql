-- ============================================================================
-- DigitalSheba Social — v2 মাইগ্রেশন
-- আগের (v1) ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) প্রোফাইলে নতুন কলাম
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists city        text;
alter table public.profiles add column if not exists work        text;
alter table public.profiles add column if not exists education   text;
alter table public.profiles add column if not exists website     text;
alter table public.profiles add column if not exists status_note text;
alter table public.profiles add column if not exists last_seen   timestamptz;
alter table public.profiles add column if not exists show_active boolean not null default true;
alter table public.profiles add column if not exists verified    boolean not null default false;

-- ----------------------------------------------------------------------------
-- ২) নতুন টেবিল: বন্ধুত্বের অনুরোধ, সংরক্ষিত পোস্ট, ব্লক
-- ----------------------------------------------------------------------------
create table if not exists public.friend_requests (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at  timestamptz not null default now(),
  unique (sender_id, receiver_id),
  constraint friend_requests_no_self check (sender_id <> receiver_id)
);

create table if not exists public.saves (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists public.blocks (
  blocker_id  uuid not null references public.profiles (id) on delete cascade,
  blocked_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_no_self check (blocker_id <> blocked_id)
);

create index if not exists idx_friend_req_receiver on public.friend_requests (receiver_id);
create index if not exists idx_friend_req_sender   on public.friend_requests (sender_id);
create index if not exists idx_saves_user          on public.saves (user_id, created_at desc);
create index if not exists idx_blocks_blocker      on public.blocks (blocker_id);
create index if not exists idx_blocks_blocked      on public.blocks (blocked_id);

-- ----------------------------------------------------------------------------
-- ৩) নোটিফিকেশনের type চেক বাড়ানো (friend_request / friend_accept যোগ)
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
  check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept'));

-- ----------------------------------------------------------------------------
-- ৪) Row Level Security — নতুন টেবিল
-- ----------------------------------------------------------------------------
alter table public.friend_requests enable row level security;
alter table public.saves           enable row level security;
alter table public.blocks          enable row level security;

-- পুরনো পলিসি থাকলে ফেলে দিয়ে নতুন করে বানাই (idempotent)
do $$
declare t text;
begin
  for t in select policyname || '|' || tablename
           from pg_policies
           where schemaname = 'public'
             and tablename in ('friend_requests', 'saves', 'blocks') loop
    execute format('drop policy if exists %I on public.%I',
                   split_part(t, '|', 1), split_part(t, '|', 2));
  end loop;
end $$;

-- বন্ধুত্বের অনুরোধ: শুধু প্রেরক ও প্রাপক দেখতে পারে; পাঠানো নিজের নামে;
-- অবস্থা বদলাতে পারে শুধু প্রাপক; মুছতে পারে দুজনের যেকোনো একজন
create policy "friend_requests_select_party" on public.friend_requests for select
  using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "friend_requests_insert_own"   on public.friend_requests for insert
  with check (auth.uid() = sender_id);
create policy "friend_requests_update_receiver" on public.friend_requests for update
  using (auth.uid() = receiver_id) with check (auth.uid() = receiver_id);
create policy "friend_requests_delete_party" on public.friend_requests for delete
  using (auth.uid() = sender_id or auth.uid() = receiver_id);

-- সংরক্ষিত পোস্ট: সব কাজ শুধু নিজের সারিতে
create policy "saves_select_own" on public.saves for select using (auth.uid() = user_id);
create policy "saves_insert_own" on public.saves for insert with check (auth.uid() = user_id);
create policy "saves_update_own" on public.saves for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "saves_delete_own" on public.saves for delete using (auth.uid() = user_id);

-- ব্লক: শুধু নিজের করা ব্লক দেখা/যোগ/তোলা যায়
create policy "blocks_select_own" on public.blocks for select using (auth.uid() = blocker_id);
create policy "blocks_insert_own" on public.blocks for insert with check (auth.uid() = blocker_id);
create policy "blocks_delete_own" on public.blocks for delete using (auth.uid() = blocker_id);

-- ----------------------------------------------------------------------------
-- ৫) Realtime — বন্ধুত্বের অনুরোধ
-- ----------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.friend_requests;
  exception when duplicate_object then null;
  end;
end $$;

-- ============================================================================
-- শেষ।
-- ============================================================================
