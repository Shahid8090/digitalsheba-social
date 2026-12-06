-- DigitalSheba migration v21 — multi-photo posts (batch-2 item 12, v8.3).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- posts.image_url stays the FIRST photo (backward compat: old clients, Explore
-- photo grid, profile/page Photos tabs, shared embeds all keep working).
-- post_images holds every photo of a post, in position order.
-- ============================================================================

create table if not exists public.post_images (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  image_url text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.post_images enable row level security;

-- সবাই পড়তে পারে (posts_select_all-এর মতো — আসল visibility ক্লায়েন্টে
-- canViewPost দিয়ে মেলানো হয়, যেমনটা পোস্টের ক্ষেত্রেও হয়)
drop policy if exists "post_images_select_all" on public.post_images;
create policy "post_images_select_all" on public.post_images
  for select using (true);

-- যোগ করা শুধু নিজের পোস্টে
drop policy if exists "post_images_insert_own" on public.post_images;
create policy "post_images_insert_own" on public.post_images
  for insert with check (
    exists (select 1 from public.posts p
            where p.id = post_images.post_id and p.user_id = auth.uid())
  );

-- মোছা শুধু নিজের পোস্ট থেকে
drop policy if exists "post_images_delete_own" on public.post_images;
create policy "post_images_delete_own" on public.post_images
  for delete using (
    exists (select 1 from public.posts p
            where p.id = post_images.post_id and p.user_id = auth.uid())
  );

create index if not exists post_images_post_idx
  on public.post_images (post_id, position);

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies
--   where tablename = 'post_images' group by tablename;
--   -- আশা: post_images 3
-- select conname, contype from pg_constraint
--   where conrelid = 'public.post_images'::regclass;
--   -- আশা: post_images_pkey + FK (post_images_post_id_fkey)
-- select indexname from pg_indexes
--   where tablename = 'post_images';
--   -- আশা: post_images_post_idx
-- ============================================================================
