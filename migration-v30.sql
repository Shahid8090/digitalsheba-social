-- ============================================================================
-- DigitalSheba Social — migration v30
-- পোস্ট ড্রাফট + নির্ধারিত (scheduled) পোস্ট (batch-3 item 5, v8.12):
-- কম্পোজার থেকে "Save draft" (ড্রাফট সংরক্ষণ) ও "Schedule" (পরে প্রকাশ)।
-- কোনো ক্রন সার্ভার নেই — দৃশ্যমানতা query-time ভিত্তিতে: নির্ধারিত পোস্ট
-- তার সময় না আসা পর্যন্ত কারো ফিড/প্রোফাইলে আসে না; সময় এলে আপনা-আপনি
-- দেখা যায় (created_at = scheduled_at রাখা হয়, তাই সাজানো ঠিক থাকে)।
-- শুধু যোগ-ধর্মী; কোনো পুরনো ডেটা বদলায় না (সব পুরনো পোস্ট status='published')।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) নির্ধারিত পোস্ট — posts-এ status + scheduled_at
alter table public.posts
  add column if not exists status text not null default 'published'
    check (status in ('published', 'scheduled'));
alter table public.posts
  add column if not exists scheduled_at timestamptz;

-- লেখকের নিজের নির্ধারিত পোস্ট দ্রুত খুঁজতে আংশিক ইনডেক্স
create index if not exists idx_posts_scheduled
  on public.posts (user_id, scheduled_at) where status = 'scheduled';

-- ২) পোস্ট পড়া: সময় না আসা নির্ধারিত পোস্ট শুধু লেখক/অ্যাডমিন দেখে।
--    v27-এর posts_select_all-এর একই কাঠামো — শুধু লেখক/অ্যাডমিন শাখার
--    বাইরের সব শাখায় "প্রকাশিত অথবা সময় পার হয়েছে" শর্ত জোড়া হলো।
drop policy if exists "posts_select_all" on public.posts;
create policy "posts_select_all" on public.posts for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or (
    (coalesce(status, 'published') = 'published' or scheduled_at <= now())
    and (
      page_id is not null
      or (
        group_id is not null
        and (
          exists (
            select 1 from public.groups g
            where g.id = posts.group_id and coalesce(g.privacy, 'public') <> 'private'
          )
          or exists (
            select 1 from public.group_members gm
            where gm.group_id = posts.group_id and gm.user_id = auth.uid()
          )
        )
      )
      or (
        group_id is null and page_id is null
        and (
          not exists (
            select 1 from public.profiles p
            where p.id = posts.user_id and coalesce(p.is_private, false)
          )
          or exists (
            select 1 from public.follows f
            where f.follower_id = auth.uid() and f.following_id = posts.user_id
          )
        )
      )
    )
  )
);

-- ৩) ড্রাফট — শুধু লেখকের নিজের; মিডিয়া ড্রাফট সংরক্ষণের সময়ই আপলোড
--    হয় (URL এখানে থাকে), তাই File অবজেক্ট ধরে রাখতে হয় না।
create table if not exists public.post_drafts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  content      text not null default '',
  image_urls   text[] not null default '{}',
  video_url    text,
  visibility   text not null default 'public'
               check (visibility in ('public', 'friends', 'only_me')),
  tagged       uuid[] not null default '{}',
  location     text,
  feeling      text,
  bg_color     text,
  is_poll      boolean not null default false,
  poll_options jsonb not null default '[]',
  group_id     uuid references public.groups (id) on delete cascade,
  page_id      uuid references public.pages (id) on delete cascade,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_post_drafts_user on public.post_drafts (user_id, updated_at desc);

alter table public.post_drafts enable row level security;

create policy "post_drafts_select_own" on public.post_drafts for select
  using (auth.uid() = user_id);
create policy "post_drafts_insert_own" on public.post_drafts for insert
  with check (auth.uid() = user_id);
create policy "post_drafts_update_own" on public.post_drafts for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "post_drafts_delete_own" on public.post_drafts for delete
  using (auth.uid() = user_id);

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'posts'
--   and column_name in ('status', 'scheduled_at');
--   -- আশা: 2 সারি (status text, scheduled_at timestamptz)
-- select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'post_drafts';
--   -- আশা: 16 কলাম
-- select polname from pg_policies
--   where tablename = 'post_drafts';
--   -- আশা: 4 সারি (select/insert/update/delete _own)
-- select polname, qual from pg_policies
--   where tablename = 'posts' and polname = 'posts_select_all';
--   -- আশা: 1 সারি; qual-এ scheduled_at <= now() থাকবে
-- select indexname from pg_indexes
--   where tablename = 'posts' and indexname = 'idx_posts_scheduled';
--   -- আশা: 1 সারি
-- ============================================================================
