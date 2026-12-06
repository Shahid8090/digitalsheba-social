-- ============================================================================
-- DigitalSheba Social — migration v16
-- ইভেন্ট (batch-2 item 7, v7.9): ব্যবহারকারীরা ইভেন্ট তৈরি করে, অন্যরা
-- Going / Interested / Not going জানায়।
-- events: id, created_by (যে তৈরি করেছে), title, description, location,
-- starts_at, ends_at (ঐচ্ছিক), cover_url (ঐচ্ছিক), created_at।
-- event_rsvps: event_id, user_id, status (going/interested/not_going),
-- created_at; unique(event_id, user_id) = একজন এক ইভেন্টে একটাই জবাব;
-- বদলাতে চাইলে একই সারি upsert হয়, আবার ট্যাপ করলে delete।
-- RLS: ইভেন্ট সবাই পড়তে পারে; লেখা/বদল/মোছা শুধু নির্মাতা, আর অ্যাডমিন
-- যেকোনো ইভেন্ট মুছতে পারে (groups/posts-এর is_admin প্যাটার্ন, v11);
-- RSVP সবাই দেখতে পারে, দেওয়া/বদলানো/তোলা শুধু নিজের নামে।
-- শুধু যোগ-ধর্মী (additive): পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid not null references public.profiles (id) on delete cascade,
  title       text not null,
  description text not null default '',
  location    text not null default '',
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  cover_url   text,
  created_at  timestamptz not null default now(),
  constraint events_ends_after_start check (ends_at is null or ends_at > starts_at)
);
create index if not exists events_starts_at_idx on public.events (starts_at);
create index if not exists events_created_by_idx on public.events (created_by);

create table if not exists public.event_rsvps (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  status     text not null
             constraint event_rsvps_status_check
             check (status in ('going', 'interested', 'not_going')),
  created_at timestamptz not null default now(),
  constraint event_rsvps_unique unique (event_id, user_id)
);
create index if not exists event_rsvps_event_id_idx on public.event_rsvps (event_id);
create index if not exists event_rsvps_user_id_idx on public.event_rsvps (user_id);

alter table public.events enable row level security;
alter table public.event_rsvps enable row level security;

drop policy if exists "events_select_all"   on public.events;
drop policy if exists "events_insert_own"   on public.events;
drop policy if exists "events_update_owner" on public.events;
drop policy if exists "events_delete_owner" on public.events;
drop policy if exists "events_delete_admin" on public.events;
drop policy if exists "event_rsvps_select_all" on public.event_rsvps;
drop policy if exists "event_rsvps_insert_own" on public.event_rsvps;
drop policy if exists "event_rsvps_update_own" on public.event_rsvps;
drop policy if exists "event_rsvps_delete_own" on public.event_rsvps;

create policy "events_select_all" on public.events for select using (true);
create policy "events_insert_own" on public.events for insert
  with check (auth.uid() = created_by);
create policy "events_update_owner" on public.events for update
  using (auth.uid() = created_by) with check (auth.uid() = created_by);
create policy "events_delete_owner" on public.events for delete
  using (auth.uid() = created_by);
create policy "events_delete_admin" on public.events for delete
  using (public.is_admin(auth.uid()));

create policy "event_rsvps_select_all" on public.event_rsvps for select using (true);
create policy "event_rsvps_insert_own" on public.event_rsvps for insert
  with check (auth.uid() = user_id);
create policy "event_rsvps_update_own" on public.event_rsvps for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "event_rsvps_delete_own" on public.event_rsvps for delete
  using (auth.uid() = user_id);

-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies where tablename in ('events', 'event_rsvps') group by tablename;
-- প্রত্যাশা: events 5 (select/insert/update/delete_owner/delete_admin), event_rsvps 4 (select/insert/update/delete)।
-- select conname from pg_constraint where conrelid = 'public.events'::regclass;
-- প্রত্যাশা: events_ends_after_start সহ সব কনস্ট্রেইন্ট।
-- select conname from pg_constraint where conrelid = 'public.event_rsvps'::regclass;
-- প্রত্যাশা: event_rsvps_unique, event_rsvps_status_check সহ সব কনস্ট্রেইন্ট।
