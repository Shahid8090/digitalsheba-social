-- ============================================================================
-- DigitalSheba migration v63 (batch-4 Phase 3 P6: group moderator role)
-- পেজের অতিরিক্ত অ্যাডমিন আগেই ছিল (page_admins); গ্রুপে admin-এর নিচে
-- moderator ভূমিকা নতুন: join request অনুমোদন/প্রত্যাখ্যান, সাধারণ সদস্য
-- অপসারণ, গ্রুপ পোস্ট অপসারণ, আর (admin চালু করলে) পোস্ট অনুমোদন।
--  ১) group_members.role-এ 'moderator'; is_group_moderator/is_group_staff।
--  ২) ভূমিকা বদল শুধু set_group_member_role RPC দিয়ে (creator/admin;
--     member<->moderator; admin ভূমিকা আগের মতোই শুধু creator-এর)।
--  ৩) groups.post_approval (admin Edit group থেকে চালু করে): চালু থাকলে
--     সাধারণ সদস্যের গ্রুপ পোস্ট status='pending' হয়ে অনুমোদনের অপেক্ষায়
--     থাকে (সার্ভার guard বসায় — ক্লায়েন্ট এড়াতে পারে না); লেখক + staff
--     ছাড়া কেউ দেখে না (can_view_post); approve_group_post RPC প্রকাশ করে,
--     প্রত্যাখ্যান = staff delete। লেখক নিজে pending->published করতে পারে না।
--  ৪) staff (admin+moderator) গ্রুপ পোস্ট মুছতে পারে (আগে group admin-ও
--     পারত না); moderator সাধারণ সদস্য সরাতে পারে (admin/moderator/creator নয়)।
--  ৫) notifications guard: group_request-এর নতুন ধরন moderator/
--     post_pending/post_approved + request/approved-এ moderator-ও বৈধ।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) ভূমিকা + helper ----------------------------------------------------------
alter table public.group_members drop constraint if exists group_members_role_check;
alter table public.group_members add constraint group_members_role_check
  check (role in ('member', 'moderator', 'admin'));
alter table public.groups add column if not exists post_approval boolean not null default false;
alter table public.posts drop constraint if exists posts_status_check;
alter table public.posts add constraint posts_status_check
  check (status in ('published', 'scheduled', 'pending'));

create or replace function public.is_group_moderator(p_gid uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_gid is not null and p_uid is not null and exists (
    select 1 from public.group_members gm
    where gm.group_id = p_gid and gm.user_id = p_uid and gm.role = 'moderator');
$$;
create or replace function public.is_group_staff(p_gid uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_gid is not null and p_uid is not null and exists (
    select 1 from public.group_members gm
    where gm.group_id = p_gid and gm.user_id = p_uid and gm.role in ('admin', 'moderator'));
$$;
revoke all on function public.is_group_moderator(uuid, uuid) from public, anon;
revoke all on function public.is_group_staff(uuid, uuid) from public, anon;
grant execute on function public.is_group_moderator(uuid, uuid) to authenticated;
grant execute on function public.is_group_staff(uuid, uuid) to authenticated;

-- ২) ভূমিকা বদলের RPC (সরাসরি UPDATE পলিসি নেই — এটাই একমাত্র পথ) -------------
create or replace function public.set_group_member_role(p_group_id uuid, p_user_id uuid, p_role text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_creator uuid; v_old text;
begin
  if auth.uid() is null or p_group_id is null or p_user_id is null then return false; end if;
  if p_role not in ('member', 'moderator') then
    raise exception 'role must be member or moderator';
  end if;
  select created_by into v_creator from public.groups where id = p_group_id;
  if v_creator is null then return false; end if;
  if auth.uid() <> v_creator and not public.is_group_admin(p_group_id, auth.uid()) then
    raise exception 'only a group admin can change roles';
  end if;
  if p_user_id = v_creator then raise exception 'the group creator stays admin'; end if;
  select role into v_old from public.group_members
   where group_id = p_group_id and user_id = p_user_id for update;
  if v_old is null then return false; end if;
  if v_old = 'admin' then raise exception 'an admin role cannot be changed here'; end if;
  if public.is_banned_user(p_user_id) then raise exception 'account unavailable'; end if;
  update public.group_members set role = p_role
   where group_id = p_group_id and user_id = p_user_id;
  return true;
end $$;
revoke all on function public.set_group_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_group_member_role(uuid, uuid, text) to authenticated;

-- moderator সরাসরি insert করে নিজেকে বসানো যাবে না (v55 guard + এই শর্ত)
create or replace function public.group_members_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_creator uuid; v_privacy text;
begin
  new.id := gen_random_uuid();
  new.created_at := now();
  select created_by, coalesce(privacy, 'public') into v_creator, v_privacy
    from public.groups where id = new.group_id;
  if v_creator is null then raise exception 'group not found'; end if;
  if auth.uid() is not null then
    if public.is_banned_user(auth.uid()) or public.is_banned_user(new.user_id) then
      raise exception 'account unavailable';
    end if;
    if new.role = 'admin' and not (new.user_id = v_creator and auth.uid() = v_creator) then
      raise exception 'only the group creator can be admin';
    end if;
    if new.role = 'moderator' then
      raise exception 'moderator is set by a group admin after joining';
    end if;
    if auth.uid() = new.user_id then
      if v_privacy = 'private' and auth.uid() <> v_creator then
        raise exception 'private group needs an approved request';
      end if;
      if exists (select 1 from public.blocks b
                 where (b.blocker_id = auth.uid() and b.blocked_id = v_creator)
                    or (b.blocker_id = v_creator and b.blocked_id = auth.uid())) then
        raise exception 'blocked';
      end if;
    else
      if not public.is_group_admin(new.group_id, auth.uid()) then
        raise exception 'only a group admin can add members';
      end if;
      if exists (select 1 from public.blocks b
                 where (b.blocker_id = auth.uid() and b.blocked_id = new.user_id)
                    or (b.blocker_id = new.user_id and b.blocked_id = auth.uid())) then
        raise exception 'blocked';
      end if;
    end if;
  end if;
  delete from public.group_join_requests
   where group_id = new.group_id and user_id = new.user_id;
  return new;
end $$;
drop trigger if exists group_members_guard_trg on public.group_members;
create trigger group_members_guard_trg before insert on public.group_members
  for each row execute function public.group_members_guard();

-- সদস্য অপসারণ: creator যেকোনো; admin member+moderator; moderator শুধু member
drop policy if exists "group_members_delete_own_or_admin" on public.group_members;
create policy "group_members_delete_own_or_admin" on public.group_members for delete
  using (
    (auth.uid() = user_id and not exists (
       select 1 from public.groups g
       where g.id = group_members.group_id and g.created_by = auth.uid()))
    or (user_id <> auth.uid() and exists (
       select 1 from public.groups g
       where g.id = group_members.group_id and g.created_by = auth.uid()))
    or (role in ('member', 'moderator') and public.is_group_admin(group_id, auth.uid())
        and not exists (select 1 from public.groups g
                        where g.id = group_members.group_id
                          and g.created_by = group_members.user_id))
    or (role = 'member' and public.is_group_moderator(group_id, auth.uid())
        and not exists (select 1 from public.groups g
                        where g.id = group_members.group_id
                          and g.created_by = group_members.user_id))
  );

-- ৩) join request: moderator-ও দেখে/প্রত্যাখ্যান/অনুমোদন করে ------------------
drop policy if exists "group_join_requests_select_requester_or_admin" on public.group_join_requests;
create policy "group_join_requests_select_requester_or_admin"
  on public.group_join_requests for select using (
    auth.uid() = user_id
    or public.is_group_staff(group_id, auth.uid())
    or exists (select 1 from public.groups g
               where g.id = group_join_requests.group_id and g.created_by = auth.uid())
  );
drop policy if exists "group_join_requests_delete_own_or_admin" on public.group_join_requests;
create policy "group_join_requests_delete_own_or_admin"
  on public.group_join_requests for delete using (
    auth.uid() = user_id
    or public.is_group_staff(group_id, auth.uid())
    or exists (select 1 from public.groups g
               where g.id = group_join_requests.group_id and g.created_by = auth.uid())
  );

create or replace function public.approve_group_join_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare r public.group_join_requests%rowtype; v_creator uuid;
begin
  if auth.uid() is null or p_request_id is null then return false; end if;
  select * into r from public.group_join_requests where id = p_request_id for update;
  if not found then return false; end if;
  select created_by into v_creator from public.groups where id = r.group_id;
  if v_creator is null then return false; end if;
  if auth.uid() <> v_creator and not public.is_group_staff(r.group_id, auth.uid()) then
    raise exception 'only group staff can approve requests';
  end if;
  if public.is_banned_user(r.user_id) then raise exception 'account unavailable'; end if;
  if exists (select 1 from public.blocks b
             where (b.blocker_id = r.user_id and b.blocked_id = v_creator)
                or (b.blocker_id = v_creator and b.blocked_id = r.user_id)) then
    raise exception 'blocked';
  end if;
  insert into public.group_members (group_id, user_id, role)
  values (r.group_id, r.user_id, 'member')
  on conflict (group_id, user_id) do nothing;
  delete from public.group_join_requests where id = r.id;
  return true;
end $$;
revoke all on function public.approve_group_join_request(uuid) from public, anon;
grant execute on function public.approve_group_join_request(uuid) to authenticated;

-- ৪) পোস্ট অনুমোদন + staff পোস্ট অপসারণ ---------------------------------------
create or replace function public.posts_group_page_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_approval boolean; v_creator uuid;
begin
  if tg_op = 'UPDATE' then
    if new.group_id is distinct from old.group_id
       or new.page_id is distinct from old.page_id then
      raise exception 'post cannot move between groups/pages';
    end if;
    -- pending পোস্ট শুধু staff/creator প্রকাশ করতে পারে (লেখক নিজে নয়);
    -- approve_group_post RPC-ও এই পথেই আসে
    if old.status = 'pending' and new.status is distinct from old.status
       and auth.uid() is not null
       and not public.is_group_staff(old.group_id, auth.uid())
       and not exists (select 1 from public.groups g
                       where g.id = old.group_id and g.created_by = auth.uid()) then
      raise exception 'only group staff can approve a pending post';
    end if;
    if new.status = 'pending' and old.status <> 'pending' then
      raise exception 'a published post cannot go back to pending';
    end if;
    return new;
  end if;
  if new.group_id is not null and new.page_id is not null then
    raise exception 'post cannot be in a group and a page';
  end if;
  if (new.group_id is not null or new.page_id is not null)
     and coalesce(new.visibility, 'public') <> 'public' then
    raise exception 'group/page posts are public within their space';
  end if;
  if new.group_id is not null then
    select coalesce(post_approval, false), created_by into v_approval, v_creator
      from public.groups where id = new.group_id;
    if v_approval and coalesce(new.status, 'published') = 'published'
       and new.user_id <> v_creator
       and not public.is_group_staff(new.group_id, new.user_id) then
      new.status := 'pending';
    elsif coalesce(new.status, 'published') = 'pending' then
      -- অনুমোদন চালু না থাকলে / staff হলে pending বসানো যায় না
      new.status := 'published';
    end if;
  elsif coalesce(new.status, 'published') = 'pending' then
    new.status := 'published';
  end if;
  return new;
end $$;
drop trigger if exists posts_group_page_guard_trg on public.posts;
create trigger posts_group_page_guard_trg before insert or update on public.posts
  for each row execute function public.posts_group_page_guard();

create or replace function public.approve_group_post(p_post_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_group uuid; v_creator uuid;
begin
  if auth.uid() is null or p_post_id is null then return false; end if;
  select group_id into v_group from public.posts
   where id = p_post_id and status = 'pending' for update;
  if v_group is null then return false; end if;
  select created_by into v_creator from public.groups where id = v_group;
  if auth.uid() <> v_creator and not public.is_group_staff(v_group, auth.uid()) then
    raise exception 'only group staff can approve posts';
  end if;
  update public.posts set status = 'published', created_at = now()
   where id = p_post_id and status = 'pending';
  return true;
end $$;
revoke all on function public.approve_group_post(uuid) from public, anon;
grant execute on function public.approve_group_post(uuid) to authenticated;

drop policy if exists "posts_delete_group_staff" on public.posts;
create policy "posts_delete_group_staff" on public.posts for delete
  using (group_id is not null and public.is_group_staff(group_id, auth.uid()));

-- pending পোস্ট লেখক + staff ছাড়া কেউ দেখে না (v60 can_view_post + staff শাখা)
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
        or (po.status = 'pending' and po.group_id is not null
            and public.is_group_staff(po.group_id, p_uid))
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

-- ৫) notifications guard (v56-এর পুরো ফাংশন, group_request শাখা হালনাগাদ) -----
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

-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema='public' and table_name='groups' and column_name='post_approval';
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in ('group_members_role_check','posts_status_check');
-- select proname, prosecdef from pg_proc
--   where pronamespace='public'::regnamespace
--     and proname in ('is_group_moderator','is_group_staff',
--       'set_group_member_role','approve_group_post','approve_group_join_request');
-- select policyname, cmd from pg_policies
--   where tablename in ('group_members','group_join_requests','posts')
--     and policyname like '%staff%' or policyname like '%group%';
