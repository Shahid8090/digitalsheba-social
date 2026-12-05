-- ============================================================================
-- DigitalSheba Social — সম্পূর্ণ ডাটাবেস স্কিমা
-- Supabase Dashboard → SQL Editor-এ পুরোটা পেস্ট করে একবার Run করুন।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) টেবিলসমূহ
-- ----------------------------------------------------------------------------

-- প্রোফাইল (auth.users-এর সাথে 1-1)
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null,
  username    text not null unique,
  avatar_url  text,
  cover_url   text,
  bio         text,
  city        text,
  work        text,
  education   text,
  website     text,
  status_note text,
  last_seen   timestamptz,
  show_active boolean not null default true,
  verified    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- পোস্ট
create table if not exists public.posts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  content     text not null default '',
  image_url   text,
  created_at  timestamptz not null default now()
);

-- লাইক (একজন এক পোস্টে একবারই)
create table if not exists public.likes (
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- মন্তব্য
create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  content     text not null,
  created_at  timestamptz not null default now()
);

-- ফলো (follower → following)
create table if not exists public.follows (
  follower_id   uuid not null references public.profiles (id) on delete cascade,
  following_id  uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);

-- নোটিফিকেশন (like / comment / follow ইভেন্ট)
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade, -- যার কাছে যাবে
  actor_id    uuid not null references public.profiles (id) on delete cascade, -- যে কাজটি করেছে
  type        text not null check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept')),
  post_id     uuid references public.posts (id) on delete cascade,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ১-১ মেসেজ
create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  content     text not null,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint messages_no_self check (sender_id <> receiver_id)
);

-- বন্ধুত্বের অনুরোধ (ফলো-ভিত্তিক বন্ধু-ব্যবস্থার উপরে)
create table if not exists public.friend_requests (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at  timestamptz not null default now(),
  unique (sender_id, receiver_id),
  constraint friend_requests_no_self check (sender_id <> receiver_id)
);

-- সংরক্ষিত পোস্ট
create table if not exists public.saves (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- ব্লক তালিকা
create table if not exists public.blocks (
  blocker_id  uuid not null references public.profiles (id) on delete cascade,
  blocked_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_no_self check (blocker_id <> blocked_id)
);

-- v2: পুরনো ডাটাবেসে schema.sql আবার চালালে নতুন কলামগুলো যোগ হবে
alter table public.profiles add column if not exists city        text;
alter table public.profiles add column if not exists work        text;
alter table public.profiles add column if not exists education   text;
alter table public.profiles add column if not exists website     text;
alter table public.profiles add column if not exists status_note text;
alter table public.profiles add column if not exists last_seen   timestamptz;
alter table public.profiles add column if not exists show_active boolean not null default true;
alter table public.profiles add column if not exists verified    boolean not null default false;

-- ----------------------------------------------------------------------------
-- ২) ইনডেক্স
-- ----------------------------------------------------------------------------
create index if not exists idx_posts_created      on public.posts (created_at desc);
create index if not exists idx_posts_user         on public.posts (user_id, created_at desc);
create index if not exists idx_likes_post         on public.likes (post_id);
create index if not exists idx_likes_user         on public.likes (user_id);
create index if not exists idx_comments_post      on public.comments (post_id, created_at);
create index if not exists idx_follows_follower   on public.follows (follower_id);
create index if not exists idx_follows_following  on public.follows (following_id);
create index if not exists idx_notifs_user        on public.notifications (user_id, created_at desc);
create index if not exists idx_messages_pair      on public.messages (sender_id, receiver_id, created_at);
create index if not exists idx_messages_inbox     on public.messages (receiver_id, is_read, created_at desc);
create index if not exists idx_profiles_username  on public.profiles (username);
create index if not exists idx_profiles_name      on public.profiles (name);
create index if not exists idx_friend_req_receiver on public.friend_requests (receiver_id);
create index if not exists idx_friend_req_sender   on public.friend_requests (sender_id);
create index if not exists idx_saves_user          on public.saves (user_id, created_at desc);
create index if not exists idx_blocks_blocker      on public.blocks (blocker_id);
create index if not exists idx_blocks_blocked      on public.blocks (blocked_id);

-- ----------------------------------------------------------------------------
-- ৩) সাইনআপের সময় স্বয়ংক্রিয় প্রোফাইল তৈরি (auth.users ট্রিগার)
--    ফ্রন্টএন্ড signUp-এর সময় metadata-তে name ও username পাঠায়।
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name     text;
  v_username text;
begin
  v_name := coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(new.email, '@', 1));
  v_username := lower(coalesce(nullif(new.raw_user_meta_data ->> 'username', ''),
                               'user_' || substr(replace(new.id::text, '-', ''), 1, 8)));
  -- username দ্বন্দ্ব এড়াতে প্রয়োজনে প্রত্যয় যোগ
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := v_username || '_' || substr(replace(new.id::text, '-', ''), 1, 4);
  end if;
  insert into public.profiles (id, name, username)
  values (new.id, v_name, v_username)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- ৪) Row Level Security — সব টেবিলে চালু
-- ----------------------------------------------------------------------------
alter table public.profiles     enable row level security;
alter table public.posts        enable row level security;
alter table public.likes        enable row level security;
alter table public.comments     enable row level security;
alter table public.follows      enable row level security;
alter table public.notifications enable row level security;
alter table public.messages     enable row level security;
alter table public.friend_requests enable row level security;
alter table public.saves        enable row level security;
alter table public.blocks       enable row level security;

-- এই অ্যাপের টেবিলগুলোতে পুরনো পলিসি থাকলে ফেলে দিয়ে নতুন করে বানাই (idempotent)
do $$
declare t text;
begin
  for t in select policyname || '|' || tablename
           from pg_policies
           where schemaname = 'public'
             and tablename in ('profiles','posts','likes','comments',
                               'follows','notifications','messages',
                               'friend_requests','saves','blocks') loop
    execute format('drop policy if exists %I on public.%I',
                   split_part(t, '|', 1), split_part(t, '|', 2));
  end loop;
end $$;

-- প্রোফাইল: সবাই পড়তে পারে; তৈরি/বদল শুধু নিজের
create policy "profiles_select_all"   on public.profiles for select using (true);
create policy "profiles_insert_own"   on public.profiles for insert with check (auth.uid() = id);
create policy "profiles_update_own"   on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "profiles_delete_own"   on public.profiles for delete using (auth.uid() = id);

-- পোস্ট: সবাই পড়তে পারে; লেখা/বদল/মোছা শুধু নিজের
create policy "posts_select_all"   on public.posts for select using (true);
create policy "posts_insert_own"   on public.posts for insert with check (auth.uid() = user_id);
create policy "posts_update_own"   on public.posts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "posts_delete_own"   on public.posts for delete using (auth.uid() = user_id);

-- লাইক: সবাই দেখতে পারে; দেওয়া/তোলা শুধু নিজের নামে
create policy "likes_select_all"   on public.likes for select using (true);
create policy "likes_insert_own"   on public.likes for insert with check (auth.uid() = user_id);
create policy "likes_delete_own"   on public.likes for delete using (auth.uid() = user_id);

-- মন্তব্য: সবাই পড়তে পারে; লেখা নিজের নামে, মোছা শুধু নিজের
create policy "comments_select_all"   on public.comments for select using (true);
create policy "comments_insert_own"   on public.comments for insert with check (auth.uid() = user_id);
create policy "comments_delete_own"   on public.comments for delete using (auth.uid() = user_id);

-- ফলো: সবাই দেখতে পারে; ফলো/আনফলো শুধু নিজের পক্ষ থেকে
create policy "follows_select_all"   on public.follows for select using (true);
create policy "follows_insert_own"   on public.follows for insert with check (auth.uid() = follower_id);
create policy "follows_delete_own"   on public.follows for delete using (auth.uid() = follower_id);

-- নোটিফিকেশন: শুধু প্রাপক নিজে দেখবে/পড়া-হিসেবে চিহ্নিত করবে/মুছবে;
-- ইভেন্ট তৈরি করতে পারে যেকোনো লগইন-করা ব্যবহারকারী (তবে অভিনেতা হতে হবে নিজে)
create policy "notifications_select_own"  on public.notifications for select using (auth.uid() = user_id);
create policy "notifications_insert_actor" on public.notifications for insert
  with check (auth.uid() = actor_id and auth.uid() <> user_id);
create policy "notifications_update_own"  on public.notifications for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "notifications_delete_own"  on public.notifications for delete using (auth.uid() = user_id);

-- মেসেজ: শুধু প্রেরক ও প্রাপক দেখতে পারে; পাঠানো শুধু নিজের নামে;
-- পড়া-হিসেবে চিহ্নিত করতে পারে প্রাপক
create policy "messages_select_party"  on public.messages for select
  using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "messages_insert_own"    on public.messages for insert
  with check (auth.uid() = sender_id and auth.uid() <> receiver_id);
create policy "messages_update_receiver" on public.messages for update
  using (auth.uid() = receiver_id) with check (auth.uid() = receiver_id);
create policy "messages_delete_party"  on public.messages for delete
  using (auth.uid() = sender_id or auth.uid() = receiver_id);

-- বন্ধুত্বের অনুরোধ: শুধু প্রেরক ও প্রাপক দেখতে পারে; পাঠানো নিজের নামে;
-- অবস্থা বদলাতে (গ্রহণ/অস্বীকার) পারে শুধু প্রাপক; মুছতে পারে দুজনের যেকোনো একজন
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
-- ৫) Storage: "media" বাকেট (ছবি আপলোডের জন্য, public read)
--    প্রতিটি ব্যবহারকারী নিজের ফোল্ডারে আপলোড করবে: <user_id>/ফাইলের-নাম
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;

do $$
declare p text;
begin
  for p in select policyname from pg_policies
           where schemaname = 'storage' and tablename = 'objects'
             and policyname like 'media_%' loop
    execute format('drop policy if exists %I on storage.objects', p);
  end loop;
end $$;

create policy "media_read_public" on storage.objects for select
  using (bucket_id = 'media');

create policy "media_insert_own" on storage.objects for insert
  with check (
    bucket_id = 'media'
    and auth.role() = 'authenticated'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "media_update_own" on storage.objects for update
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "media_delete_own" on storage.objects for delete
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- ৬) Realtime — মেসেজ (ও ফিডের লাইভ আপডেটের জন্য পোস্ট/লাইক/মন্তব্য)
-- ----------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.messages;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.posts;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.comments;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.likes;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.notifications;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.friend_requests;
  exception when duplicate_object then null;
  end;
end $$;

-- ============================================================================
-- শেষ। এখন config.js-এ Project URL ও anon key বসালেই অ্যাপ চলবে।
-- ============================================================================
