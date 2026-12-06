-- ============================================================================
-- DigitalSheba migration v25 — groups completion (batch-2 item 15, v8.6).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- (1) groups.privacy ('public'/'private', default 'public' — existing groups
--     stay public, so nobody is locked out of a group they already joined)
--     + groups.rules (free text, shown on the group page, editable by admins).
-- (2) group_join_requests: a private group is joined only after an admin
--     approves; the request row is deleted on approve/decline/cancel.
-- (3) group_members insert policy: self-join only into a PUBLIC group, or
--     by the group's creator (the creator's initial admin row for a private
--     group); admin-add of other users is unchanged.
-- (4) groups update policy: creator OR a group admin may edit the group
--     (name/description/privacy/rules) — delete stays creator-only.
-- (5) notifications + notification_preferences type checks gain
--     'group_request' (request to admins / approval to the requester).
-- Additive-only except the two policy replacements (same names, wider
-- checks); no old data is changed and no table/column is dropped.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- ১) গ্রুপে গোপনীয়তা + নিয়ম
-- ----------------------------------------------------------------------------
alter table public.groups
  add column if not exists privacy text not null default 'public'
    constraint groups_privacy_check check (privacy in ('public', 'private'));
alter table public.groups
  add column if not exists rules text not null default '';

-- ----------------------------------------------------------------------------
-- ২) যোগদানের অনুরোধ: একজন ব্যবহারকারী একটি গ্রুপে একবারই অনুরোধ করতে পারে
-- ----------------------------------------------------------------------------
create table if not exists public.group_join_requests (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint group_join_requests_one_per_user unique (group_id, user_id)
);
create index if not exists group_join_requests_group_id_idx
  on public.group_join_requests (group_id);
create index if not exists group_join_requests_user_id_idx
  on public.group_join_requests (user_id);

alter table public.group_join_requests enable row level security;

-- অনুরোধ দেখতে পারে: অনুরোধকারী নিজে, গ্রুপের অ্যাডমিন, বা নির্মাতা
drop policy if exists "group_join_requests_select_requester_or_admin"
  on public.group_join_requests;
create policy "group_join_requests_select_requester_or_admin"
  on public.group_join_requests for select using (
    auth.uid() = user_id
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = group_join_requests.group_id
        and gm.user_id = auth.uid() and gm.role = 'admin'
    )
    or exists (
      select 1 from public.groups g
      where g.id = group_join_requests.group_id
        and g.created_by = auth.uid()
    )
  );

-- অনুরোধ পাঠায় শুধু নিজের নামে
drop policy if exists "group_join_requests_insert_own"
  on public.group_join_requests;
create policy "group_join_requests_insert_own"
  on public.group_join_requests for insert with check (auth.uid() = user_id);

-- অনুরোধ মোছে: নিজে (বাতিল) বা গ্রুপের অ্যাডমিন/নির্মাতা (গ্রহণ/প্রত্যাখ্যান)
drop policy if exists "group_join_requests_delete_own_or_admin"
  on public.group_join_requests;
create policy "group_join_requests_delete_own_or_admin"
  on public.group_join_requests for delete using (
    auth.uid() = user_id
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = group_join_requests.group_id
        and gm.user_id = auth.uid() and gm.role = 'admin'
    )
    or exists (
      select 1 from public.groups g
      where g.id = group_join_requests.group_id
        and g.created_by = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- ৩) নিজে যোগদান শুধু সর্বজনীন গ্রুপে (ব্যক্তিগত গ্রুপে অনুরোধই একমাত্র পথ);
--    নির্মাতার নিজের প্রথম অ্যাডমিন-সারি + অ্যাডমিনের যোগ-করা আগের মতোই চলে
-- ----------------------------------------------------------------------------
drop policy if exists "group_members_insert_own_or_admin"
  on public.group_members;
create policy "group_members_insert_own_or_admin"
  on public.group_members for insert with check (
    (
      auth.uid() = user_id
      and exists (
        select 1 from public.groups g
        where g.id = group_members.group_id
          and (g.privacy = 'public' or g.created_by = auth.uid())
      )
    )
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = group_members.group_id
        and gm.user_id = auth.uid() and gm.role = 'admin'
    )
  );

-- ----------------------------------------------------------------------------
-- ৪) গ্রুপ সম্পাদনা: নির্মাতা বা গ্রুপের অ্যাডমিন (নিয়ম/গোপনীয়তা বদলাতে পারে);
--    মোছা আগের মতোই শুধু নির্মাতার (groups_delete_owner অপরিবর্তিত)
-- ----------------------------------------------------------------------------
drop policy if exists "groups_update_owner" on public.groups;
create policy "groups_update_owner_or_admin"
  on public.groups for update using (
    auth.uid() = created_by
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = groups.id
        and gm.user_id = auth.uid() and gm.role = 'admin'
    )
  ) with check (
    auth.uid() = created_by
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = groups.id
        and gm.user_id = auth.uid() and gm.role = 'admin'
    )
  );

-- ----------------------------------------------------------------------------
-- ৫) নোটিফিকেশনে 'group_request' ধরন (v13/v22-এর মতো drop/recreate প্যাটার্ন)
-- ----------------------------------------------------------------------------
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%group_request%'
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
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request'));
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
      and pg_get_constraintdef(oid) not ilike '%group_request%'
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
        'share', 'call', 'tag', 'mention', 'story_reaction', 'group_request'));
  end if;
end $$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'groups'
--   and column_name in ('privacy', 'rules');
--   -- আশা: privacy text default 'public' + rules text default ''
-- select tablename, count(*) from pg_policies
--   where tablename in ('group_join_requests', 'group_members', 'groups')
--   group by tablename;
--   -- আশা: group_join_requests 3, group_members 3 (select/insert/delete),
--   --       groups 4 (select/insert/update/delete)
-- select conname, contype from pg_constraint
--   where conrelid = 'public.group_join_requests'::regclass;
--   -- আশা: pkey + 2 FK + group_join_requests_one_per_user
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--   and conname = 'notifications_type_check';
--   -- আশা: তালিকায় 'group_request' থাকবে
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass
--   and conname = 'notification_preferences_type_check';
--   -- আশা: তালিকায় 'group_request' থাকবে
-- ============================================================================
