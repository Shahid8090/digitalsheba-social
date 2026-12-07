-- DigitalSheba migration v34 — Story highlights (batch-3 item 10, v8.17).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- (1) highlights — a named collection of the owner's stories, shown as
--     bubbles on the profile (Facebook-style). Title 1–30 chars.
-- (2) highlight_items — one row per story in a highlight. The story's
--     image_url + audience + created_at are SNAPSHOTTED here at add time,
--     so a highlight keeps playing even after the story expires (24h) or
--     the owner deletes the story itself (story_id then goes NULL via
--     ON DELETE SET NULL, the snapshot image stays).
-- (3) cleanup_expired_stories() is updated to SKIP stories that are in a
--     highlight — otherwise the v22 cleanup would delete the story row
--     AND its storage file, breaking the highlight. Highlighted stories
--     stay in the stories table (invisible to loadStories' 24h filter)
--     until the owner removes them from every highlight.
-- (4) RLS mirrors the posts pattern (v27/v30): anyone may read a public
--     owner's highlights, a private owner's highlights only followers /
--     admins; writes are owner-only (delete: owner or admin). Blocks and
--     per-item story audience (only_me / friends) are gated client-side
--     by canViewHighlight/canViewHighlightItem, same as canViewStory.
-- ============================================================================

create table if not exists public.highlights (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 30),
  cover_url  text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists highlights_user_idx
  on public.highlights (user_id, created_at);

create table if not exists public.highlight_items (
  id               uuid primary key default gen_random_uuid(),
  highlight_id     uuid not null references public.highlights (id) on delete cascade,
  story_id         uuid references public.stories (id) on delete set null,
  image_url        text not null,
  audience         text not null default 'friends'
                   check (audience in ('public', 'friends', 'only_me')),
  story_created_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  constraint highlight_items_one_story unique (highlight_id, story_id)
);

create index if not exists highlight_items_highlight_idx
  on public.highlight_items (highlight_id, created_at);

alter table public.highlights enable row level security;
alter table public.highlight_items enable row level security;

-- হাইলাইট পড়া: নিজের, অ্যাডমিনের, অথবা মালিক পাবলিক / আমি ফলোয়ার
drop policy if exists "highlights_select_visible" on public.highlights;
create policy "highlights_select_visible" on public.highlights for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or (
    not exists (
      select 1 from public.profiles p
      where p.id = highlights.user_id and coalesce(p.is_private, false)
    )
    or exists (
      select 1 from public.follows f
      where f.follower_id = auth.uid() and f.following_id = highlights.user_id
    )
  )
);

drop policy if exists "highlights_insert_own" on public.highlights;
create policy "highlights_insert_own" on public.highlights
  for insert with check (auth.uid() = user_id);

drop policy if exists "highlights_update_own" on public.highlights;
create policy "highlights_update_own" on public.highlights
  for update using (auth.uid() = user_id);

drop policy if exists "highlights_delete_own_or_admin" on public.highlights;
create policy "highlights_delete_own_or_admin" on public.highlights
  for delete using (auth.uid() = user_id or public.is_admin(auth.uid()));

-- আইটেম পড়া: মা হাইলাইটটি দেখা যায় এমন হলেই
drop policy if exists "highlight_items_select_visible" on public.highlight_items;
create policy "highlight_items_select_visible" on public.highlight_items for select using (
  exists (
    select 1 from public.highlights h
    where h.id = highlight_items.highlight_id
      and (
        auth.uid() = h.user_id
        or public.is_admin(auth.uid())
        or (
          not exists (
            select 1 from public.profiles p
            where p.id = h.user_id and coalesce(p.is_private, false)
          )
          or exists (
            select 1 from public.follows f
            where f.follower_id = auth.uid() and f.following_id = h.user_id
          )
        )
      )
  )
);

drop policy if exists "highlight_items_insert_own" on public.highlight_items;
create policy "highlight_items_insert_own" on public.highlight_items for insert with check (
  exists (
    select 1 from public.highlights h
    where h.id = highlight_items.highlight_id and h.user_id = auth.uid()
  )
);

drop policy if exists "highlight_items_delete_own" on public.highlight_items;
create policy "highlight_items_delete_own" on public.highlight_items for delete using (
  exists (
    select 1 from public.highlights h
    where h.id = highlight_items.highlight_id and h.user_id = auth.uid()
  )
);

-- (3) মেয়াদোত্তীর্ণ স্টোরি পরিষ্কার — হাইলাইটে থাকা স্টোরি বাদ দিয়ে
--     (v22-এর ফাংশনটি এখানে বদলে দেওয়া হলো; pg_cron শিডিউল অপরিবর্তিত)
create or replace function public.cleanup_expired_stories()
returns integer
language plpgsql
security definer
as $$
declare
  n int := 0;
  media_path text;
begin
  -- হাইলাইটে থাকা স্টোরির ফাইল মুছি না — হাইলাইটে দেখাতে লাগে
  for media_path in
    select regexp_replace(image_url, '^.*/storage/v1/object/public/media/', '')
    from public.stories
    where created_at <= now() - interval '24 hours'
      and image_url like '%/storage/v1/object/public/media/%'
      and not exists (
        select 1 from public.highlight_items hi where hi.story_id = public.stories.id
      )
  loop
    delete from storage.objects
    where bucket_id = 'media' and name = media_path;
  end loop;
  -- স্টোরি ডিলিট করলে story_views + story_reactions cascade-এ মুছে যায়;
  -- হাইলাইট আইটেমের story_id SET NULL হয়, স্ন্যাপশট ছবি থেকে যায়
  delete from public.stories
  where created_at <= now() - interval '24 hours'
    and not exists (
      select 1 from public.highlight_items hi where hi.story_id = public.stories.id
    );
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'highlights'
--   order by ordinal_position;
--   -- আশা: id, user_id, title, cover_url, created_at, updated_at (6 সারি)
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'highlight_items'
--   order by ordinal_position;
--   -- আশা: id, highlight_id, story_id, image_url, audience,
--   --       story_created_at, created_at (7 সারি)
-- select tablename, count(*) from pg_policies
--   where tablename in ('highlights', 'highlight_items') group by tablename;
--   -- আশা: highlights 4, highlight_items 3
-- select policyname from pg_policies
--   where tablename in ('highlights', 'highlight_items') order by tablename, policyname;
--   -- আশা: highlights_delete_own_or_admin, highlights_insert_own,
--   --       highlights_select_visible, highlights_update_own,
--   --       highlight_items_delete_own, highlight_items_insert_own,
--   --       highlight_items_select_visible (7 সারি)
-- select conname from pg_constraint
--   where conrelid = 'public.highlight_items'::regclass and contype = 'u';
--   -- আশা: highlight_items_one_story
-- select pg_get_functiondef(oid) from pg_proc
--   where proname = 'cleanup_expired_stories';
--   -- আশা: ফাংশন বডিতে highlight_items দুইবার থাকবে
-- select jobname, schedule, active from cron.job
--   where jobname = 'cleanup-expired-stories';
--   -- আশা: 1 row, '0 3 * * *', active — না থাকলে pg_cron অনুপলব্ধ
--   -- (v22-এর মতো; তখন cleanup_expired_stories() হাতে চালাতে হবে)
-- ============================================================================
