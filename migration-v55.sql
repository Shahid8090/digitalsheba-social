-- ============================================================================
-- DigitalSheba migration v55 (batch-4 B8: groups + pages + events bug hunt)
--  ১) CRITICAL: public গ্রুপে নিজে যোগ দিতে role='admin' বসানো যেত —
--     তারপর গ্রুপ সম্পাদনা/সদস্য অপসারণ সবই তার হাতে। একইভাবে গ্রুপ/পেজ
--     অ্যাডমিন created_by বদলে নিজেকে নির্মাতা বানিয়ে গ্রুপ/পেজ দখল
--     (delete সহ) করতে পারত, পেজ অ্যাডমিন নির্মাতাকেও সরাতে পারত,
--     গ্রুপ অ্যাডমিন নির্মাতার সদস্যপদ মুছতে পারত।
--  ২) private গ্রুপের সদস্য-তালিকা API দিয়ে সবাই (anon সহ) পড়তে পারত;
--     groups/pages/events/rsvps/followers-ও anon-খোলা ছিল।
--  ৩) সদস্য না হয়েও যেকোনো (private সহ) গ্রুপে পোস্ট করা যেত; একই
--     পোস্টে group_id+page_id দুটোই বসানো যেত; পোস্ট edit করে অন্য
--     গ্রুপ/পেজে সরানো যেত।
--  ৪) join request public গ্রুপে/সদস্য থাকা অবস্থায়ও বসত; approve ছিল
--     দুই ধাপে (insert+delete) — মাঝখানে ব্যর্থ হলে অনুরোধ আটকে যেত।
--     এখন atomic RPC। গ্রুপ public হলে পুরনো অনুরোধ পরিষ্কার হয়।
--  ৫) guard trigger: নাম/বিবরণের দৈর্ঘ্য (UI maxlength-এর সমান), cover/
--     avatar শুধু নিজের storage-এর, id/created_by/created_at জমাট,
--     banned/blocked চেক, অতীতে ইভেন্ট তৈরি নয়, শেষ ইভেন্টে RSVP নয়।
--  ৬) সাইট-অ্যাডমিন ইভেন্ট edit UI দেখত কিন্তু RLS-এ নীরবে ০ সারি হতো —
--     এখন events_update_admin পলিসি আছে।
--  ৭) group_member_counts / page_follower_counts RPC (private গ্রুপের
--     সদস্য-সংখ্যা তালিকায় ঠিক দেখাতে, সদস্য-তালিকা না খুলে)।
--  ৮) পুরনো ডেটা পরিষ্কার: নির্মাতা ছাড়া গ্রুপ-অ্যাডমিন (promote ফিচারই
--     নেই — ওগুলো exploit) member-এ নামে; public গ্রুপের/সদস্যের ঝুলন্ত
--     join request মোছে; group+page দুটোই থাকা পোস্টে page_id ওঠে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) helper (definer — পলিসির ভেতর recursion এড়াতে) -------------------------
create or replace function public.is_group_member(p_gid uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_gid is not null and p_uid is not null and exists (
    select 1 from public.group_members gm
    where gm.group_id = p_gid and gm.user_id = p_uid);
$$;
create or replace function public.is_group_admin(p_gid uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_gid is not null and p_uid is not null and exists (
    select 1 from public.group_members gm
    where gm.group_id = p_gid and gm.user_id = p_uid and gm.role = 'admin');
$$;
revoke all on function public.is_group_member(uuid, uuid) from public, anon;
revoke all on function public.is_group_admin(uuid, uuid) from public, anon;
grant execute on function public.is_group_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_admin(uuid, uuid) to authenticated;
revoke all on function public.is_page_admin(uuid, uuid) from public, anon;
grant execute on function public.is_page_admin(uuid, uuid) to authenticated;

-- ২) পুরনো ডেটা পরিষ্কার -------------------------------------------------------
update public.group_members gm set role = 'member'
where gm.role = 'admin'
  and not exists (select 1 from public.groups g
                  where g.id = gm.group_id and g.created_by = gm.user_id);
delete from public.group_join_requests jr
where exists (select 1 from public.groups g
              where g.id = jr.group_id and coalesce(g.privacy, 'public') <> 'private')
   or exists (select 1 from public.group_members gm
              where gm.group_id = jr.group_id and gm.user_id = jr.user_id);
update public.posts set page_id = null
where group_id is not null and page_id is not null;
update public.posts set visibility = 'public'
where (group_id is not null or page_id is not null)
  and coalesce(visibility, 'public') <> 'public';

-- ৩) groups guard --------------------------------------------------------------
create or replace function public.groups_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 60 then
    raise exception 'group name must be 1-60 characters';
  end if;
  if char_length(coalesce(new.description, '')) > 300
     or char_length(coalesce(new.rules, '')) > 2000 then
    raise exception 'group description/rules too long';
  end if;
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.created_at := now();
    if auth.uid() is not null then
      if new.created_by <> auth.uid() then raise exception 'creator must be yourself'; end if;
      if public.is_banned_user(auth.uid()) then raise exception 'account unavailable'; end if;
    end if;
    return new;
  end if;
  if new.id <> old.id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'group identity cannot change';
  end if;
  -- public হয়ে গেলে ঝুলন্ত join request-এর মানে নেই (সরাসরি যোগ দেওয়া যায়)
  if coalesce(old.privacy, 'public') = 'private'
     and coalesce(new.privacy, 'public') <> 'private' then
    delete from public.group_join_requests where group_id = old.id;
  end if;
  return new;
end $$;
drop trigger if exists groups_guard_trg on public.groups;
create trigger groups_guard_trg before insert or update on public.groups
  for each row execute function public.groups_guard();

-- ৪) group_members guard + পলিসি ----------------------------------------------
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
    -- role: admin শুধু নির্মাতার নিজের প্রথম সারি; বাকি সবাই member
    if new.role = 'admin' and not (new.user_id = v_creator and auth.uid() = v_creator) then
      raise exception 'only the group creator can be admin';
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
  -- সদস্য হয়ে গেলে তার ঝুলন্ত join request আর থাকে না
  delete from public.group_join_requests
   where group_id = new.group_id and user_id = new.user_id;
  return new;
end $$;
drop trigger if exists group_members_guard_trg on public.group_members;
create trigger group_members_guard_trg before insert on public.group_members
  for each row execute function public.group_members_guard();

drop policy if exists "groups_select_all" on public.groups;
create policy "groups_select_all" on public.groups for select
  using (auth.uid() is not null);
drop policy if exists "groups_update_owner_or_admin" on public.groups;
create policy "groups_update_owner_or_admin" on public.groups for update
  using (auth.uid() = created_by or public.is_group_admin(id, auth.uid()))
  with check (auth.uid() = created_by or public.is_group_admin(id, auth.uid()));

drop policy if exists "group_members_select_all" on public.group_members;
create policy "group_members_select_visible" on public.group_members for select
  using (
    auth.uid() is not null and (
      public.is_admin(auth.uid())
      or public.is_group_member(group_id, auth.uid())
      or exists (select 1 from public.groups g
                 where g.id = group_members.group_id
                   and (coalesce(g.privacy, 'public') <> 'private'
                        or g.created_by = auth.uid()))
    ));
drop policy if exists "group_members_insert_own_or_admin" on public.group_members;
create policy "group_members_insert_own_or_admin" on public.group_members for insert
  with check (
    (auth.uid() = user_id and role = 'member'
      and exists (select 1 from public.groups g
                  where g.id = group_members.group_id
                    and coalesce(g.privacy, 'public') <> 'private'))
    or (auth.uid() = user_id and role = 'admin'
      and exists (select 1 from public.groups g
                  where g.id = group_members.group_id and g.created_by = auth.uid()))
    or (role = 'member' and public.is_group_admin(group_id, auth.uid()))
  );
drop policy if exists "group_members_delete_own_or_admin" on public.group_members;
create policy "group_members_delete_own_or_admin" on public.group_members for delete
  using (
    -- নিজে ছাড়া (নির্মাতা নয়) / নির্মাতা অন্যকে সরায় /
    -- অ্যাডমিন শুধু সাধারণ সদস্য সরায় (নির্মাতা/অন্য অ্যাডমিন নয়)
    (auth.uid() = user_id and not exists (
       select 1 from public.groups g
       where g.id = group_members.group_id and g.created_by = auth.uid()))
    or (user_id <> auth.uid() and exists (
       select 1 from public.groups g
       where g.id = group_members.group_id and g.created_by = auth.uid()))
    or (role = 'member' and public.is_group_admin(group_id, auth.uid())
        and not exists (select 1 from public.groups g
                        where g.id = group_members.group_id
                          and g.created_by = group_members.user_id))
  );

-- ৫) join request guard + atomic approve RPC -----------------------------------
create or replace function public.group_join_requests_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_creator uuid; v_privacy text;
begin
  new.id := gen_random_uuid();
  new.created_at := now();
  select created_by, coalesce(privacy, 'public') into v_creator, v_privacy
    from public.groups where id = new.group_id;
  if v_creator is null then raise exception 'group not found'; end if;
  if auth.uid() is not null then
    if new.user_id <> auth.uid() then raise exception 'request must be your own'; end if;
    if v_privacy <> 'private' then raise exception 'public group can be joined directly'; end if;
    if public.is_group_member(new.group_id, auth.uid()) then
      raise exception 'already a member';
    end if;
    if public.is_banned_user(auth.uid()) then raise exception 'account unavailable'; end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = auth.uid() and b.blocked_id = v_creator)
                  or (b.blocker_id = v_creator and b.blocked_id = auth.uid())) then
      raise exception 'blocked';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists group_join_requests_guard_trg on public.group_join_requests;
create trigger group_join_requests_guard_trg before insert on public.group_join_requests
  for each row execute function public.group_join_requests_guard();

create or replace function public.approve_group_join_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare r public.group_join_requests%rowtype; v_creator uuid;
begin
  if auth.uid() is null or p_request_id is null then return false; end if;
  select * into r from public.group_join_requests where id = p_request_id for update;
  if not found then return false; end if;
  select created_by into v_creator from public.groups where id = r.group_id;
  if v_creator is null then return false; end if;
  if auth.uid() <> v_creator and not public.is_group_admin(r.group_id, auth.uid()) then
    raise exception 'only a group admin can approve requests';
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

-- ৬) pages guard + পলিসি --------------------------------------------------------
create or replace function public.pages_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 60 then
    raise exception 'page name must be 1-60 characters';
  end if;
  if char_length(coalesce(new.category, '')) > 60
     or char_length(coalesce(new.about, '')) > 300 then
    raise exception 'page category/about too long';
  end if;
  if auth.uid() is not null then
    if new.avatar_url is not null
       and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
       and position('/storage/v1/object/public/media/' || auth.uid()::text || '/page-avatar-' in new.avatar_url) = 0 then
      raise exception 'page avatar must be your own upload';
    end if;
    if new.cover_url is not null
       and (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url)
       and position('/storage/v1/object/public/media/' || auth.uid()::text || '/page-cover-' in new.cover_url) = 0 then
      raise exception 'page cover must be your own upload';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.created_at := now();
    if auth.uid() is not null then
      if new.created_by <> auth.uid() then raise exception 'creator must be yourself'; end if;
      if public.is_banned_user(auth.uid()) then raise exception 'account unavailable'; end if;
    end if;
    return new;
  end if;
  if new.id <> old.id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'page identity cannot change';
  end if;
  return new;
end $$;
drop trigger if exists pages_guard_trg on public.pages;
create trigger pages_guard_trg before insert or update on public.pages
  for each row execute function public.pages_guard();

create or replace function public.page_admins_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.id := gen_random_uuid();
  new.created_at := now();
  if auth.uid() is not null then
    if public.is_banned_user(auth.uid()) or public.is_banned_user(new.user_id) then
      raise exception 'account unavailable';
    end if;
    if auth.uid() <> new.user_id and exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = new.user_id)
         or (b.blocker_id = new.user_id and b.blocked_id = auth.uid())) then
      raise exception 'blocked';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists page_admins_guard_trg on public.page_admins;
create trigger page_admins_guard_trg before insert on public.page_admins
  for each row execute function public.page_admins_guard();

create or replace function public.page_followers_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.id := gen_random_uuid();
  new.created_at := now();
  if auth.uid() is not null and public.is_banned_user(auth.uid()) then
    raise exception 'account unavailable';
  end if;
  return new;
end $$;
drop trigger if exists page_followers_guard_trg on public.page_followers;
create trigger page_followers_guard_trg before insert on public.page_followers
  for each row execute function public.page_followers_guard();

drop policy if exists "pages_select_all" on public.pages;
create policy "pages_select_all" on public.pages for select
  using (auth.uid() is not null);
drop policy if exists "page_admins_select_all" on public.page_admins;
create policy "page_admins_select_all" on public.page_admins for select
  using (auth.uid() is not null);
-- অ্যাডমিন যোগ শুধু নির্মাতা (UI-এর নিয়মই সার্ভারে); নির্মাতার নিজের
-- প্রথম সারিও এতে চলে
drop policy if exists "page_admins_insert_admin" on public.page_admins;
create policy "page_admins_insert_creator" on public.page_admins for insert
  with check (exists (select 1 from public.pages p
                      where p.id = page_admins.page_id
                        and p.created_by = auth.uid()));
drop policy if exists "page_admins_delete_admin_or_self" on public.page_admins;
create policy "page_admins_delete_creator_or_self" on public.page_admins for delete
  using (
    public.is_admin(auth.uid())
    or (user_id <> auth.uid() and exists (
          select 1 from public.pages p
          where p.id = page_admins.page_id and p.created_by = auth.uid()))
    or (auth.uid() = user_id and not exists (
          select 1 from public.pages p
          where p.id = page_admins.page_id and p.created_by = auth.uid()))
  );
drop policy if exists "page_followers_select_all" on public.page_followers;
create policy "page_followers_select_all" on public.page_followers for select
  using (auth.uid() is not null);

-- ৭) events guard + পলিসি -------------------------------------------------------
create or replace function public.events_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.title := btrim(coalesce(new.title, ''));
  if char_length(new.title) < 1 or char_length(new.title) > 100 then
    raise exception 'event title must be 1-100 characters';
  end if;
  if char_length(coalesce(new.description, '')) > 500
     or char_length(coalesce(new.location, '')) > 100 then
    raise exception 'event description/location too long';
  end if;
  if new.ends_at is not null and new.ends_at <= new.starts_at then
    raise exception 'event must end after it starts';
  end if;
  if auth.uid() is not null and new.cover_url is not null
     and (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url)
     and position('/storage/v1/object/public/media/' || auth.uid()::text || '/event-cover-' in new.cover_url) = 0 then
    raise exception 'event cover must be your own upload';
  end if;
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.created_at := now();
    if auth.uid() is not null then
      if new.created_by <> auth.uid() then raise exception 'creator must be yourself'; end if;
      if public.is_banned_user(auth.uid()) then raise exception 'account unavailable'; end if;
      if new.starts_at < now() - interval '5 minutes' then
        raise exception 'event cannot start in the past';
      end if;
    end if;
    return new;
  end if;
  if new.id <> old.id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'event identity cannot change';
  end if;
  -- আসন্ন ইভেন্ট অতীতে সরানো নয়; পুরনো ইভেন্টের বিবরণ edit চলবে
  if auth.uid() is not null and new.starts_at is distinct from old.starts_at
     and old.starts_at >= now() and new.starts_at < now() - interval '5 minutes' then
    raise exception 'event cannot start in the past';
  end if;
  return new;
end $$;
drop trigger if exists events_guard_trg on public.events;
create trigger events_guard_trg before insert or update on public.events
  for each row execute function public.events_guard();

create or replace function public.event_rsvps_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_creator uuid; v_starts timestamptz; v_ends timestamptz;
begin
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.created_at := now();
  elsif new.event_id <> old.event_id or new.user_id <> old.user_id then
    raise exception 'rsvp identity cannot change';
  end if;
  select created_by, starts_at, ends_at into v_creator, v_starts, v_ends
    from public.events where id = new.event_id;
  if v_creator is null then raise exception 'event not found'; end if;
  if auth.uid() is not null then
    if new.user_id <> auth.uid() then raise exception 'rsvp must be your own'; end if;
    if public.is_banned_user(auth.uid()) then raise exception 'account unavailable'; end if;
    if coalesce(v_ends, v_starts) < now() then
      raise exception 'event is over';
    end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = auth.uid() and b.blocked_id = v_creator)
                  or (b.blocker_id = v_creator and b.blocked_id = auth.uid())) then
      raise exception 'blocked';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists event_rsvps_guard_trg on public.event_rsvps;
create trigger event_rsvps_guard_trg before insert or update on public.event_rsvps
  for each row execute function public.event_rsvps_guard();

drop policy if exists "events_select_all" on public.events;
create policy "events_select_all" on public.events for select
  using (auth.uid() is not null);
drop policy if exists "events_update_admin" on public.events;
create policy "events_update_admin" on public.events for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
drop policy if exists "event_rsvps_select_all" on public.event_rsvps;
create policy "event_rsvps_select_all" on public.event_rsvps for select
  using (auth.uid() is not null);

-- ৮) গ্রুপ/পেজ পোস্ট: সদস্য/অ্যাডমিন ছাড়া নয়, দুটো একসাথে নয় ---------------
drop policy if exists "posts_insert_own" on public.posts;
create policy "posts_insert_own" on public.posts for insert
  with check (
    auth.uid() = user_id
    and not (group_id is not null and page_id is not null)
    and (group_id is null or public.is_group_member(group_id, auth.uid()))
    and (page_id is null or public.is_page_admin(page_id, auth.uid()))
  );
create or replace function public.posts_group_page_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.group_id is distinct from old.group_id
       or new.page_id is distinct from old.page_id then
      raise exception 'post cannot move between groups/pages';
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
  return new;
end $$;
drop trigger if exists posts_group_page_guard_trg on public.posts;
create trigger posts_group_page_guard_trg before insert or update on public.posts
  for each row execute function public.posts_group_page_guard();

-- ৯) সংখ্যা RPC (তালিকা না খুলে শুধু সংখ্যা) -----------------------------------
create or replace function public.group_member_counts(p_ids uuid[])
returns table (group_id uuid, member_count bigint)
language sql stable security definer set search_path = public as $$
  select gm.group_id, count(*)::bigint
  from public.group_members gm
  where auth.uid() is not null and gm.group_id = any (p_ids)
  group by gm.group_id;
$$;
revoke all on function public.group_member_counts(uuid[]) from public, anon;
grant execute on function public.group_member_counts(uuid[]) to authenticated;
create or replace function public.page_follower_counts(p_ids uuid[])
returns table (page_id uuid, follower_count bigint)
language sql stable security definer set search_path = public as $$
  select pf.page_id, count(*)::bigint
  from public.page_followers pf
  where auth.uid() is not null and pf.page_id = any (p_ids)
  group by pf.page_id;
$$;
revoke all on function public.page_follower_counts(uuid[]) from public, anon;
grant execute on function public.page_follower_counts(uuid[]) to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, policyname, cmd from pg_policies
--   where tablename in ('groups','group_members','group_join_requests',
--     'pages','page_admins','page_followers','events','event_rsvps')
--   order by tablename, policyname;
-- select tgname from pg_trigger where not tgisinternal
--   and tgname like '%guard_trg' order by tgname;
--   -- আশা: events/event_rsvps/group_join_requests/group_members/groups/
--   --       page_admins/page_followers/pages/posts_group_page = ৯টি
-- select proname, prosecdef from pg_proc
--   where pronamespace = 'public'::regnamespace
--     and proname in ('is_group_member','is_group_admin',
--       'approve_group_join_request','group_member_counts',
--       'page_follower_counts');
-- select count(*) from public.group_members gm
--   where gm.role = 'admin' and not exists (
--     select 1 from public.groups g
--     where g.id = gm.group_id and g.created_by = gm.user_id);
--   -- আশা: 0
