-- ============================================================================
-- DigitalSheba Social — migration v60 (batch-4 Phase 3 P1)
-- ১) Account deactivation (temporary, reversible on login):
--    profiles.deactivated_at — নিজে সেট/মুছতে পারে শুধু মালিক নিজে
--    (অ্যাডমিনও অন্যেরটা বদলাতে পারে না); সেট করলে সার্ভার সময় বসায়।
--    ডিঅ্যাক্টিভেট করা অ্যাকাউন্টের পোস্ট/স্টোরি অন্য কেউ দেখবে না
--    (can_view_post / can_view_story — banned-এর মতোই, অ্যাডমিন ব্যতিক্রম)।
--    ডিঅ্যাক্টিভেট অবস্থায় প্রোফাইলের অন্য বদল বন্ধ (last_seen ছাড়া)।
-- ২) Login history: login_events টেবিল — প্রতিটি নতুন সাইন-ইনে ক্লায়েন্ট
--    এক সারি লেখে (ডিভাইসের লেবেলসহ); guard id/created_at সার্ভারে বসায়,
--    লেবেল সীমিত, ঘণ্টায় সর্বোচ্চ ৩০ সারি/ব্যবহারকারী (স্প্যাম রোধ)।
--    পড়া শুধু নিজের (অ্যাডমিনও নয় — এটা ব্যক্তিগত নিরাপত্তা তথ্য),
--    মোছা নিজের সারি। IP ঠিকানা সংরক্ষণ করা হয় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) deactivation কলাম -------------------------------------------------------
alter table public.profiles
  add column if not exists deactivated_at timestamptz;

-- profiles-এ table-level SELECT প্রত্যাহার করা (v57) — নতুন কলামের জন্য
-- আলাদা column grant লাগবে, নইলে ক্লায়েন্ট deactivated_at পড়তেই পারবে না।
grant select (deactivated_at) on public.profiles to anon, authenticated;

create or replace function public.profiles_deactivation_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  -- service/SQL-editor পথ (auth.uid() null) — রক্ষণাবেক্ষণের জন্য খোলা
  if v_actor is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- নতুন প্রোফাইল ডিঅ্যাক্টিভেট অবস্থায় জন্ম নেবে না
    new.deactivated_at := null;
    return new;
  end if;
  if new.deactivated_at is distinct from old.deactivated_at then
    -- শুধু মালিক নিজেই নিজের অ্যাকাউন্ট ডিঅ্যাক্টিভেট/রি-অ্যাক্টিভেট করবে
    if v_actor <> old.id then
      raise exception 'only the account owner can change deactivation';
    end if;
    if new.deactivated_at is not null then
      new.deactivated_at := now(); -- সময় সার্ভারের, ক্লায়েন্টের নয়
      new.last_seen := null;       -- active status-ও বন্ধ
    end if;
  elsif old.deactivated_at is not null and v_actor = old.id then
    -- ডিঅ্যাক্টিভেট অবস্থায় প্রোফাইল বদল নয় (last_seen heartbeat ছাড়া —
    -- পুরনো সেশন বেঁচে থাকলে presence আপডেটে ত্রুটি ছোড়া যাবে না)
    if (to_jsonb(new) - 'last_seen') is distinct from (to_jsonb(old) - 'last_seen') then
      raise exception 'deactivated account cannot update profile';
    end if;
    new.last_seen := null;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_deactivation_guard_trg on public.profiles;
create trigger profiles_deactivation_guard_trg
  before insert or update on public.profiles
  for each row execute function public.profiles_deactivation_guard();

-- ডিঅ্যাক্টিভেট লেখকের পোস্ট অন্য কেউ দেখবে না (v56 can_view_post + এই শর্ত)
create or replace function public.can_view_post(p_post_id uuid, p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.posts po
    where po.id = p_post_id
      and (
        public.is_admin(p_uid)
        or (
          (coalesce(po.status, 'published') = 'published' or po.scheduled_at <= now())
          and (
            po.user_id = p_uid
            or (
              -- banned / deactivated লেখকের পোস্ট অন্য কেউ দেখবে না
              not exists (
                select 1 from public.profiles bp
                where bp.id = po.user_id
                  and (bp.is_banned or bp.deactivated_at is not null)
              )
              and not exists (
                select 1 from public.blocks bl
                where (bl.blocker_id = p_uid and bl.blocked_id = po.user_id)
                   or (bl.blocker_id = po.user_id and bl.blocked_id = p_uid)
              )
              and (
                po.group_id is null
                or exists (
                  select 1 from public.groups g
                  where g.id = po.group_id and coalesce(g.privacy, 'public') <> 'private'
                )
                or exists (
                  select 1 from public.group_members gm
                  where gm.group_id = po.group_id and gm.user_id = p_uid
                )
              )
              and (
                coalesce(po.visibility, 'public') = 'public'
                or (po.visibility = 'friends' and public.is_friend_of(p_uid, po.user_id))
              )
              and (
                po.group_id is not null
                or po.page_id is not null
                or not exists (
                  select 1 from public.profiles pr
                  where pr.id = po.user_id and coalesce(pr.is_private, false)
                )
                or exists (
                  select 1 from public.follows f
                  where f.follower_id = p_uid and f.following_id = po.user_id
                )
                or public.is_friend_of(p_uid, po.user_id)
              )
            )
          )
        )
      )
  );
$$;
grant execute on function public.can_view_post(uuid, uuid) to authenticated;

-- ডিঅ্যাক্টিভেট মালিকের স্টোরি/হাইলাইট অন্য কেউ দেখবে না (v51 + এই শর্ত)
create or replace function public.can_view_story(p_story_id uuid, p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.stories s
    where s.id = p_story_id
      and (
        s.user_id = p_uid
        or public.is_admin(p_uid)
        or (
          p_uid is not null
          and not exists (
            select 1 from public.profiles bp
            where bp.id = p_uid and coalesce(bp.is_banned, false)
          )
          and not exists (
            select 1 from public.profiles dp
            where dp.id = s.user_id and dp.deactivated_at is not null
          )
          and not exists (
            select 1 from public.blocks bl
            where (bl.blocker_id = p_uid and bl.blocked_id = s.user_id)
               or (bl.blocker_id = s.user_id and bl.blocked_id = p_uid)
          )
          and (
            not exists (
              select 1 from public.profiles pr
              where pr.id = s.user_id and coalesce(pr.is_private, false)
            )
            or exists (
              select 1 from public.follows f
              where f.follower_id = p_uid and f.following_id = s.user_id
            )
            or public.is_friend_of(p_uid, s.user_id)
          )
          and (
            (
              s.created_at > now() - interval '24 hours'
              and (
                coalesce(s.audience, 'friends') = 'public'
                or (s.audience = 'friends' and public.is_friend_of(p_uid, s.user_id))
              )
            )
            or exists (
              select 1
              from public.highlight_items hi
              join public.highlights h on h.id = hi.highlight_id
              where hi.story_id = s.id
                and h.user_id = s.user_id
                and (
                  hi.audience = 'public'
                  or (hi.audience = 'friends' and public.is_friend_of(p_uid, s.user_id))
                )
            )
          )
        )
      )
  );
$$;
grant execute on function public.can_view_story(uuid, uuid) to authenticated;

-- ২) login history ------------------------------------------------------------
create table if not exists public.login_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  device_label text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists idx_login_events_user_time
  on public.login_events (user_id, created_at desc);

alter table public.login_events enable row level security;
drop policy if exists "login_events_select_own" on public.login_events;
create policy "login_events_select_own" on public.login_events
  for select using (auth.uid() = user_id);
drop policy if exists "login_events_insert_own" on public.login_events;
create policy "login_events_insert_own" on public.login_events
  for insert with check (auth.uid() = user_id);
drop policy if exists "login_events_delete_own" on public.login_events;
create policy "login_events_delete_own" on public.login_events
  for delete using (auth.uid() = user_id);
-- update পলিসি নেই — ইতিহাস বদলানো যাবে না

create or replace function public.login_events_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  new.id := gen_random_uuid();
  new.created_at := now();
  new.device_label := left(coalesce(new.device_label, ''), 120);
  -- banned / deactivated অ্যাকাউন্টের লগইন সারি নয়
  if exists (select 1 from public.profiles p
             where p.id = new.user_id
               and (coalesce(p.is_banned, false) or p.deactivated_at is not null)) then
    raise exception 'account cannot record login';
  end if;
  -- স্প্যাম রোধ: ঘণ্টায় সর্বোচ্চ ৩০ সারি
  if (select count(*) from public.login_events le
      where le.user_id = new.user_id
        and le.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many login records';
  end if;
  return new;
end;
$$;
drop trigger if exists login_events_guard_trg on public.login_events;
create trigger login_events_guard_trg
  before insert on public.login_events
  for each row execute function public.login_events_guard();
