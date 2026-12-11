-- ============================================================================
-- DigitalSheba Social — migration v57 (batch-4 B10: profile bug hunt)
-- ১) profiles guard: আগে profiles_update_own শুধু সারি বাঁধত, কলাম নয় —
--    যে কেউ সরাসরি API দিয়ে নিজেকে super_admin/verified/unbanned করতে
--    পারত, username/created_at বদলাতে পারত। এখন BEFORE INSERT/UPDATE
--    guard: role/verified/is_banned/username/id/created_at অ-অ্যাডমিনের
--    জন্য জমাট; অ্যাডমিনও super_admin-কে ছুঁতে/তৈরি করতে পারে না (শুধু
--    super_admin পারে), নিজের role/ban বদলানো যায় না; banned ব্যবহারকারী
--    প্রোফাইল আপডেট করতে পারে না; নাম/bio/শহর/কাজ/শিক্ষা/ওয়েবসাইট/
--    status/gender-এর দৈর্ঘ্য সার্ভারে বাঁধা; avatar/cover শুধু নিজের
--    storage পথের ছবি; show_active বন্ধ থাকলে last_seen জোর করে null।
-- ২) প্রোফাইলের ব্যক্তিগত বিবরণ (bio/city/work/education/website/
--    status_note/gender/hide_read_receipts) column-level গোপন (dob-র
--    মতো, v56): সরাসরি SELECT প্রত্যাহার; get_visible_profile_details
--    RPC শুধু নিজে/অ্যাডমিন/বন্ধু/ফলোয়ার, অথবা public+blocked-নয়+
--    banned-নয় হলেই দেয়। আগে anon key দিয়েই private/blocked/banned
--    সবার bio/intro পড়া যেত — locked UI ছিল শুধু সাজ।
-- ৩) get_profile_counts: follower/following-এ banned/blocked বাদ,
--    post count দর্শকের দেখা-যাওয়া পোস্টই (can_view_post)।
-- ৪) albums: RLS-এ block/banned বাদ, private মালিকের public অ্যালবাম
--    বন্ধুও দেখে (আগে শুধু ফলোয়ার — ক্লায়েন্টের সঙ্গে মিলত না);
--    album_items guard: ছবি হয় নিজের পোস্টের, নয় নিজের albums
--    ফোল্ডারের — অন্যের private ছবি public অ্যালবামে পুনঃপ্রকাশ নয়;
--    cover হয় খালি, নয় অ্যালবামের আইটেম/নিজের albums পথ; অ্যালবাম
--    সর্বোচ্চ ৫০, আইটেম সর্বোচ্চ ২০০ (advisory lock সহ); banned লেখা নয়।
-- ৫) highlights.cover_url column গোপন (only_me আইটেমের কভার API দিয়ে
--    ফাঁস হতো; ক্লায়েন্ট এখন দৃশ্যমান আইটেম থেকেই কভার আঁকে);
--    highlights/albums লেখায় banned বাদ।
-- ৬) profile_views/post_views guard: view_day/viewed_at সার্ভার বসায়
--    (Asia/Dhaka দিন), blocked/banned ভিউ লেখা যায় না, update-এ শুধু
--    viewed_at তাজা হয় — সারি অন্য প্রোফাইলে/দিনে সরানো যায় না।
-- ৭) verification_requests guard (status/decided_* সার্ভার বসায়,
--    verified/banned অনুরোধ নয়, প্রত্যাখ্যানের পর ৭ দিন cooldown) +
--    decide_verification RPC: pending-শর্তসহ atomic সিদ্ধান্ত + ব্যাজ +
--    নোটিফিকেশন এক লেনদেনে (cancel/দুই-অ্যাডমিন race শেষ)।
-- ৮) reports: reported_user_id (প্রোফাইল রিপোর্ট), post_id nullable,
--    অন্তত একটা লক্ষ্য থাকতেই হবে; guard: নিজেকে রিপোর্ট নয়, reason
--    সীমিত, একই লক্ষ্যে খোলা duplicate নয়, status/created_at সার্ভারের।
-- ৯) anon_questions: লগইন-করা প্রশ্নকারী blocked/banned হলে প্রশ্ন নয়
--    (অতিথির ক্ষেত্রে আগের মতোই — পরিচয়ই থাকে না); banned লক্ষ্য নয়।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) profiles guard ----------------------------------------------------------
create or replace function public.profiles_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_is_admin boolean := false;
  v_is_super boolean := false;
begin
  -- service/SQL-editor পথ (auth.uid() null) — রক্ষণাবেক্ষণের জন্য খোলা;
  -- RLS insert/update পলিসি anon-কে এই পথে আসতেই দেয় না।
  if v_actor is null then
    return new;
  end if;
  select p.role into v_actor_role from public.profiles p where p.id = v_actor;
  v_is_admin := coalesce(v_actor_role, 'user') in ('admin', 'super_admin');
  v_is_super := coalesce(v_actor_role, 'user') = 'super_admin';

  if tg_op = 'INSERT' then
    if not v_is_admin then
      new.role := 'user';
      new.verified := false;
      new.is_banned := false;
      new.created_at := now();
    end if;
    if new.username is null or new.username !~ '^[a-z0-9_.]{3,24}$' then
      raise exception 'invalid username';
    end if;
  else
    -- পরিচয়-কলাম কারও জন্যই বদলায় না (অ্যাডমিন username বদলাতে পারে)
    if new.id is distinct from old.id then
      raise exception 'profile id cannot change';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'created_at cannot change';
    end if;
    if new.username is distinct from old.username then
      if not v_is_admin then
        raise exception 'username cannot change';
      end if;
      if new.username !~ '^[a-z0-9_.]{3,24}$' then
        raise exception 'invalid username';
      end if;
    end if;
    if not v_is_admin then
      if new.role is distinct from old.role
         or new.verified is distinct from old.verified
         or new.is_banned is distinct from old.is_banned then
        raise exception 'protected profile fields cannot change';
      end if;
      if old.is_banned then
        raise exception 'banned account cannot update profile';
      end if;
    else
      -- অ্যাডমিন: super_admin-কে শুধু super_admin-ই ছোঁবে/তৈরি করবে;
      -- নিজের role/ban নিজে বদলানো নয় (lockout/আত্ম-উন্নতি রোধ)
      if (old.role = 'super_admin' or new.role = 'super_admin') and not v_is_super then
        if new.role is distinct from old.role
           or new.verified is distinct from old.verified
           or new.is_banned is distinct from old.is_banned
           or new.username is distinct from old.username then
          raise exception 'only super_admin can modify a super_admin';
        end if;
      end if;
      if v_actor = old.id and (new.role is distinct from old.role
         or new.is_banned is distinct from old.is_banned) then
        raise exception 'cannot change your own role or ban state';
      end if;
      if new.role not in ('user', 'admin', 'super_admin') then
        raise exception 'invalid role';
      end if;
    end if;
  end if;

  -- দৈর্ঘ্য/আকার (ক্লায়েন্ট maxlength-এর সার্ভার-আয়না)
  if new.name is null or char_length(btrim(new.name)) < 1 or char_length(new.name) > 60 then
    raise exception 'invalid name';
  end if;
  if char_length(coalesce(new.bio, '')) > 200
     or char_length(coalesce(new.city, '')) > 80
     or char_length(coalesce(new.work, '')) > 80
     or char_length(coalesce(new.education, '')) > 80
     or char_length(coalesce(new.website, '')) > 120
     or char_length(coalesce(new.status_note, '')) > 60
     or char_length(coalesce(new.gender, '')) > 30 then
    raise exception 'profile field too long';
  end if;
  if new.dob is not null and (new.dob > (now() at time zone 'Asia/Dhaka')::date
     or new.dob < date '1900-01-01') then
    raise exception 'invalid date of birth';
  end if;
  -- avatar/cover: শুধু নিজের storage পথ (বাইরের tracking/অশ্লীল ছবি নয়);
  -- আগের মান অপরিবর্তিত থাকলে যাচাই নয় (পুরনো ডেটা আটকায় না)
  if new.avatar_url is not null
     and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
     and position('/storage/v1/object/public/media/' || new.id::text || '/avatar-' in new.avatar_url) = 0 then
    raise exception 'avatar must be your own uploaded photo';
  end if;
  if new.cover_url is not null
     and (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url)
     and position('/storage/v1/object/public/media/' || new.id::text || '/cover-' in new.cover_url) = 0 then
    raise exception 'cover must be your own uploaded photo';
  end if;
  -- active status বন্ধ = last_seen থাকবেই না
  if coalesce(new.show_active, true) = false then
    new.last_seen := null;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_trg on public.profiles;
create trigger profiles_guard_trg
  before insert or update on public.profiles
  for each row execute function public.profiles_guard();

-- ২) ব্যক্তিগত বিবরণ column-level গোপন + RPC ---------------------------------
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles'
    and column_name not in ('dob', 'bio', 'city', 'work', 'education',
                            'website', 'status_note', 'gender',
                            'hide_read_receipts');
  execute 'revoke select on public.profiles from anon, authenticated';
  execute 'grant select (' || v_cols || ') on public.profiles to anon, authenticated';
end $$;

create or replace function public.get_visible_profile_details(p_ids uuid[])
returns table (id uuid, bio text, city text, work text, education text,
               website text, status_note text, gender text,
               hide_read_receipts boolean)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.bio, p.city, p.work, p.education, p.website,
         p.status_note, p.gender, p.hide_read_receipts
  from public.profiles p
  where p.id = any (p_ids)
    and auth.uid() is not null
    and (
      p.id = auth.uid()
      or public.is_admin(auth.uid())
      or (
        not p.is_banned
        and not public.is_banned_user(auth.uid())
        and not exists (
          select 1 from public.blocks bl
          where (bl.blocker_id = auth.uid() and bl.blocked_id = p.id)
             or (bl.blocker_id = p.id and bl.blocked_id = auth.uid())
        )
        and (
          not coalesce(p.is_private, false)
          or exists (select 1 from public.follows f
                     where f.follower_id = auth.uid() and f.following_id = p.id)
          or public.is_friend_of(auth.uid(), p.id)
        )
      )
    );
$$;
revoke all on function public.get_visible_profile_details(uuid[]) from public, anon;
grant execute on function public.get_visible_profile_details(uuid[]) to authenticated;

-- ৩) সঠিক প্রোফাইল গণনা ------------------------------------------------------
create or replace function public.get_profile_counts(p_user_id uuid)
returns table (followers bigint, following bigint, posts bigint)
language sql
security definer
set search_path = public
stable
as $$
  select
    (select count(*) from public.follows f
       join public.profiles p on p.id = f.follower_id
      where f.following_id = p_user_id and not p.is_banned
        and not exists (select 1 from public.blocks bl
                        where (bl.blocker_id = auth.uid() and bl.blocked_id = f.follower_id)
                           or (bl.blocker_id = f.follower_id and bl.blocked_id = auth.uid()))),
    (select count(*) from public.follows f
       join public.profiles p on p.id = f.following_id
      where f.follower_id = p_user_id and not p.is_banned
        and not exists (select 1 from public.blocks bl
                        where (bl.blocker_id = auth.uid() and bl.blocked_id = f.following_id)
                           or (bl.blocker_id = f.following_id and bl.blocked_id = auth.uid()))),
    (select count(*) from public.posts po
      where po.user_id = p_user_id
        and public.can_view_post(po.id, auth.uid()));
$$;
revoke all on function public.get_profile_counts(uuid) from public, anon;
grant execute on function public.get_profile_counts(uuid) to authenticated;

-- ৪) albums RLS + guard --------------------------------------------------------
create or replace function public.can_view_album_row(p_album_id uuid, p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.albums a
    join public.profiles owner on owner.id = a.user_id
    where a.id = p_album_id
      and (
        a.user_id = p_uid
        or public.is_admin(p_uid)
        or (
          p_uid is not null
          and not owner.is_banned
          and not public.is_banned_user(p_uid)
          and not exists (
            select 1 from public.blocks bl
            where (bl.blocker_id = p_uid and bl.blocked_id = a.user_id)
               or (bl.blocker_id = a.user_id and bl.blocked_id = p_uid)
          )
          and (
            (a.privacy = 'public' and (
              not coalesce(owner.is_private, false)
              or exists (select 1 from public.follows f
                         where f.follower_id = p_uid and f.following_id = a.user_id)
              or public.is_friend_of(p_uid, a.user_id)
            ))
            or (a.privacy = 'friends' and public.is_friend_of(p_uid, a.user_id))
          )
        )
      )
  );
$$;
revoke all on function public.can_view_album_row(uuid, uuid) from public, anon;
grant execute on function public.can_view_album_row(uuid, uuid) to authenticated;

drop policy if exists "albums_select_visible" on public.albums;
create policy "albums_select_visible" on public.albums for select using (
  public.can_view_album_row(id, auth.uid())
);
drop policy if exists "album_items_select_visible" on public.album_items;
create policy "album_items_select_visible" on public.album_items for select using (
  public.can_view_album_row(album_id, auth.uid())
);
drop policy if exists "albums_insert_own" on public.albums;
create policy "albums_insert_own" on public.albums for insert with check (
  auth.uid() = user_id and not public.is_banned_user(auth.uid())
);
drop policy if exists "albums_update_own" on public.albums;
create policy "albums_update_own" on public.albums for update
  using (auth.uid() = user_id and not public.is_banned_user(auth.uid()))
  with check (auth.uid() = user_id);
drop policy if exists "album_items_insert_own" on public.album_items;
create policy "album_items_insert_own" on public.album_items for insert with check (
  not public.is_banned_user(auth.uid())
  and exists (select 1 from public.albums a
              where a.id = album_items.album_id and a.user_id = auth.uid())
);
drop policy if exists "album_items_delete_own" on public.album_items;
create policy "album_items_delete_own" on public.album_items for delete using (
  exists (select 1 from public.albums a
          where a.id = album_items.album_id and a.user_id = auth.uid())
);

create or replace function public.albums_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('albums:' || new.user_id::text));
    if (select count(*) from public.albums where user_id = new.user_id) >= 50 then
      raise exception 'album limit reached';
    end if;
    new.created_at := now();
  else
    if new.id is distinct from old.id or new.user_id is distinct from old.user_id
       or new.created_at is distinct from old.created_at then
      raise exception 'album identity cannot change';
    end if;
  end if;
  if char_length(btrim(coalesce(new.title, ''))) < 1 then
    raise exception 'album title required';
  end if;
  -- cover: খালি, নিজের albums পথ, অথবা এই অ্যালবামেরই আইটেম
  if new.cover_url is not null
     and position('/storage/v1/object/public/media/' || new.user_id::text || '/albums/' in new.cover_url) = 0
     and not exists (select 1 from public.album_items it
                     where it.album_id = new.id and it.image_url = new.cover_url)
     and not exists (select 1 from public.posts po
                     where po.user_id = new.user_id
                       and (po.image_url = new.cover_url
                            or exists (select 1 from public.post_images pi
                                       where pi.post_id = po.id
                                         and pi.image_url = new.cover_url))) then
    raise exception 'album cover must be one of its photos';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists albums_guard_trg on public.albums;
create trigger albums_guard_trg
  before insert or update on public.albums
  for each row execute function public.albums_guard();

create or replace function public.album_items_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  if auth.uid() is null then return new; end if;
  select a.user_id into v_owner from public.albums a where a.id = new.album_id;
  if v_owner is null or v_owner <> auth.uid() then
    raise exception 'not your album';
  end if;
  perform pg_advisory_xact_lock(hashtext('album_items:' || new.album_id::text));
  if (select count(*) from public.album_items where album_id = new.album_id) >= 200 then
    raise exception 'album is full';
  end if;
  -- ছবি হয় নিজের albums ফোল্ডারের আপলোড, নয় নিজের পোস্টের ছবি
  -- (post_id থাকলে সেই পোস্টেরই হতে হবে; post_id ছাড়া পোস্টের ছবি
  -- নিলেও মালিকানা যাচাই হয়)
  if position('/storage/v1/object/public/media/' || v_owner::text || '/albums/' in new.image_url) > 0 then
    new.post_id := null;
  elsif exists (
    select 1 from public.posts po
    where po.user_id = v_owner
      and (new.post_id is null or po.id = new.post_id)
      and (po.image_url = new.image_url
           or exists (select 1 from public.post_images pi
                      where pi.post_id = po.id and pi.image_url = new.image_url))
  ) then
    if new.post_id is null then
      select po.id into new.post_id from public.posts po
      where po.user_id = v_owner
        and (po.image_url = new.image_url
             or exists (select 1 from public.post_images pi
                        where pi.post_id = po.id and pi.image_url = new.image_url))
      order by po.created_at desc limit 1;
    end if;
  else
    raise exception 'photo does not belong to you';
  end if;
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists album_items_guard_trg on public.album_items;
create trigger album_items_guard_trg
  before insert on public.album_items
  for each row execute function public.album_items_guard();

-- ৫) highlights cover গোপন + banned লেখা নয় ----------------------------------
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'highlights'
    and column_name <> 'cover_url';
  execute 'revoke select on public.highlights from anon, authenticated';
  execute 'grant select (' || v_cols || ') on public.highlights to anon, authenticated';
end $$;

-- highlights লেখার পলিসিগুলোতে banned বাদ (নাম v34-এর)
drop policy if exists "highlights_insert_own" on public.highlights;
create policy "highlights_insert_own" on public.highlights for insert with check (
  auth.uid() = user_id and not public.is_banned_user(auth.uid())
);
drop policy if exists "highlights_update_own" on public.highlights;
create policy "highlights_update_own" on public.highlights for update
  using (auth.uid() = user_id and not public.is_banned_user(auth.uid()))
  with check (auth.uid() = user_id);
-- highlights পড়ায় banned মালিক বাদ (v51 পলিসির উপর)
drop policy if exists "highlights_select_visible" on public.highlights;
create policy "highlights_select_visible" on public.highlights for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or (
    auth.uid() is not null
    and not public.is_banned_user(user_id)
    and not public.is_banned_user(auth.uid())
    and not exists (
      select 1 from public.blocks bl
      where (bl.blocker_id = auth.uid() and bl.blocked_id = highlights.user_id)
         or (bl.blocker_id = highlights.user_id and bl.blocked_id = auth.uid())
    )
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = highlights.user_id and coalesce(p.is_private, false)
      )
      or exists (
        select 1 from public.follows f
        where f.follower_id = auth.uid() and f.following_id = highlights.user_id
      )
      or public.is_friend_of(auth.uid(), highlights.user_id)
    )
    -- শুধু only_me আইটেমের হাইলাইটের অস্তিত্ব/নামও অন্যের কাছে নয়
    and exists (
      select 1 from public.highlight_items hi
      where hi.highlight_id = highlights.id
        and (hi.audience = 'public'
             or (hi.audience = 'friends'
                 and public.is_friend_of(auth.uid(), highlights.user_id)))
    )
  )
);

-- ৬) profile_views / post_views guard -----------------------------------------
create or replace function public.profile_views_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.viewer_id <> auth.uid() or new.viewer_id = new.profile_id then
      raise exception 'invalid profile view';
    end if;
    if public.is_banned_user(auth.uid()) or public.is_banned_user(new.profile_id)
       or exists (select 1 from public.blocks bl
                  where (bl.blocker_id = auth.uid() and bl.blocked_id = new.profile_id)
                     or (bl.blocker_id = new.profile_id and bl.blocked_id = auth.uid())) then
      raise exception 'profile view not allowed';
    end if;
    new.id := gen_random_uuid();
    new.view_day := (now() at time zone 'Asia/Dhaka')::date;
    new.viewed_at := now();
  else
    if new.id is distinct from old.id or new.viewer_id is distinct from old.viewer_id
       or new.profile_id is distinct from old.profile_id
       or new.view_day is distinct from old.view_day then
      raise exception 'only viewed_at can change';
    end if;
    new.viewed_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists profile_views_guard_trg on public.profile_views;
create trigger profile_views_guard_trg
  before insert or update on public.profile_views
  for each row execute function public.profile_views_guard();

create or replace function public.post_views_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    select po.user_id into v_author from public.posts po where po.id = new.post_id;
    if new.viewer_id <> auth.uid() or v_author is null or v_author = auth.uid()
       or not public.can_view_post(new.post_id, auth.uid()) then
      raise exception 'invalid post view';
    end if;
    new.id := gen_random_uuid();
    new.view_day := (now() at time zone 'Asia/Dhaka')::date;
    new.viewed_at := now();
  else
    if new.id is distinct from old.id or new.viewer_id is distinct from old.viewer_id
       or new.post_id is distinct from old.post_id
       or new.view_day is distinct from old.view_day then
      raise exception 'only viewed_at can change';
    end if;
    new.viewed_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists post_views_guard_trg on public.post_views;
create trigger post_views_guard_trg
  before insert or update on public.post_views
  for each row execute function public.post_views_guard();

-- ৭) verification guard + atomic decide ---------------------------------------
create or replace function public.verification_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.user_id <> auth.uid() then
      raise exception 'cannot request for someone else';
    end if;
    if exists (select 1 from public.profiles p
               where p.id = auth.uid() and (p.verified or p.is_banned)) then
      raise exception 'verification request not allowed';
    end if;
    if exists (select 1 from public.verification_requests vr
               where vr.user_id = auth.uid() and vr.status = 'rejected'
                 and vr.decided_at > now() - interval '7 days') then
      raise exception 'verification cooldown';
    end if;
    new.id := gen_random_uuid();
    new.status := 'pending';
    new.decided_at := null;
    new.decided_by := null;
    new.created_at := now();
    new.note := left(coalesce(new.note, ''), 300);
  end if;
  return new;
end;
$$;
drop trigger if exists verification_requests_guard_trg on public.verification_requests;
create trigger verification_requests_guard_trg
  before insert on public.verification_requests
  for each row execute function public.verification_requests_guard();

create or replace function public.decide_verification(p_request_id uuid, p_approve boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.verification_requests%rowtype;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  if exists (select 1 from public.verification_requests vr
             where vr.id = p_request_id and vr.user_id = auth.uid()) then
    raise exception 'cannot decide your own request';
  end if;
  update public.verification_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now(), decided_by = auth.uid()
   where id = p_request_id and status = 'pending'
  returning * into v_req;
  if not found then
    return false;
  end if;
  if p_approve then
    update public.profiles set verified = true where id = v_req.user_id;
  end if;
  -- সিদ্ধান্তের নোটিফিকেশন একই লেনদেনে (guard আসল সিদ্ধান্ত যাচাই করে)
  begin
    insert into public.notifications (user_id, actor_id, type, detail)
    values (v_req.user_id, auth.uid(), 'verification',
            case when p_approve then 'approved' else 'rejected' end);
  exception when others then
    -- প্রাপকের পছন্দ বন্ধ থাকলে নোটিফিকেশন ছাড়াই সিদ্ধান্ত থাকবে
    null;
  end;
  return true;
end;
$$;
revoke all on function public.decide_verification(uuid, boolean) from public, anon;
grant execute on function public.decide_verification(uuid, boolean) to authenticated;

-- ৮) reports: প্রোফাইল রিপোর্ট + guard -----------------------------------------
alter table public.reports
  add column if not exists reported_user_id uuid
    references public.profiles (id) on delete cascade;
alter table public.reports alter column post_id drop not null;
create index if not exists idx_reports_reported_user
  on public.reports (reported_user_id, created_at desc);
do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.reports'::regclass
                   and conname = 'reports_has_target') then
    alter table public.reports add constraint reports_has_target
      check (post_id is not null or reported_user_id is not null) not valid;
  end if;
end $$;

create or replace function public.reports_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.reporter_id <> auth.uid() or public.is_banned_user(auth.uid()) then
      raise exception 'invalid report';
    end if;
    if new.post_id is null and new.reported_user_id is null then
      raise exception 'report target required';
    end if;
    if new.reported_user_id = auth.uid() then
      raise exception 'cannot report yourself';
    end if;
    if new.post_id is not null then
      select po.user_id into v_author from public.posts po where po.id = new.post_id;
      if v_author is null or v_author = auth.uid()
         or not public.can_view_post(new.post_id, auth.uid()) then
        raise exception 'invalid report';
      end if;
      if new.reported_user_id is not null and new.reported_user_id <> v_author then
        raise exception 'report target mismatch';
      end if;
    end if;
    if char_length(btrim(coalesce(new.reason, ''))) < 1
       or char_length(new.reason) > 100 then
      raise exception 'invalid report reason';
    end if;
    perform pg_advisory_xact_lock(hashtext('reports:' || auth.uid()::text));
    if exists (select 1 from public.reports r
               where r.reporter_id = auth.uid() and r.status = 'open'
                 and ((new.post_id is not null and r.post_id = new.post_id)
                      or (new.post_id is null and r.post_id is null
                          and r.reported_user_id = new.reported_user_id))) then
      raise exception 'already reported';
    end if;
    new.id := gen_random_uuid();
    new.status := 'open';
    new.created_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists reports_guard_trg on public.reports;
create trigger reports_guard_trg
  before insert on public.reports
  for each row execute function public.reports_guard();

-- ৯) anon_questions: blocked/banned প্রশ্নকারী নয় ------------------------------
drop policy if exists anon_questions_insert_anyone on public.anon_questions;
create policy anon_questions_insert_anyone on public.anon_questions
  for insert with check (
    exists (
      select 1 from public.profiles p
      where p.id = target_id and p.ask_enabled and not p.is_banned
    )
    and (auth.uid() is null or (
      not public.is_banned_user(auth.uid())
      and auth.uid() <> target_id
      and not exists (
        select 1 from public.blocks bl
        where (bl.blocker_id = auth.uid() and bl.blocked_id = target_id)
           or (bl.blocker_id = target_id and bl.blocked_id = auth.uid())
      )
    ))
    and char_length(btrim(question)) between 1 and 500
    and answer is null
    and answered_at is null
    and post_id is null
  );

-- যাচাই (আলাদা query হিসেবে চালান):
-- select tgname from pg_trigger where not tgisinternal
--   and tgrelid in ('public.profiles'::regclass, 'public.albums'::regclass,
--     'public.album_items'::regclass, 'public.profile_views'::regclass,
--     'public.post_views'::regclass, 'public.verification_requests'::regclass,
--     'public.reports'::regclass) order by tgname;
-- select has_column_privilege('authenticated','public.profiles','bio','select'),
--        has_column_privilege('authenticated','public.profiles','name','select'),
--        has_column_privilege('authenticated','public.highlights','cover_url','select');
--   -- আশা: false, true, false
-- select proname, prosecdef from pg_proc where proname in
--   ('profiles_guard','get_visible_profile_details','get_profile_counts',
--    'can_view_album_row','albums_guard','album_items_guard',
--    'profile_views_guard','post_views_guard','verification_requests_guard',
--    'decide_verification','reports_guard') order by proname;
