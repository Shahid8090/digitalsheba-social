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
  dob         date,
  gender      text,
  created_at  timestamptz not null default now()
);

-- গ্রুপ: নাম + বিবরণ + তৈরি করেছে যে (পোস্টের group_id FK-এর আগে থাকতে হবে)
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text not null default '',
  created_by  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists groups_created_by_idx on public.groups (created_by);

-- গ্রুপের সদস্য (একজন একটি গ্রুপে একবারই; role: member/admin)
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

-- পোস্ট
create table if not exists public.posts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  content        text not null default '',
  image_url      text,
  video_url      text,
  visibility     text not null default 'public'
                 constraint posts_visibility_check
                 check (visibility in ('public', 'friends', 'only_me')),
  shared_post_id uuid references public.posts (id) on delete set null,
  is_edited      boolean not null default false,
  tagged         uuid[] not null default '{}',
  location       text,
  feeling        text,
  bg_color       text,
  is_poll        boolean not null default false,
  group_id       uuid references public.groups (id) on delete set null,
  created_at     timestamptz not null default now()
);

-- পোলের অপশন (২–৪টি; পোস্ট মুছলে অপশনগুলোও মুছে যায়)
create table if not exists public.poll_options (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  option_text text not null,
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists poll_options_post_id_idx on public.poll_options (post_id);

-- পোলের ভোট (একজন ব্যবহারকারী একটি পোলে একটি ভোটই দিতে পারে)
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

-- লাইক / রিঅ্যাকশন (একজন এক পোস্টে একবারই; type = রিঅ্যাকশনের ধরন)
create table if not exists public.likes (
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  type        text not null default 'like'
              constraint likes_type_check
              check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- মন্তব্য (parent_id থাকলে রিপ্লাই)
create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  content     text not null,
  parent_id   uuid references public.comments (id) on delete cascade,
  is_edited   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- কমেন্টের রিঅ্যাকশন
create table if not exists public.comment_likes (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  comment_id  uuid not null references public.comments (id) on delete cascade,
  type        text not null default 'like'
              constraint comment_likes_type_check
              check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at  timestamptz not null default now(),
  primary key (user_id, comment_id)
);

-- ফলো (follower → following)
create table if not exists public.follows (
  follower_id   uuid not null references public.profiles (id) on delete cascade,
  following_id  uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);

-- নোটিফিকেশন (like / comment / follow / friend / share / call ইভেন্ট)
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade, -- যার কাছে যাবে
  actor_id    uuid not null references public.profiles (id) on delete cascade, -- যে কাজটি করেছে
  type        text not null check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'share', 'call', 'tag')),
  post_id     uuid references public.posts (id) on delete cascade,
  detail      text,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ১-১ মেসেজ (ছবি/ভয়েস/ভিডিও পাঠানো যায়; call_info-তে কলের রেকর্ড থাকে)
create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  content     text not null,
  image_url   text,
  audio_url   text,
  video_url   text,
  call_info   text,
  parent_id   uuid references public.messages (id) on delete set null,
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

-- স্টোরি (২৪ ঘণ্টা থাকে)
create table if not exists public.stories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  image_url   text not null,
  created_at  timestamptz not null default now()
);

-- স্টোরি কে দেখেছে
create table if not exists public.story_views (
  story_id    uuid not null references public.stories (id) on delete cascade,
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

-- পোস্ট রিপোর্ট
create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  reason      text not null,
  created_at  timestamptz not null default now()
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

-- v3: পুরনো ডাটাবেসে schema.sql আবার চালালে v3 কলাম/কনস্ট্রেইন্ট যোগ হবে
alter table public.profiles add column if not exists dob    date;
alter table public.profiles add column if not exists gender text;
alter table public.likes    add column if not exists type   text not null default 'like';
alter table public.comments add column if not exists parent_id uuid references public.comments (id) on delete cascade;
alter table public.comments add column if not exists is_edited boolean not null default false;
alter table public.posts    add column if not exists visibility text not null default 'public';
alter table public.posts    add column if not exists shared_post_id uuid references public.posts (id) on delete set null;
alter table public.posts    add column if not exists is_edited boolean not null default false;
alter table public.messages add column if not exists image_url text;
alter table public.notifications add column if not exists detail text;

-- v4: পুরনো ডাটাবেসে schema.sql আবার চালালে v4 কলাম যোগ হবে
alter table public.posts    add column if not exists video_url text;
alter table public.posts    add column if not exists tagged   uuid[] not null default '{}';
alter table public.posts    add column if not exists location text;
alter table public.posts    add column if not exists feeling  text;
alter table public.posts    add column if not exists bg_color text;
alter table public.messages add column if not exists audio_url text;
alter table public.messages add column if not exists video_url text;
alter table public.messages add column if not exists call_info text;

-- v6: চ্যাটে রিপ্লাই (quoted reply) — যে মেসেজের জবাব, তার id
alter table public.messages add column if not exists parent_id uuid references public.messages (id) on delete set null;
create index if not exists messages_parent_id_idx on public.messages (parent_id);

-- v7: পোস্টে পোল — is_poll কলাম + poll_options/poll_votes টেবিল (উপরে create table আছে)
alter table public.posts add column if not exists is_poll boolean not null default false;

-- v8: গ্রুপ — groups/group_members টেবিল (উপরে create table আছে) + posts.group_id
alter table public.posts add column if not exists group_id uuid references public.groups (id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'likes_type_check'
      and conrelid = 'public.likes'::regclass
  ) then
    alter table public.likes
      add constraint likes_type_check
      check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'posts_visibility_check'
      and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint posts_visibility_check
      check (visibility in ('public', 'friends', 'only_me'));
  end if;
end $$;

-- নোটিফিকেশনের type চেকে 'call'/'tag' না থাকলে পুরনো চেক ফেলে নতুনটি বসাই
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%tag%'
  ) then
    for c in select conname
             from pg_constraint
             where conrelid = 'public.notifications'::regclass
               and contype = 'c'
               and pg_get_constraintdef(oid) ilike '%type%' loop
      execute format('alter table public.notifications drop constraint %I', c);
    end loop;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'share', 'call', 'tag'));
  end if;
end $$;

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
create index if not exists idx_comments_parent     on public.comments (parent_id);
create index if not exists idx_comment_likes_comment on public.comment_likes (comment_id);
create index if not exists idx_comment_likes_user    on public.comment_likes (user_id);
create index if not exists idx_posts_shared        on public.posts (shared_post_id);
create index if not exists idx_stories_created     on public.stories (created_at desc);
create index if not exists idx_stories_user        on public.stories (user_id, created_at desc);
create index if not exists idx_story_views_viewer  on public.story_views (viewer_id);
create index if not exists idx_reports_reporter    on public.reports (reporter_id, created_at desc);
create index if not exists idx_reports_post        on public.reports (post_id);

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
  v_dob      date;
  v_gender   text;
begin
  v_name := coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(new.email, '@', 1));
  v_username := lower(coalesce(nullif(new.raw_user_meta_data ->> 'username', ''),
                               'user_' || substr(replace(new.id::text, '-', ''), 1, 8)));
  -- username দ্বন্দ্ব এড়াতে প্রয়োজনে প্রত্যয় যোগ
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := v_username || '_' || substr(replace(new.id::text, '-', ''), 1, 4);
  end if;
  v_gender := nullif(new.raw_user_meta_data ->> 'gender', '');
  begin
    v_dob := nullif(new.raw_user_meta_data ->> 'dob', '')::date;
  exception when others then
    v_dob := null;
  end;
  insert into public.profiles (id, name, username, dob, gender)
  values (new.id, v_name, v_username, v_dob, v_gender)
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
alter table public.comment_likes enable row level security;
alter table public.follows      enable row level security;
alter table public.notifications enable row level security;
alter table public.messages     enable row level security;
alter table public.friend_requests enable row level security;
alter table public.saves        enable row level security;
alter table public.blocks       enable row level security;
alter table public.stories      enable row level security;
alter table public.story_views  enable row level security;
alter table public.reports      enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes   enable row level security;
alter table public.groups       enable row level security;
alter table public.group_members enable row level security;

-- এই অ্যাপের টেবিলগুলোতে পুরনো পলিসি থাকলে ফেলে দিয়ে নতুন করে বানাই (idempotent)
do $$
declare t text;
begin
  for t in select policyname || '|' || tablename
           from pg_policies
           where schemaname = 'public'
             and tablename in ('profiles','posts','likes','comments','comment_likes',
                               'follows','notifications','messages',
                               'friend_requests','saves','blocks',
                               'stories','story_views','reports',
                               'poll_options','poll_votes',
                               'groups','group_members') loop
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

-- লাইক: সবাই দেখতে পারে; দেওয়া/বদলানো/তোলা শুধু নিজের নামে
create policy "likes_select_all"   on public.likes for select using (true);
create policy "likes_insert_own"   on public.likes for insert with check (auth.uid() = user_id);
create policy "likes_update_own"   on public.likes for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "likes_delete_own"   on public.likes for delete using (auth.uid() = user_id);

-- মন্তব্য: সবাই পড়তে পারে; লেখা নিজের নামে; এডিট শুধু নিজের;
-- মোছা নিজের কমেন্ট অথবা নিজের পোস্টের কমেন্ট (পোস্টের মালিক)
create policy "comments_select_all"   on public.comments for select using (true);
create policy "comments_insert_own"   on public.comments for insert with check (auth.uid() = user_id);
create policy "comments_update_own"   on public.comments for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "comments_delete_own_or_post_author" on public.comments for delete
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.posts p
      where p.id = public.comments.post_id and p.user_id = auth.uid()
    )
  );

-- কমেন্ট-লাইক: সবাই দেখতে পারে; দেওয়া/বদলানো/তোলা শুধু নিজের নামে
create policy "comment_likes_select_all"   on public.comment_likes for select using (true);
create policy "comment_likes_insert_own"   on public.comment_likes for insert with check (auth.uid() = user_id);
create policy "comment_likes_update_own"   on public.comment_likes for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "comment_likes_delete_own"   on public.comment_likes for delete using (auth.uid() = user_id);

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

-- স্টোরি: শুধু শেষ ২৪ ঘণ্টার স্টোরি পড়া যায়; দেওয়া/মোছা শুধু নিজের
create policy "stories_select_recent" on public.stories for select
  using (created_at > now() - interval '24 hours');
create policy "stories_insert_own"    on public.stories for insert with check (auth.uid() = user_id);
create policy "stories_delete_own"    on public.stories for delete using (auth.uid() = user_id);

-- স্টোরি-ভিউ: নিজের দেখা সারি, অথবা নিজের স্টোরির দর্শক তালিকা; লেখা শুধু নিজের নামে
create policy "story_views_select_own_or_owner" on public.story_views for select
  using (
    auth.uid() = viewer_id
    or exists (
      select 1 from public.stories s
      where s.id = public.story_views.story_id and s.user_id = auth.uid()
    )
  );
create policy "story_views_insert_own" on public.story_views for insert
  with check (auth.uid() = viewer_id);

-- রিপোর্ট: শুধু নিজের নামে পাঠানো যায়, নিজের পাঠানোই দেখা যায়
create policy "reports_insert_own" on public.reports for insert with check (auth.uid() = reporter_id);
create policy "reports_select_own" on public.reports for select using (auth.uid() = reporter_id);

-- পোলের অপশন: সবাই পড়তে পারে; লেখা/মোছা শুধু পোস্টের মালিক
create policy "poll_options_select_all" on public.poll_options for select using (true);
create policy "poll_options_insert_post_author" on public.poll_options for insert
  with check (exists (
    select 1 from public.posts p where p.id = post_id and p.user_id = auth.uid()
  ));
create policy "poll_options_delete_post_author" on public.poll_options for delete
  using (exists (
    select 1 from public.posts p where p.id = post_id and p.user_id = auth.uid()
  ));

-- পোলের ভোট: সবাই দেখতে পারে; দেওয়া/বদলানো/তোলা শুধু নিজের নামে
create policy "poll_votes_select_all" on public.poll_votes for select using (true);
create policy "poll_votes_insert_own" on public.poll_votes for insert with check (auth.uid() = user_id);
create policy "poll_votes_update_own" on public.poll_votes for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "poll_votes_delete_own" on public.poll_votes for delete using (auth.uid() = user_id);

-- গ্রুপ: সবাই দেখতে পারে; তৈরি শুধু নিজের নামে; বদল/মোছা শুধু নির্মাতা
create policy "groups_select_all" on public.groups for select using (true);
create policy "groups_insert_own" on public.groups for insert with check (auth.uid() = created_by);
create policy "groups_update_owner" on public.groups for update using (auth.uid() = created_by) with check (auth.uid() = created_by);
create policy "groups_delete_owner" on public.groups for delete using (auth.uid() = created_by);

-- গ্রুপের সদস্য: সবাই দেখতে পারে; যোগ/ছাড়া শুধু নিজের নামে
-- (v9: অ্যাডমিন অন্য সদস্যও যোগ করতে পারে — group_members_insert_own_or_admin)
-- (v10: অ্যাডমিন অন্য সদস্যও সরাতে পারে — group_members_delete_own_or_admin)
create policy "group_members_select_all" on public.group_members for select using (true);
create policy "group_members_insert_own_or_admin" on public.group_members for insert with check (
  auth.uid() = user_id
  or exists (
    select 1 from public.group_members gm
    where gm.group_id = group_members.group_id
      and gm.user_id = auth.uid()
      and gm.role = 'admin'
  )
);
create policy "group_members_delete_own_or_admin" on public.group_members for delete using (
  auth.uid() = user_id
  or exists (
    select 1 from public.group_members gm
    where gm.group_id = group_members.group_id
      and gm.user_id = auth.uid()
      and gm.role = 'admin'
  )
);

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
