-- ============================================================================
-- DigitalSheba migration v64 (batch-4 Phase 3 P7: admin extras)
--  1) 'announcement' notification type: super_admin broadcasts one message to
--     every user (send_announcement RPC). Guard: admin-only, detail is the
--     message (1-200 chars), exempt from the 300/hr rate limit (a broadcast
--     is one action), same text within 1 hour is deduped per user, users who
--     turned the type off or blocked the sender are skipped.
--  2) admin_orphaned_media(): media-bucket files older than 24 hours that no
--     row in any public table references any more (dynamic scan of every
--     text/json column for the public media URL marker, so drafts, chat,
--     highlights etc. all count as references). Super admin only; deletion
--     itself stays client-side via storage.remove (media_delete_admin).
--  3) admin_backup_export(): one JSON snapshot of the site's operational
--     data (settings, profiles without private details, posts, comments,
--     groups, pages, events, reports, audit log). No messages, no push
--     subscriptions, no login history, no DOB/bio. Super admin only, and
--     every export is written to the audit log.
--  4) admin_audit actions: announcement_send / media_cleanup / backup_export.
-- Comments management needs no migration (comments_delete_admin since v11,
-- can_view_post already lets admins read every comment).
-- Run: Supabase SQL editor (project digitalsheba-social) -> Run.
-- ============================================================================

-- 1) notification type checks gain 'announcement' (v40 pattern) -------------
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%announcement%'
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
        'follow_request', 'verification', 'birthday', 'memory', 'event_reminder',
        'ludo_invite', 'announcement'));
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
      and pg_get_constraintdef(oid) not ilike '%announcement%'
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
        'follow_request', 'verification', 'birthday', 'memory', 'event_reminder',
        'ludo_invite', 'announcement'));
  end if;
end $$;

-- 2) notifications guard (v63 body + announcement branch + rate exemption) --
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
  if new.type <> 'announcement' and (select count(*) from public.notifications n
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
    if coalesce(new.detail, '') ~ '^(request|approved|moderator|post_pending|post_approved):[0-9a-fA-F-]{36}$' then
      v_gid := split_part(new.detail, ':', 2)::uuid;
      if v_kind = 'request' then
        v_ok := exists (select 1 from public.group_join_requests jr
                         where jr.group_id = v_gid and jr.user_id = new.actor_id)
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.user_id)
               or public.is_group_staff(v_gid, new.user_id));
      elsif v_kind = 'approved' then
        v_ok := exists (select 1 from public.group_members gm
                         where gm.group_id = v_gid and gm.user_id = new.user_id)
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.actor_id)
               or public.is_group_staff(v_gid, new.actor_id));
      elsif v_kind = 'moderator' then
        v_ok := public.is_group_moderator(v_gid, new.user_id)
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.actor_id)
               or public.is_group_admin(v_gid, new.actor_id));
      elsif v_kind = 'post_pending' then
        v_ok := exists (select 1 from public.posts po
                         where po.id = new.post_id and po.group_id = v_gid
                           and po.user_id = new.actor_id and po.status = 'pending')
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.user_id)
               or public.is_group_staff(v_gid, new.user_id));
      else -- post_approved
        v_ok := exists (select 1 from public.posts po
                         where po.id = new.post_id and po.group_id = v_gid
                           and po.user_id = new.user_id and po.status = 'published')
          and (exists (select 1 from public.groups g
                        where g.id = v_gid and g.created_by = new.actor_id)
               or public.is_group_staff(v_gid, new.actor_id));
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
  elsif new.type = 'announcement' then
    -- P7: admin announcement; detail is the message (1-200 chars), no post/event
    v_ok := public.is_admin(new.actor_id)
      and char_length(btrim(coalesce(new.detail, ''))) between 1 and 200
      and new.post_id is null and new.event_id is null;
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

-- 3) broadcast RPC: super admin only, returns how many users got it ---------
create or replace function public.send_announcement(p_text text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_n integer;
begin
  if v_me is null or not public.is_super_admin(v_me) then
    raise exception 'super_admin only';
  end if;
  if char_length(v_text) < 1 or char_length(v_text) > 200 then
    raise exception 'announcement must be 1-200 characters';
  end if;
  insert into public.notifications (user_id, actor_id, type, detail)
  select p.id, v_me, 'announcement', v_text
    from public.profiles p
   where p.id <> v_me
     and not coalesce(p.is_banned, false)
     and p.deactivated_at is null
     and not public.is_blocked_either(v_me, p.id);
  get diagnostics v_n = row_count;
  insert into public.admin_audit (actor_id, action, target_type, target_id, detail)
  values (v_me, 'announcement_send', 'announcement', null,
          left(v_text, 200) || ' (sent to ' || v_n || ' users)');
  return v_n;
end $$;
revoke all on function public.send_announcement(text) from public, anon;
grant execute on function public.send_announcement(text) to authenticated;

-- 4) orphaned media scan ------------------------------------------------------
create or replace function public.admin_orphaned_media()
returns table (path text, size_bytes bigint, created_at timestamptz)
language plpgsql security definer set search_path = public, storage
as $$
declare
  r record;
  v_sql text := '';
  v_refs text[];
begin
  if not public.is_super_admin(auth.uid()) then
    raise exception 'super_admin only';
  end if;
  -- every text/json column in the public schema may hold a media URL
  -- (posts, comments, messages, drafts json, highlights, ...): collect all
  -- referenced paths so a live file is never reported as orphaned.
  for r in
    select table_name, column_name
      from information_schema.columns
     where table_schema = 'public'
       and (data_type in ('text', 'character varying', 'jsonb', 'json')
            or (data_type = 'ARRAY' and udt_name = '_text'))
  loop
    v_sql := v_sql || (case when v_sql = '' then '' else ' union ' end) || format(
      'select (regexp_matches(coalesce(%I::text, ''''), '
      || $re$'/storage/v1/object/public/media/([^"'?, }\)\]]+)'$re$
      || ', ''g''))[1] '
      || 'from public.%I where %I::text like ''%%/storage/v1/object/public/media/%%''',
      r.column_name, r.table_name, r.column_name);
  end loop;
  if v_sql = '' then
    v_refs := '{}';
  else
    execute 'select coalesce(array_agg(distinct x), ''{}'') from ('
      || v_sql || ') s(x) where x is not null'
      into v_refs;
  end if;
  return query
    select o.name,
           case when o.metadata ->> 'size' ~ '^[0-9]+$'
                then (o.metadata ->> 'size')::bigint else 0 end,
           o.created_at
      from storage.objects o
     where o.bucket_id = 'media'
       and o.created_at < now() - interval '24 hours'
       and not (o.name = any (v_refs))
     order by o.created_at;
end $$;
revoke all on function public.admin_orphaned_media() from public, anon;
grant execute on function public.admin_orphaned_media() to authenticated;

-- 5) admin data backup export -------------------------------------------------
create or replace function public.admin_backup_export()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v jsonb;
begin
  if v_me is null or not public.is_super_admin(v_me) then
    raise exception 'super_admin only';
  end if;
  select jsonb_build_object(
    'exported_at', now(),
    'note', 'DigitalSheba admin backup: operational data only. No messages, push subscriptions, login history, dates of birth or private profile details. Each list is capped (see limits); counts are exact.',
    'limits', jsonb_build_object('profiles', 10000, 'posts', 10000, 'comments', 20000,
      'groups', 5000, 'group_members', 20000, 'pages', 5000, 'events', 5000,
      'reports', 5000, 'admin_audit', 5000),
    'counts', jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'posts', (select count(*) from public.posts),
      'comments', (select count(*) from public.comments),
      'groups', (select count(*) from public.groups),
      'pages', (select count(*) from public.pages),
      'events', (select count(*) from public.events),
      'reports', (select count(*) from public.reports),
      'messages', (select count(*) from public.messages)),
    'site_settings', (select coalesce(jsonb_agg(to_jsonb(s) order by s.key), '[]'::jsonb)
      from (select key, value from public.site_settings) s),
    'profiles', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at), '[]'::jsonb)
      from (select id, username, name, avatar_url, cover_url, verified, role,
                   is_banned, is_private, ask_enabled, show_active, deactivated_at,
                   created_at
              from public.profiles order by created_at limit 10000) p),
    'posts', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]'::jsonb)
      from (select id, user_id, content, image_url, video_url, audio_url, visibility,
                   status, scheduled_at, group_id, page_id, shared_post_id, tagged,
                   location, feeling, bg_color, is_poll, created_at
              from public.posts order by created_at desc limit 10000) p),
    'comments', (select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc), '[]'::jsonb)
      from (select id, post_id, user_id, parent_id, content, image_url, is_pinned,
                   is_edited, created_at
              from public.comments order by created_at desc limit 20000) c),
    'groups', (select coalesce(jsonb_agg(to_jsonb(g) order by g.created_at), '[]'::jsonb)
      from (select id, name, description, privacy, rules, post_approval, created_by,
                   created_at
              from public.groups order by created_at limit 5000) g),
    'group_members', (select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
      from (select group_id, user_id, role, created_at
              from public.group_members limit 20000) m),
    'pages', (select coalesce(jsonb_agg(to_jsonb(pg) order by pg.created_at), '[]'::jsonb)
      from (select id, name, category, about, avatar_url, cover_url, created_by,
                   created_at
              from public.pages order by created_at limit 5000) pg),
    'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.starts_at desc), '[]'::jsonb)
      from (select id, title, description, location, starts_at, ends_at, cover_url,
                   created_by, created_at
              from public.events order by starts_at desc limit 5000) e),
    'reports', (select coalesce(jsonb_agg(to_jsonb(rp) order by rp.created_at desc), '[]'::jsonb)
      from (select id, reporter_id, post_id, reported_user_id, reason, status, created_at
              from public.reports order by created_at desc limit 5000) rp),
    'admin_audit', (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc), '[]'::jsonb)
      from (select id, actor_id, action, target_type, target_id, detail, created_at
              from public.admin_audit order by created_at desc limit 5000) a)
  ) into v;
  insert into public.admin_audit (actor_id, action, target_type, target_id, detail)
  values (v_me, 'backup_export', 'backup', null, 'admin data backup exported');
  return v;
end $$;
revoke all on function public.admin_backup_export() from public, anon;
grant execute on function public.admin_backup_export() to authenticated;

-- 6) audit actions for the new tools ------------------------------------------
alter table public.admin_audit drop constraint if exists admin_audit_action_check;
alter table public.admin_audit add constraint admin_audit_action_check
  check (action in (
    'user_ban', 'user_unban', 'verify', 'unverify', 'role_change',
    'profile_edit', 'content_delete', 'account_delete', 'settings_change',
    'post_delete', 'story_delete', 'group_delete', 'page_delete',
    'report_dismiss', 'verification_reject', 'anon_question_delete',
    'comment_delete', 'announcement_send', 'media_cleanup', 'backup_export'
  ));

-- verify (separate queries):
-- select proname, prosecdef from pg_proc
--   where pronamespace = 'public'::regnamespace
--     and proname in ('send_announcement', 'admin_orphaned_media',
--                     'admin_backup_export', 'notifications_guard');
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in ('notifications_type_check',
--                     'notification_preferences_type_check',
--                     'admin_audit_action_check');
