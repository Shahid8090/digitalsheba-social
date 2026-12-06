-- ============================================================================
-- DigitalSheba Social — migration v14
-- প্রোফাইল ভিউ (batch-2 item 4, v7.6): কে কার প্রোফাইল দেখল তার রেকর্ড।
-- profile_views: viewer_id (দর্শক), profile_id (যার প্রোফাইল), view_day
-- (UTC তারিখ — একই দর্শক একদিনে একই প্রোফাইল যতবারই দেখুক, একটাই সারি),
-- viewed_at (সর্বশেষ দেখার সময় — upsert-এ আপডেট হয়)।
-- RLS: সারি দেখতে পারে শুধু দর্শক নিজে অথবা প্রোফাইলের মালিক (তাই
-- "Profile viewers" তালিকা শুধু মালিকের কাছেই দৃশ্যমান); লেখা শুধু নিজের
-- নামে, নিজের প্রোফাইলে নয়। শুধু যোগ-ধর্মী (additive): পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.profile_views (
  id          uuid primary key default gen_random_uuid(),
  viewer_id   uuid not null references public.profiles (id) on delete cascade,
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  view_day    date not null default CURRENT_DATE,
  viewed_at   timestamptz not null default now(),
  constraint profile_views_not_self check (viewer_id <> profile_id),
  constraint profile_views_unique_day unique (viewer_id, profile_id, view_day)
);

create index if not exists idx_profile_views_profile
  on public.profile_views (profile_id, viewed_at desc);
create index if not exists idx_profile_views_viewer
  on public.profile_views (viewer_id);

alter table public.profile_views enable row level security;

-- দর্শক তালিকা: শুধু দর্শক নিজে অথবা প্রোফাইলের মালিক দেখতে পারে
create policy "profile_views_select_own_or_owner" on public.profile_views for select
  using (auth.uid() = viewer_id or auth.uid() = profile_id);

-- ভিউ লেখা: শুধু নিজের নামে, নিজের প্রোফাইলে নয়
create policy "profile_views_insert_own" on public.profile_views for insert
  with check (auth.uid() = viewer_id and auth.uid() <> profile_id);

-- একই দিনে আবার দেখলে viewed_at আপডেট (upsert conflict path): শুধু নিজের সারি
create policy "profile_views_update_own" on public.profile_views for update
  using (auth.uid() = viewer_id) with check (auth.uid() = viewer_id);

-- যাচাই (আলাদা query হিসেবে চালান):
-- select count(*) from pg_policies where tablename = 'profile_views';
-- প্রত্যাশা: 3 (select/insert/update)।
-- select conname from pg_constraint where conrelid = 'public.profile_views'::regclass;
-- প্রত্যাশা: profile_views_unique_day, profile_views_not_self সহ সব কনস্ট্রেইন্ট।
