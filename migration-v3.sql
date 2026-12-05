-- ============================================================================
-- DigitalSheba Social — v3 মাইগ্রেশন
-- v2 ডাটাবেসের উপর চালান: Supabase Dashboard → SQL Editor → Run।
-- নিরাপদে একাধিকবার চালানো যায় (idempotent)।
-- নতুন ফ্রেশ সেটআপে এই ফাইল লাগবে না — schema.sql-এ সবই আছে।
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- ১) লাইকে রিঅ্যাকশনের ধরন (like/love/haha/wow/sad/angry)
-- ----------------------------------------------------------------------------
alter table public.likes add column if not exists type text not null default 'like';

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
end $$;

-- রিঅ্যাকশনের ধরন বদলাতে UPDATE পলিসি দরকার (আগে ছিল না)
drop policy if exists "likes_update_own" on public.likes;
create policy "likes_update_own" on public.likes for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ২) কমেন্টের রিঅ্যাকশন — নতুন টেবিল comment_likes
-- ----------------------------------------------------------------------------
create table if not exists public.comment_likes (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  comment_id  uuid not null references public.comments (id) on delete cascade,
  type        text not null default 'like'
              constraint comment_likes_type_check
              check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at  timestamptz not null default now(),
  primary key (user_id, comment_id)
);

create index if not exists idx_comment_likes_comment on public.comment_likes (comment_id);
create index if not exists idx_comment_likes_user    on public.comment_likes (user_id);

-- ----------------------------------------------------------------------------
-- ৩) কমেন্ট: রিপ্লাই (parent_id) ও এডিট চিহ্ন (is_edited)
-- ----------------------------------------------------------------------------
alter table public.comments add column if not exists parent_id uuid references public.comments (id) on delete cascade;
alter table public.comments add column if not exists is_edited boolean not null default false;

create index if not exists idx_comments_parent on public.comments (parent_id);

-- কমেন্ট এডিট করতে UPDATE পলিসি (শুধু নিজের কমেন্ট)
drop policy if exists "comments_update_own" on public.comments;
create policy "comments_update_own" on public.comments for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- কমেন্ট মোছা: নিজের কমেন্ট, অথবা নিজের পোস্টের যেকোনো কমেন্ট (পোস্টের মালিক)
drop policy if exists "comments_delete_own" on public.comments;
drop policy if exists "comments_delete_own_or_post_author" on public.comments;
create policy "comments_delete_own_or_post_author" on public.comments for delete
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.posts p
      where p.id = public.comments.post_id and p.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- ৪) পোস্ট: দর্শক-পরিসর (visibility), শেয়ার/রিপোস্ট (shared_post_id), এডিট চিহ্ন
-- ----------------------------------------------------------------------------
alter table public.posts add column if not exists visibility text not null default 'public';
alter table public.posts add column if not exists shared_post_id uuid references public.posts (id) on delete set null;
alter table public.posts add column if not exists is_edited boolean not null default false;

do $$
begin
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

create index if not exists idx_posts_shared on public.posts (shared_post_id);

-- ----------------------------------------------------------------------------
-- ৫) মেসেজে ছবি
-- ----------------------------------------------------------------------------
alter table public.messages add column if not exists image_url text;

-- ----------------------------------------------------------------------------
-- ৬) স্টোরি (২৪ ঘণ্টা) ও স্টোরি-ভিউ
-- ----------------------------------------------------------------------------
create table if not exists public.stories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  image_url   text not null,
  created_at  timestamptz not null default now()
);

create index if not exists idx_stories_created on public.stories (created_at desc);
create index if not exists idx_stories_user    on public.stories (user_id, created_at desc);

create table if not exists public.story_views (
  story_id    uuid not null references public.stories (id) on delete cascade,
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

create index if not exists idx_story_views_viewer on public.story_views (viewer_id);

-- ----------------------------------------------------------------------------
-- ৭) রিপোর্ট (পোস্ট রিপোর্ট করা)
-- ----------------------------------------------------------------------------
create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  post_id     uuid not null references public.posts (id) on delete cascade,
  reason      text not null,
  created_at  timestamptz not null default now()
);

create index if not exists idx_reports_reporter on public.reports (reporter_id, created_at desc);
create index if not exists idx_reports_post     on public.reports (post_id);

-- ----------------------------------------------------------------------------
-- ৮) প্রোফাইলে জন্মতারিখ ও লিঙ্গ
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists dob    date;
alter table public.profiles add column if not exists gender text;

-- ----------------------------------------------------------------------------
-- ৯) নোটিফিকেশন: detail কলাম + type-এ 'share' যোগ
--    পুরনো চেক কনস্ট্রেইন্ট (যেটির সংজ্ঞায় 'type' আছে) খুঁজে ফেলে দিয়ে নতুনটি বসাই
-- ----------------------------------------------------------------------------
alter table public.notifications add column if not exists detail text;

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
  check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'share'));

-- ----------------------------------------------------------------------------
-- ১০) Row Level Security — নতুন টেবিলসমূহ
-- ----------------------------------------------------------------------------
alter table public.comment_likes enable row level security;
alter table public.stories       enable row level security;
alter table public.story_views   enable row level security;
alter table public.reports       enable row level security;

-- পুরনো পলিসি থাকলে ফেলে দিয়ে নতুন করে বানাই (idempotent)
do $$
declare t text;
begin
  for t in select policyname || '|' || tablename
           from pg_policies
           where schemaname = 'public'
             and tablename in ('comment_likes', 'stories', 'story_views', 'reports') loop
    execute format('drop policy if exists %I on public.%I',
                   split_part(t, '|', 1), split_part(t, '|', 2));
  end loop;
end $$;

-- কমেন্ট-লাইক: সবাই দেখতে পারে; দেওয়া/বদলানো/তোলা শুধু নিজের নামে
create policy "comment_likes_select_all"   on public.comment_likes for select using (true);
create policy "comment_likes_insert_own"   on public.comment_likes for insert with check (auth.uid() = user_id);
create policy "comment_likes_update_own"   on public.comment_likes for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "comment_likes_delete_own"   on public.comment_likes for delete using (auth.uid() = user_id);

-- স্টোরি: শুধু শেষ ২৪ ঘণ্টার স্টোরি পড়া যায়; দেওয়া/মোছা শুধু নিজের
create policy "stories_select_recent" on public.stories for select
  using (created_at > now() - interval '24 hours');
create policy "stories_insert_own"    on public.stories for insert with check (auth.uid() = user_id);
create policy "stories_delete_own"    on public.stories for delete using (auth.uid() = user_id);

-- স্টোরি-ভিউ: নিজের দেখা সারি, অথবা নিজের স্টোরির দর্শক তালিকা পড়া যায়; লেখা শুধু নিজের নামে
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

-- রিপোর্ট: শুধু নিজে নিজের নামে পাঠানো যায়, আর নিজের পাঠানোই দেখা যায়
create policy "reports_insert_own" on public.reports for insert with check (auth.uid() = reporter_id);
create policy "reports_select_own" on public.reports for select using (auth.uid() = reporter_id);

-- ----------------------------------------------------------------------------
-- ১১) সাইনআপ ট্রিগার — dob ও gender-ও metadata থেকে প্রোফাইলে কপি হয়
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

-- ============================================================================
-- শেষ।
-- ============================================================================
