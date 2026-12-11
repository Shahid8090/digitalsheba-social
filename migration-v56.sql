-- ============================================================================
-- DigitalSheba Social — migration v56 (batch-4 B9: notifications + explore +
-- search + calendar bug hunt)
-- ১) notifications guard: আগে যেকোনো লগইন-করা ব্যবহারকারী সরাসরি insert করে
--    যেকোনো ধরনের ভুয়া নোটিফিকেশন (ভুয়া verification approval, ভুয়া call
--    লেখা, ইচ্ছেমতো detail/created_at/is_read) পাঠাতে পারত, প্রতিটিতেই push
--    যেত — সীমাহীন spam। এখন BEFORE INSERT guard প্রতিটি ধরনের আসল ঘটনা
--    যাচাই করে (like/comment/share/tag/mention/friend/follow/story/group/
--    ludo/verification/call/birthday/memory/event_reminder), id/is_read/
--    created_at সার্ভার বসায়, detail সীমিত, rate-limit + dedup (advisory
--    lock সহ, দুই ট্যাবের race-এও ডুপ্লিকেট নয়)।
-- ২) notifications UPDATE: প্রাপক শুধু is_read বদলাতে পারবে — ইতিহাস
--    (actor/type/detail/তারিখ) বদলে ভুয়া প্রমাণ বানানো যাবে না।
-- ৩) notifications SELECT: banned actor-এর নোটিফিকেশন তালিকা/ব্যাজে আসবে না।
-- ৪) create_event_reminder: blocked/banned নির্মাতার রিমাইন্ডার আর নয়
--    (আগে push ব্লক পেরিয়ে যেত)।
-- ৫) push_subscriptions: সরাসরি insert/update বন্ধ; register_push_
--    subscription RPC endpoint যাচাই (https + পরিচিত push host), key
--    দৈর্ঘ্য, প্রতি ব্যবহারকারী সর্বোচ্চ ১০ ডিভাইস, এবং একই ডিভাইসে
--    অ্যাকাউন্ট বদলালে endpoint নতুন অ্যাকাউন্টে স্থানান্তর (আগে পুরনো
--    অ্যাকাউন্ট push পেতেই থাকত, নতুন অ্যাকাউন্ট চালুই করতে পারত না)।
-- ৬) can_view_post: banned লেখকের পোস্ট আর কেউ দেখবে না (Explore/Search/
--    hashtag-এ banned পোস্ট উঠত) — লেখক নিজে/অ্যাডমিন আগের মতোই।
-- ৭) profiles.dob গোপন: column-level SELECT প্রত্যাহার (anon+authenticated),
--    dob ছাড়া সব কলামে grant; dob শুধু get_visible_dobs RPC দিয়ে
--    (নিজে/বন্ধু/অ্যাডমিন)। আগে anon key দিয়েই সবার জন্মতারিখ পড়া যেত।
--    dob-র উপর যুক্তিসংগত তারিখের CHECK (NOT VALID — পুরনো সারি ছোঁয় না)।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) notifications insert guard ----------------------------------------------
create or replace function public.notifications_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ok boolean := false;
  v_gid uuid;
  v_kind text;
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
begin
  -- সার্ভার-বসানো ক্ষেত্র: ক্লায়েন্ট id/is_read/created_at বেছে দিতে পারবে না
  new.id := gen_random_uuid();
  new.is_read := false;
  new.created_at := now();
  if new.type <> 'event_reminder' and new.detail is not null and char_length(new.detail) > 200 then
    raise exception 'notification detail too long';
  end if;
  if new.user_id = new.actor_id and new.type not in ('memory', 'event_reminder') then
    raise exception 'cannot notify yourself';
  end if;
  if exists (select 1 from public.profiles p where p.id = new.actor_id and p.is_banned) then
    raise exception 'banned actor';
  end if;
  if new.user_id <> new.actor_id and public.is_blocked_either(new.actor_id, new.user_id) then
    raise exception 'blocked';
  end if;
  -- প্রাপকের পছন্দ বন্ধ থাকলে নীরবে বাদ (RPC পথেও একই নিয়ম)
  if not public.notif_type_enabled(new.user_id, new.type) then
    return null;
  end if;
  -- rate limit: একজন actor ঘণ্টায় ৩০০-র বেশি নোটিফিকেশন পাঠাতে পারবে না
  if (select count(*) from public.notifications n
       where n.actor_id = new.actor_id
         and n.created_at > now() - interval '1 hour') >= 300 then
    raise exception 'notification rate limit';
  end if;
  -- একই নোটিফিকেশনের race (দুই ট্যাব/ডিভাইস) সিরিয়াল করি, তারপর dedup
  perform pg_advisory_xact_lock(hashtext(
    new.user_id::text || ':' || new.actor_id::text || ':' || new.type || ':' ||
    coalesce(new.post_id::text, '') || ':' || coalesce(new.event_id::text, '') || ':' ||
    coalesce(new.detail, '')));
  if new.type in ('birthday', 'memory', 'event_reminder') then
    if exists (select 1 from public.notifications n
                where n.user_id = new.user_id and n.actor_id = new.actor_id
                  and n.type = new.type
                  and n.post_id is not distinct from new.post_id
                  and n.event_id is not distinct from new.event_id
                  and (n.created_at at time zone 'Asia/Dhaka')::date = v_today) then
      return null;
    end if;
  elsif exists (select 1 from public.notifications n
                 where n.user_id = new.user_id and n.actor_id = new.actor_id
                   and n.type = new.type
                   and n.post_id is not distinct from new.post_id
                   and n.event_id is not distinct from new.event_id
                   and n.detail is not distinct from new.detail
                   and n.created_at > now() - (case when new.type in ('comment', 'call')
                                                     then interval '2 minutes'
                                                     else interval '1 hour' end)) then
    return null; -- unlike→re-like / বারবার share / invite spam নয়
  end if;

  -- প্রতিটি ধরনের আসল ঘটনা যাচাই
  if new.type = 'like' then
    if new.detail like 'comment:%' then
      v_ok := exists (
        select 1 from public.comment_likes cl
        join public.comments c on c.id = cl.comment_id
        where cl.user_id = new.actor_id and c.post_id = new.post_id
          and c.user_id = new.user_id
          and cl.type = substring(new.detail from 9));
    else
      v_ok := exists (
        select 1 from public.likes l
        join public.posts po on po.id = l.post_id
        where l.post_id = new.post_id and l.user_id = new.actor_id
          and po.user_id = new.user_id
          and l.type = coalesce(nullif(new.detail, ''), 'like'));
    end if;
  elsif new.type = 'comment' then
    v_ok := coalesce(new.detail, '') in ('', 'reply') and exists (
      select 1 from public.comments c
      join public.posts po on po.id = c.post_id
      left join public.comments pc on pc.id = c.parent_id
      where c.post_id = new.post_id and c.user_id = new.actor_id
        and (po.user_id = new.user_id or pc.user_id = new.user_id));
  elsif new.type = 'share' then
    v_ok := exists (
      select 1 from public.posts s
      join public.posts orig on orig.id = s.shared_post_id
      where s.user_id = new.actor_id and s.shared_post_id = new.post_id
        and orig.user_id = new.user_id);
  elsif new.type = 'tag' then
    v_ok := exists (
      select 1 from public.posts po
      where po.id = new.post_id and po.user_id = new.actor_id
        and new.user_id = any (coalesce(po.tagged, '{}'::uuid[])))
      and public.can_view_post(new.post_id, new.user_id);
  elsif new.type = 'mention' then
    if new.detail = 'post' then
      v_ok := exists (
        select 1 from public.posts po
        join public.profiles r on r.id = new.user_id
        where po.id = new.post_id and po.user_id = new.actor_id
          and position('@' || r.username in lower(coalesce(po.content, ''))) > 0);
    elsif new.detail = 'comment' then
      v_ok := exists (
        select 1 from public.comments c
        join public.profiles r on r.id = new.user_id
        where c.post_id = new.post_id and c.user_id = new.actor_id
          and position('@' || r.username in lower(coalesce(c.content, ''))) > 0);
    end if;
    v_ok := v_ok and public.can_view_post(new.post_id, new.user_id);
  elsif new.type = 'friend_request' then
    v_ok := exists (select 1 from public.friend_requests fr
                     where fr.sender_id = new.actor_id and fr.receiver_id = new.user_id
                       and fr.status = 'pending');
  elsif new.type = 'friend_accept' then
    v_ok := exists (select 1 from public.friend_requests fr
                     where fr.sender_id = new.user_id and fr.receiver_id = new.actor_id
                       and fr.status = 'accepted');
  elsif new.type = 'follow' then
    if new.detail like 'page:%' then
      v_ok := new.detail ~ '^page:[0-9a-fA-F-]{36}$' and exists (
        select 1 from public.page_followers pf
        join public.page_admins pa on pa.page_id = pf.page_id
        where pf.page_id = substring(new.detail from 6)::uuid
          and pf.user_id = new.actor_id and pa.user_id = new.user_id);
    elsif new.detail = 'page' then
      v_ok := exists (
        select 1 from public.page_followers pf
        join public.page_admins pa on pa.page_id = pf.page_id
        where pf.user_id = new.actor_id and pa.user_id = new.user_id);
    else
      v_ok := exists (select 1 from public.follows f
                       where f.follower_id = new.actor_id and f.following_id = new.user_id);
    end if;
  elsif new.type = 'follow_request' then
    v_ok := exists (select 1 from public.follow_requests fr
                     where fr.requester_id = new.actor_id and fr.target_id = new.user_id
                       and fr.status = 'pending');
  elsif new.type = 'story_reaction' then
    v_ok := exists (
      select 1 from public.story_reactions sr
      join public.stories s on s.id = sr.story_id
      where sr.user_id = new.actor_id and s.user_id = new.user_id
        and sr.type = coalesce(nullif(new.detail, ''), 'like'));
  elsif new.type = 'call' then
    v_ok := new.detail in ('Missed audio call', 'Missed video call') and exists (
      select 1 from public.messages m
      where m.sender_id = new.actor_id and m.receiver_id = new.user_id
        and m.call_info = (case when new.detail = 'Missed video call'
                                 then 'video:missed' else 'audio:missed' end)
        and m.created_at > now() - interval '1 day');
  elsif new.type = 'group_request' then
    v_kind := split_part(coalesce(new.detail, ''), ':', 1);
    if coalesce(new.detail, '') ~ '^(request|approved):[0-9a-fA-F-]{36}$' then
      v_gid := split_part(new.detail, ':', 2)::uuid;
      if v_kind = 'request' then
        v_ok := exists (select 1 from public.group_join_requests jr
                         where jr.group_id = v_gid and jr.user_id = new.actor_id)
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.user_id)
               or exists (select 1 from public.group_members gm
                           where gm.group_id = v_gid and gm.user_id = new.user_id
                             and gm.role = 'admin'));
      else
        v_ok := exists (select 1 from public.group_members gm
                         where gm.group_id = v_gid and gm.user_id = new.user_id)
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.actor_id)
               or exists (select 1 from public.group_members gm2
                           where gm2.group_id = v_gid and gm2.user_id = new.actor_id
                             and gm2.role = 'admin'));
      end if;
    end if;
  elsif new.type = 'ludo_invite' then
    v_ok := coalesce(new.detail, '') ~ '^ludo:[0-9a-fA-F-]{36}$' and exists (
      select 1 from public.ludo_games g
      where g.id = split_part(new.detail, ':', 2)::uuid
        and g.status in ('waiting', 'playing')
        and (g.host_id = new.actor_id
             or g.state -> 'players' @> jsonb_build_array(
                  jsonb_build_object('user_id', new.actor_id::text))));
  elsif new.type = 'verification' then
    v_ok := public.is_admin(new.actor_id)
      and new.detail in ('approved', 'rejected')
      and exists (select 1 from public.verification_requests vr
                   where vr.user_id = new.user_id and vr.status = new.detail
                     and vr.decided_by = new.actor_id);
  elsif new.type = 'birthday' then
    v_ok := (public.is_friend_of(new.user_id, new.actor_id)
             or (exists (select 1 from public.follows f1
                          where f1.follower_id = new.user_id and f1.following_id = new.actor_id)
                 and exists (select 1 from public.follows f2
                              where f2.follower_id = new.actor_id and f2.following_id = new.user_id)))
      and exists (
        select 1 from public.profiles p
        where p.id = new.actor_id and p.dob is not null
          and ((extract(month from p.dob) = extract(month from v_today)
                and extract(day from p.dob) = extract(day from v_today))
               or (extract(month from p.dob) = 2 and extract(day from p.dob) = 29
                   and extract(month from v_today) = 2 and extract(day from v_today) = 28
                   and not (extract(year from v_today)::int % 4 = 0
                            and (extract(year from v_today)::int % 100 <> 0
                                 or extract(year from v_today)::int % 400 = 0)))));
  elsif new.type = 'memory' then
    v_ok := new.user_id = new.actor_id and new.detail in ('1y', '6m')
      and exists (
        select 1 from public.posts po
        where po.id = new.post_id and po.user_id = new.actor_id
          and po.page_id is null and po.group_id is null and po.status = 'published'
          and (po.created_at at time zone 'Asia/Dhaka')::date =
              (case when new.detail = '1y' then v_today - interval '1 year'
                    else v_today - interval '6 months' end)::date);
  elsif new.type = 'event_reminder' then
    v_ok := exists (
      select 1 from public.events e
      join public.event_rsvps r on r.event_id = e.id
      where e.id = new.event_id and e.created_by = new.actor_id
        and r.user_id = new.user_id and r.status in ('going', 'interested')
        and (e.starts_at at time zone 'Asia/Dhaka')::date = v_today + 1);
    -- detail সবসময় আসল ইভেন্টের শিরোনাম (ভুয়া লেখা নয়)
    if v_ok then
      select left(e.title, 200) into new.detail from public.events e where e.id = new.event_id;
    end if;
  end if;

  if not v_ok then
    raise exception 'notification does not match a real event';
  end if;
  return new;
end;
$$;
drop trigger if exists notifications_guard_trg on public.notifications;
create trigger notifications_guard_trg
  before insert on public.notifications
  for each row execute function public.notifications_guard();
create index if not exists idx_notifs_actor_time
  on public.notifications (actor_id, created_at desc);

-- ২) notifications UPDATE: শুধু is_read ---------------------------------------
create or replace function public.notifications_update_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if new.id is distinct from old.id
       or new.user_id is distinct from old.user_id
       or new.actor_id is distinct from old.actor_id
       or new.type is distinct from old.type
       or new.post_id is distinct from old.post_id
       or new.event_id is distinct from old.event_id
       or new.detail is distinct from old.detail
       or new.created_at is distinct from old.created_at then
      raise exception 'only is_read can change';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists notifications_update_guard_trg on public.notifications;
create trigger notifications_update_guard_trg
  before update on public.notifications
  for each row execute function public.notifications_update_guard();

-- ৩) notifications SELECT: banned actor লুকানো --------------------------------
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications
  for select to authenticated using (
    auth.uid() = user_id
    and (actor_id = user_id
         or not exists (select 1 from public.profiles p
                         where p.id = actor_id and p.is_banned))
  );

-- ৪) create_event_reminder: blocked/banned নির্মাতা নয় ------------------------
create or replace function public.create_event_reminder(p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
  v_ev public.events%rowtype;
begin
  if v_me is null or p_event_id is null then
    return false;
  end if;
  if not public.notif_type_enabled(v_me, 'event_reminder') then
    return false;
  end if;
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    return false;
  end if;
  -- B9: blocked/banned নির্মাতার রিমাইন্ডার নয় (push-ও যাবে না)
  if v_ev.created_by <> v_me
     and (public.is_blocked_either(v_me, v_ev.created_by)
          or exists (select 1 from public.profiles p
                      where p.id = v_ev.created_by and p.is_banned)) then
    return false;
  end if;
  if not exists (
    select 1 from public.event_rsvps r
    where r.event_id = p_event_id and r.user_id = v_me
      and r.status in ('going', 'interested')
  ) then
    return false;
  end if;
  if (v_ev.starts_at at time zone 'Asia/Dhaka')::date <> v_today + 1 then
    return false;
  end if;
  if exists (
    select 1 from public.notifications n
    where n.user_id = v_me and n.type = 'event_reminder'
      and n.event_id = p_event_id
      and (n.created_at at time zone 'Asia/Dhaka')::date = v_today
  ) then
    return false;
  end if;
  insert into public.notifications (user_id, actor_id, type, event_id, detail)
    values (v_me, v_ev.created_by, 'event_reminder', p_event_id, v_ev.title);
  return true;
end;
$$;
revoke all on function public.create_event_reminder(uuid) from public, anon;
grant execute on function public.create_event_reminder(uuid) to authenticated;

-- ৫) push_subscriptions: RPC দিয়ে নিবন্ধন --------------------------------------
drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create or replace function public.register_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    return false;
  end if;
  -- endpoint: https + পরিচিত push সার্ভিসের host-ই (SSRF/অ্যামপ্লিফিকেশন নয়)
  if p_endpoint is null or char_length(p_endpoint) > 1000
     or p_endpoint !~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)(/.*)?$' then
    raise exception 'invalid push endpoint';
  end if;
  if p_p256dh is null or char_length(p_p256dh) not between 80 and 120
     or p_auth is null or char_length(p_auth) not between 16 and 40 then
    raise exception 'invalid push keys';
  end if;
  -- একই ডিভাইস অন্য অ্যাকাউন্টের থাকলে সরিয়ে দিই (পুরনো অ্যাকাউন্ট আর
  -- এই ডিভাইসে push পাবে না; নতুন অ্যাকাউন্ট চালু করতে পারবে)
  delete from public.push_subscriptions
   where endpoint = p_endpoint and user_id <> v_me;
  -- প্রতি ব্যবহারকারী সর্বোচ্চ ১০ ডিভাইস: পুরনোগুলো ছাঁটি
  delete from public.push_subscriptions
   where user_id = v_me and endpoint <> p_endpoint
     and id in (select id from public.push_subscriptions
                 where user_id = v_me and endpoint <> p_endpoint
                 order by updated_at desc offset 9);
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, updated_at)
  values (v_me, p_endpoint, p_p256dh, p_auth, now())
  on conflict (user_id, endpoint)
  do update set p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  return true;
end;
$$;
revoke all on function public.register_push_subscription(text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text) to authenticated;

-- ৬) can_view_post: banned লেখক ----------------------------------------------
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
              -- B9: banned লেখকের পোস্ট অন্য কেউ দেখবে না
              not exists (
                select 1 from public.profiles bp
                where bp.id = po.user_id and bp.is_banned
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

-- ৭) profiles.dob গোপন -------------------------------------------------------
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'profiles'
     and column_name <> 'dob';
  execute 'revoke select on public.profiles from anon, authenticated';
  execute 'grant select (' || v_cols || ') on public.profiles to anon, authenticated';
end $$;
create or replace function public.get_visible_dobs(p_ids uuid[])
returns table (id uuid, dob date)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.dob
    from public.profiles p
   where p.id = any (coalesce(p_ids, '{}'::uuid[]))
     and p.dob is not null
     and auth.uid() is not null
     and (p.id = auth.uid()
          or public.is_admin(auth.uid())
          or public.is_friend_of(auth.uid(), p.id));
$$;
revoke all on function public.get_visible_dobs(uuid[]) from public, anon;
grant execute on function public.get_visible_dobs(uuid[]) to authenticated;
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.profiles'::regclass
                    and conname = 'profiles_dob_sane') then
    alter table public.profiles
      add constraint profiles_dob_sane
      check (dob is null or (dob >= date '1900-01-01' and dob <= current_date))
      not valid;
  end if;
end $$;

-- যাচাই:
-- select proname, prosecdef from pg_proc where proname in
--   ('notifications_guard','notifications_update_guard',
--    'register_push_subscription','get_visible_dobs','create_event_reminder');
-- select tgname from pg_trigger where tgrelid = 'public.notifications'::regclass
--   and not tgisinternal;
-- select policyname from pg_policies
--   where tablename in ('notifications','push_subscriptions');
-- select has_column_privilege('anon','public.profiles','dob','select'),
--        has_column_privilege('authenticated','public.profiles','dob','select'),
--        has_column_privilege('authenticated','public.profiles','name','select');
