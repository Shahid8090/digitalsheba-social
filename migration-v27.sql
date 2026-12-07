-- ============================================================================
-- DigitalSheba Social — migration v27
-- ব্যক্তিগত অ্যাকাউন্ট (batch-3 item 2, v8.9): প্রোফাইল লক, ফলো অনুরোধ,
-- ব্যক্তিগত অ্যাকাউন্টের পোস্ট RLS-এ লুকানো।
-- শুধু যোগ-ধর্মী + দুটি পলিসি বদল (posts_select_all, follows_insert_own)।
-- কোনো পুরনো ডেটা বদলায় না; বর্তমান ফলোয়াররা ফলোয়ারই থাকে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) প্রোফাইলে ব্যক্তিগত পতাকা (ডিফল্ট সর্বজনীন — কারও অ্যাকাউন্ট
--    নিজে থেকে লক হয় না)
alter table public.profiles
  add column if not exists is_private boolean not null default false;

-- ২) ফলো অনুরোধ — ব্যক্তিগত অ্যাকাউন্টে ফলো করতে হলে মালিকের অনুমোদন লাগে
create table if not exists public.follow_requests (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  target_id    uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending'
               check (status in ('pending', 'approved')),
  created_at   timestamptz not null default now(),
  constraint follow_requests_no_self check (requester_id <> target_id),
  constraint follow_requests_one_per_pair unique (requester_id, target_id)
);
create index if not exists idx_follow_req_requester on public.follow_requests (requester_id);
create index if not exists idx_follow_req_target    on public.follow_requests (target_id);

alter table public.follow_requests enable row level security;

create policy "follow_requests_select_party" on public.follow_requests for select
  using (auth.uid() = requester_id or auth.uid() = target_id);
create policy "follow_requests_insert_own" on public.follow_requests for insert
  with check (auth.uid() = requester_id);
-- অনুরোধ বাতিল (অনুরোধকারী) বা প্রত্যাখ্যান (লক্ষ্য) — দুই পক্ষই মুছতে পারে
create policy "follow_requests_delete_party" on public.follow_requests for delete
  using (auth.uid() = requester_id or auth.uid() = target_id);

-- ৩) অনুমোদন — মালিকের এক কলেই ফলো সারি বসে + অনুরোধ approved হয়।
--    SECURITY DEFINER রাখা জরুরি: follows-এ ঢোকানো সারির follower_id
--    অনুরোধকারী (মালিক নয়), তাই মালিকের নিজের RLS দিয়ে ঢোকানো যায় না।
create or replace function public.approve_follow_request(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.follow_requests%rowtype;
begin
  select * into r from public.follow_requests where id = p_request_id;
  if not found then
    return false;
  end if;
  -- শুধু লক্ষ্য (যার অ্যাকাউন্ট) অনুমোদন করতে পারে, আর শুধু pending সারি
  if r.target_id <> auth.uid() or r.status <> 'pending' then
    return false;
  end if;
  insert into public.follows (follower_id, following_id)
    values (r.requester_id, r.target_id)
    on conflict do nothing;
  update public.follow_requests set status = 'approved' where id = p_request_id;
  return true;
end;
$$;

-- ৪) follows-এ ঢোকানো: ব্যক্তিগত অ্যাকাউন্টে শুধু অনুমোদিত অনুরোধে
--    বা গৃহীত বন্ধুত্বের অনুরোধে ফলো করা যায় (সরাসরি API-ঢোকানোও আটকায়)।
--    friend_requests-এর সারি পক্ষের (party) RLS-এ দেখা যায়, তাই চেকটি চলে।
drop policy if exists "follows_insert_own" on public.follows;
create policy "follows_insert_own" on public.follows for insert
  with check (
    auth.uid() = follower_id
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = following_id and coalesce(p.is_private, false)
      )
      or exists (
        select 1 from public.follow_requests fr
        where fr.requester_id = follower_id
          and fr.target_id = following_id
          and fr.status = 'approved'
      )
      or exists (
        select 1 from public.friend_requests fr2
        where fr2.status = 'accepted'
          and ((fr2.sender_id = follower_id and fr2.receiver_id = following_id)
            or (fr2.sender_id = following_id and fr2.receiver_id = follower_id))
      )
    )
  );

-- ৫) পোস্ট পড়া: ব্যক্তিগত অ্যাকাউন্টের ব্যক্তিগত পোস্ট শুধু ফলোয়ার/
--    মালিক/অ্যাডমিন দেখে। পেজের পোস্ট সবার; গ্রুপের পোস্ট — সর্বজনীন
--    গ্রুপে সবার, ব্যক্তিগত গ্রুপে শুধু সদস্যদের (লেখক ব্যক্তিগত হলেও)।
drop policy if exists "posts_select_all" on public.posts;
create policy "posts_select_all" on public.posts for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or page_id is not null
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
);

-- ৬) নোটিফিকেশনে 'follow_request' ধরন (v13/v22/v25-এর মতো drop/recreate)
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%follow_request%'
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
        'follow_request'));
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
      and pg_get_constraintdef(oid) not ilike '%follow_request%'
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
        'follow_request'));
  end if;
end $$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'profiles'
--   and column_name = 'is_private';
--   -- আশা: boolean, default false
-- select tablename, count(*) from pg_policies
--   where tablename in ('follow_requests', 'follows', 'posts')
--   group by tablename;
--   -- আশা: follow_requests 3 (select/insert/delete),
--   --       follows 2 (select/delete + নতুন insert),
--   --       posts 6 (select/insert/update/delete/delete_admin/delete_page_admin)
-- select conname, contype from pg_constraint
--   where conrelid = 'public.follow_requests'::regclass;
--   -- আশা: pkey + 2 FK + no_self + one_per_pair + status চেক
-- select proname, prosecdef from pg_proc
--   where proname = 'approve_follow_request';
--   -- আশা: 1 সারি, prosecdef = true (SECURITY DEFINER)
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--   and conname = 'notifications_type_check';
--   -- আশা: তালিকায় 'follow_request' থাকবে
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notification_preferences'::regclass
--   and conname = 'notification_preferences_type_check';
--   -- আশা: তালিকায় 'follow_request' থাকবে
-- select pg_get_policydef(oid) from pg_policy
--   where polname = 'posts_select_all';
--   -- আশা: is_private / follows / groups.privacy / group_members শর্ত থাকবে
-- ============================================================================
