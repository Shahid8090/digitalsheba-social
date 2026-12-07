-- ============================================================================
-- DigitalSheba Social — migration v28
-- যাচাইকৃত ব্যাজের অনুরোধ (batch-3 item 3, v8.10): ব্যবহারকারী অনুরোধ
-- পাঠায়, অ্যাডমিন অনুমোদন/প্রত্যাখ্যান করে, সিদ্ধান্তের নোটিফিকেশন যায়।
-- শুধু যোগ-ধর্মী; কোনো পুরনো ডেটা বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) যাচাইয়ের অনুরোধ — একজন ব্যবহারকারীর একটিই pending অনুরোধ থাকতে পারে
create table if not exists public.verification_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  note        text not null default ''
              check (char_length(note) <= 300),
  status      text not null default 'pending'
              check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid references public.profiles (id) on delete set null
);
create index if not exists idx_verif_req_user   on public.verification_requests (user_id);
create index if not exists idx_verif_req_status on public.verification_requests (status, created_at desc);
-- একই ব্যবহারকারীর দুটি pending অনুরোধ নয় (DB-স্তরে)
create unique index if not exists idx_verif_req_one_pending
  on public.verification_requests (user_id) where status = 'pending';

alter table public.verification_requests enable row level security;

-- নিজের অনুরোধ দেখা + অ্যাডমিন সব দেখে
create policy "verification_requests_select_own_admin" on public.verification_requests for select
  using (auth.uid() = user_id or public.is_admin(auth.uid()));
-- নিজের অনুরোধ নিজেই পাঠায়
create policy "verification_requests_insert_own" on public.verification_requests for insert
  with check (auth.uid() = user_id);
-- নিজের pending অনুরোধ নিজেই বাতিল (মুছে) করতে পারে
create policy "verification_requests_delete_own" on public.verification_requests for delete
  using (auth.uid() = user_id and status = 'pending');
-- সিদ্ধান্ত (status/decided_at/decided_by) শুধু অ্যাডমিন বদলায়
create policy "verification_requests_update_admin" on public.verification_requests for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- ২) নোটিফিকেশনে 'verification' ধরন (v13/v22/v25/v27-এর মতো drop/recreate)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%verification%'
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
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept',
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request',
        'follow_request', 'verification'));
  end if;
end $$;

do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notification_preferences'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%verification%'
  ) then
    for c in select conname
             from pg_constraint
             where conrelid = 'public.notification_preferences'::regclass
               and contype = 'c'
               and pg_get_constraintdef(oid) ilike '%type%' loop
      execute format('alter table public.notification_preferences drop constraint %I', c);
    end loop;
    alter table public.notification_preferences
      add constraint notification_preferences_type_check
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept',
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request',
        'follow_request', 'verification'));
  end if;
end $$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'verification_requests';
--   -- আশা: id, user_id, note, status, created_at, decided_at, decided_by
-- select tablename, count(*) from pg_policies
--   where tablename = 'verification_requests' group by tablename;
--   -- আশা: 4 (select/insert/delete/update)
-- select indexname from pg_indexes
--   where tablename = 'verification_requests' and indexname = 'idx_verif_req_one_pending';
--   -- আশা: 1 সারি
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--   and conname = 'notifications_type_check';
--   -- আশা: তালিকায় 'verification' থাকবে
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass
--   and conname = 'notification_preferences_type_check';
--   -- আশা: তালিকায় 'verification' থাকবে
-- ============================================================================
