-- ============================================================================
-- DigitalSheba migration v59 — B12 Admin Panel bug hunt.
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- Fixes (three parallel audits + admin2-probe FAIL):
--  1) Banned admin/super_admin kept full API powers (is_admin/is_super_admin
--     checked role only).
--  2) Plain admin could via direct API: DELETE any profile incl. super_admin,
--     promote/demote/ban other admins, deface the super_admin profile,
--     change site_settings (maintenance/signups/name), forge admin_audit
--     rows as anyone backdated, and bypass decide_verification by direct
--     UPDATE. verification_reject audit rows always failed the CHECK.
--  3) Account erase was ~25 client deletes, none row-checked, non-atomic —
--     a mid-sequence error left a half-erased account (admin2-probe FAIL).
--     Now one super-only SECURITY DEFINER RPC (modelled on v38), audit row
--     written inside the same transaction. Group/page delete likewise.
--  4) Admin deletes orphaned storage files (public URLs stayed live) and
--     story delete left highlight copies. Admin storage-delete policy +
--     highlight_items admin delete; client removes files.
--  5) Dashboard counts were RLS-filtered (plain admin "total messages" =
--     own only) and badges capped at loaded rows. admin_dashboard_counts()
--     returns true totals + open reports + pending verifications.
--  6) Deleting a reported post cascade-deleted the report itself, so the
--     "resolved" update hit 0 rows. reports.post_id FK -> ON DELETE SET NULL.
--  7) Anon questions had no admin moderation (B11 residual): admin
--     select/delete policies (client tab added in v8.59).
--  8) Signups-closed was client-only: profile INSERT now rejected for
--     non-admins while signups are closed. Maintenance stays client-gated
--     for active sessions (honest limit; settings now refresh client-side).
-- ============================================================================

-- ১) is_admin / is_super_admin: banned হলে ক্ষমতা নেই --------------------------
create or replace function public.is_admin(uid uuid)
returns boolean language sql security definer set search_path = public stable
as $$
  select exists (select 1 from public.profiles p
    where p.id = uid and p.role in ('admin', 'super_admin')
      and not coalesce(p.is_banned, false));
$$;
create or replace function public.is_super_admin(uid uuid)
returns boolean language sql security definer set search_path = public stable
as $$
  select exists (select 1 from public.profiles p
    where p.id = uid and p.role = 'super_admin'
      and not coalesce(p.is_banned, false));
$$;

-- ২) profiles_guard: ভূমিকা বদল শুধু super; super প্রোফাইলে হাত শুধু super;
--    admin লক্ষ্যের ban/verify শুধু super; নিজের verify নিজে নয়; banned
--    actor admin নয়; signups বন্ধ থাকলে নতুন প্রোফাইল নয় --------------------
create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_actor_banned boolean := false;
  v_is_admin boolean := false;
  v_is_super boolean := false;
begin
  if v_actor is null then
    return new;
  end if;
  select p.role, coalesce(p.is_banned, false) into v_actor_role, v_actor_banned
    from public.profiles p where p.id = v_actor;
  v_is_admin := coalesce(v_actor_role, 'user') in ('admin', 'super_admin')
                and not v_actor_banned;
  v_is_super := coalesce(v_actor_role, 'user') = 'super_admin'
                and not v_actor_banned;

  if tg_op = 'INSERT' then
    if not v_is_admin then
      new.role := 'user';
      new.verified := false;
      new.is_banned := false;
      new.created_at := now();
      -- signups বন্ধ: সরাসরি API দিয়েও নতুন প্রোফাইল খোলা যাবে না
      if exists (select 1 from public.site_settings s
                 where s.key = 'signups' and s.value = 'closed') then
        raise exception 'signups are closed';
      end if;
    else
      if new.role = 'super_admin' and not v_is_super then
        raise exception 'only super_admin can create a super_admin';
      end if;
      if new.role = 'admin' and not v_is_super then
        raise exception 'only super_admin can create an admin';
      end if;
    end if;
    if new.username is null or new.username !~ '^[a-z0-9_.]{3,24}$' then
      raise exception 'invalid username';
    end if;
  else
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
      -- super_admin-এর প্রোফাইলের যেকোনো বদল শুধু super_admin-ই করবে
      if old.role = 'super_admin' and not v_is_super
         and to_jsonb(new) is distinct from to_jsonb(old) then
        raise exception 'only super_admin can modify a super_admin';
      end if;
      -- ভূমিকার যেকোনো বদল শুধু super_admin (admin বানানো/সরানোসহ)
      if new.role is distinct from old.role and not v_is_super then
        raise exception 'only super_admin can change roles';
      end if;
      -- admin লক্ষ্যের ban/verify বদল শুধু super_admin
      if old.role = 'admin' and not v_is_super
         and (new.is_banned is distinct from old.is_banned
              or new.verified is distinct from old.verified) then
        raise exception 'only super_admin can ban or verify an admin';
      end if;
      -- নিজের verified নিজে বদলানো নয় (super_admin ছাড়া)
      if v_actor = old.id and not v_is_super
         and new.verified is distinct from old.verified then
        raise exception 'cannot change your own verified state';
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

-- প্রোফাইল মোছা: শুধু super_admin, নিজেকে নয়, super_admin-কে নয়
drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin" on public.profiles
  for delete using (public.is_super_admin(auth.uid())
                    and id <> auth.uid() and role <> 'super_admin');

-- ৩) site_settings: লেখা শুধু super_admin + key/value guard ------------------
drop policy if exists "site_settings_insert_admin" on public.site_settings;
create policy "site_settings_insert_admin" on public.site_settings
  for insert with check (public.is_super_admin(auth.uid()));
drop policy if exists "site_settings_update_admin" on public.site_settings;
create policy "site_settings_update_admin" on public.site_settings
  for update using (public.is_super_admin(auth.uid()))
  with check (public.is_super_admin(auth.uid()));

create or replace function public.site_settings_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_super_admin(auth.uid()) then
    raise exception 'super_admin only';
  end if;
  if new.key not in ('site_name', 'announcement', 'maintenance', 'signups') then
    raise exception 'unknown setting key';
  end if;
  if new.key = 'site_name' and (new.value is null
     or char_length(btrim(new.value)) < 1 or char_length(new.value) > 40) then
    raise exception 'invalid site name';
  end if;
  if new.key = 'announcement' and char_length(coalesce(new.value, '')) > 200 then
    raise exception 'announcement too long';
  end if;
  if new.key = 'maintenance' and coalesce(new.value, '') not in ('on', 'off') then
    raise exception 'invalid maintenance value';
  end if;
  if new.key = 'signups' and coalesce(new.value, '') not in ('open', 'closed') then
    raise exception 'invalid signups value';
  end if;
  return new;
end;
$$;
drop trigger if exists site_settings_guard_trg on public.site_settings;
create trigger site_settings_guard_trg
  before insert or update on public.site_settings
  for each row execute function public.site_settings_guard();

-- ৪) admin_audit: verification_reject + নতুন action; জালিয়াতি বন্ধ -----------
alter table public.admin_audit drop constraint if exists admin_audit_action_check;
alter table public.admin_audit add constraint admin_audit_action_check
  check (action in (
    'user_ban', 'user_unban', 'verify', 'unverify', 'role_change',
    'profile_edit', 'content_delete', 'account_delete', 'settings_change',
    'post_delete', 'story_delete', 'group_delete', 'page_delete',
    'report_dismiss', 'verification_reject', 'anon_question_delete',
    'comment_delete'
  ));

create or replace function public.admin_audit_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    return new; -- SQL editor / RPC-ভেতরের লেখা
  end if;
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  new.id := gen_random_uuid();
  new.actor_id := auth.uid();
  new.created_at := now();
  new.detail := left(coalesce(new.detail, ''), 500);
  new.target_type := left(coalesce(new.target_type, ''), 40);
  if (select count(*) from public.admin_audit a
      where a.actor_id = auth.uid()
        and a.created_at > now() - interval '1 hour') >= 600 then
    raise exception 'audit rate limit';
  end if;
  return new;
end;
$$;
drop trigger if exists admin_audit_guard_trg on public.admin_audit;
create trigger admin_audit_guard_trg
  before insert on public.admin_audit
  for each row execute function public.admin_audit_guard();

-- ৫) reports: শুধু status বদল (open -> resolved/dismissed), পরিচয় জমাট -------
create or replace function public.reports_update_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.id is distinct from old.id
     or new.reporter_id is distinct from old.reporter_id
     or (new.post_id is distinct from old.post_id
         and not (new.post_id is null and old.post_id is not null))
     or new.reported_user_id is distinct from old.reported_user_id
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'report identity cannot change';
  end if;
  if new.status is distinct from old.status then
    if not public.is_admin(auth.uid()) then
      raise exception 'admin only';
    end if;
    if old.status <> 'open' or new.status not in ('resolved', 'dismissed') then
      raise exception 'report already handled';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists reports_update_guard_trg on public.reports;
create trigger reports_update_guard_trg
  before update on public.reports
  for each row execute function public.reports_update_guard();

-- রিপোর্ট করা পোস্ট মুছলে রিপোর্ট সারি থাকবে (resolved রেকর্ড হিসেবে);
-- has_target চেক শুধু open রিপোর্টের জন্য (resolved সারির post_id null হতে পারে)
alter table public.reports drop constraint if exists reports_has_target;
alter table public.reports add constraint reports_has_target
  check (post_id is not null or reported_user_id is not null
         or status <> 'open') not valid;
do $$
declare v_con text;
begin
  select con.conname into v_con
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
   where nsp.nspname = 'public' and rel.relname = 'reports'
     and con.contype = 'f'
     and pg_get_constraintdef(con.oid) like '%REFERENCES posts%';
  if v_con is not null then
    execute format('alter table public.reports drop constraint %I', v_con);
  end if;
  alter table public.reports
    add constraint reports_post_id_fkey
    foreign key (post_id) references public.posts (id) on delete set null;
end $$;

-- ৬) verification_requests: সরাসরি UPDATE বন্ধ — শুধু decide RPC -------------
drop policy if exists "verification_requests_update_admin"
  on public.verification_requests;

-- ৭) highlight_items / anon_questions / storage: admin moderation ------------
drop policy if exists "highlight_items_delete_admin" on public.highlight_items;
create policy "highlight_items_delete_admin" on public.highlight_items
  for delete using (public.is_admin(auth.uid()));

drop policy if exists "anon_questions_select_admin" on public.anon_questions;
create policy "anon_questions_select_admin" on public.anon_questions
  for select using (public.is_admin(auth.uid()));
drop policy if exists "anon_questions_delete_admin" on public.anon_questions;
create policy "anon_questions_delete_admin" on public.anon_questions
  for delete using (public.is_admin(auth.uid()));

drop policy if exists "media_delete_admin" on storage.objects;
create policy "media_delete_admin" on storage.objects
  for delete using (bucket_id = 'media' and public.is_admin(auth.uid()));

-- ৮) ড্যাশবোর্ডের আসল সংখ্যা (RLS-ছাঁকা নয়) ------------------------------------
create or replace function public.admin_dashboard_counts()
returns jsonb language plpgsql security definer set search_path = public stable
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'posts', (select count(*) from public.posts),
    'comments', (select count(*) from public.comments),
    'groups', (select count(*) from public.groups),
    'stories', (select count(*) from public.stories
                where created_at > now() - interval '24 hours'),
    'reports', (select count(*) from public.reports),
    'open_reports', (select count(*) from public.reports where status = 'open'),
    'messages', (select count(*) from public.messages),
    'pages', (select count(*) from public.pages),
    'pending_verifications', (select count(*) from public.verification_requests
                              where status = 'pending'),
    'anon_questions', (select count(*) from public.anon_questions)
  );
end;
$$;
revoke all on function public.admin_dashboard_counts() from public, anon;
grant execute on function public.admin_dashboard_counts() to authenticated;

-- স্টোরেজ পরিসংখ্যান: খারাপ size মেটাডাটায় পুরো RPC ভাঙবে না
create or replace function public.admin_storage_stats()
returns table (
  total_bytes bigint, file_count bigint,
  image_bytes bigint, image_count bigint,
  video_bytes bigint, video_count bigint,
  other_bytes bigint, other_count bigint,
  bucket_limit bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  return query
    select
      coalesce(sum(sz), 0)::bigint,
      count(*),
      coalesce(sum(case when mt like 'image/%' then sz else 0 end), 0)::bigint,
      count(*) filter (where mt like 'image/%'),
      coalesce(sum(case when mt like 'video/%' then sz else 0 end), 0)::bigint,
      count(*) filter (where mt like 'video/%'),
      coalesce(sum(case when coalesce(mt, '') not like 'image/%'
        and coalesce(mt, '') not like 'video/%' then sz else 0 end), 0)::bigint,
      count(*) filter (where coalesce(mt, '') not like 'image/%'
        and coalesce(mt, '') not like 'video/%'),
      (select b.file_size_limit from storage.buckets b where b.id = 'media')
    from (
      select o.metadata ->> 'mimetype' as mt,
             case when o.metadata ->> 'size' ~ '^[0-9]+$'
                  then (o.metadata ->> 'size')::bigint else 0 end as sz
        from storage.objects o
       where o.bucket_id = 'media'
    ) s;
end;
$$;

-- ৯) অ্যাকাউন্ট পুরোপুরি মোছা: এক ট্রানজাকশন, শুধু super_admin ---------------
create or replace function public.admin_erase_user(p_target uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_role text;
  v_username text;
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
  g record;
  p record;
begin
  if v_me is null or not public.is_super_admin(v_me) then
    raise exception 'super_admin only';
  end if;
  if p_target is null or p_target = v_me then
    raise exception 'cannot erase yourself';
  end if;
  select role, username into v_role, v_username
    from public.profiles where id = p_target for update;
  if not found then
    raise exception 'user not found';
  end if;
  if v_role = 'super_admin' then
    raise exception 'cannot erase a super_admin';
  end if;

  for g in select id from public.groups where created_by = p_target loop
    delete from public.posts where group_id = g.id;
    delete from public.group_members where group_id = g.id;
    delete from public.group_join_requests where group_id = g.id;
    delete from public.groups where id = g.id;
  end loop;
  for p in select id from public.pages where created_by = p_target loop
    delete from public.posts where page_id = p.id;
    delete from public.page_followers where page_id = p.id;
    delete from public.page_admins where page_id = p.id;
    delete from public.pages where id = p.id;
  end loop;
  delete from public.events where created_by = p_target;
  delete from public.notifications where user_id = p_target or actor_id = p_target;
  delete from public.messages where sender_id = p_target or receiver_id = p_target;
  delete from public.message_reactions where user_id = p_target;
  delete from public.likes where user_id = p_target;
  delete from public.comment_likes where user_id = p_target;
  delete from public.comments where user_id = p_target;
  delete from public.poll_votes where user_id = p_target;
  delete from public.saves where user_id = p_target;
  delete from public.blocks where blocker_id = p_target or blocked_id = p_target;
  delete from public.follows where follower_id = p_target or following_id = p_target;
  delete from public.friend_requests where sender_id = p_target or receiver_id = p_target;
  delete from public.follow_requests where requester_id = p_target or target_id = p_target;
  delete from public.reports where reporter_id = p_target or reported_user_id = p_target;
  delete from public.albums where user_id = p_target;
  delete from public.highlights where user_id = p_target;
  delete from public.story_views where viewer_id = p_target;
  delete from public.story_reactions where user_id = p_target;
  delete from public.story_poll_votes where voter_id = p_target;
  delete from public.stories where user_id = p_target;
  delete from public.anon_questions where target_id = p_target;
  delete from public.audio_rooms where host_id = p_target;
  delete from public.audio_room_participants where user_id = p_target;
  delete from public.ludo_games where host_id = p_target;
  delete from public.conversation_members where user_id = p_target;
  delete from public.chat_nicknames where setter_id = p_target or target_id = p_target;
  delete from public.chat_colors where peer_a = p_target or peer_b = p_target;
  delete from public.group_members where user_id = p_target;
  delete from public.group_join_requests where user_id = p_target;
  delete from public.event_rsvps where user_id = p_target;
  delete from public.page_followers where user_id = p_target;
  delete from public.page_admins where user_id = p_target;
  delete from public.post_drafts where user_id = p_target;
  delete from public.post_views where viewer_id = p_target;
  delete from public.profile_views where viewer_id = p_target or profile_id = p_target;
  delete from public.verification_requests where user_id = p_target;
  delete from public.notification_preferences where user_id = p_target;
  delete from public.push_subscriptions where user_id = p_target;
  delete from public.posts where user_id = p_target;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('posts', v_n);
  begin
    delete from storage.objects where bucket_id = 'media' and owner = p_target;
    get diagnostics v_n = row_count;
    v_counts := v_counts || jsonb_build_object('storage_objects', v_n);
  exception when others then
    v_counts := v_counts || jsonb_build_object('storage_objects', -1);
  end;
  delete from public.profiles where id = p_target;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'profile delete failed';
  end if;
  insert into public.admin_audit (actor_id, action, target_type, target_id, detail)
  values (v_me, 'account_delete', 'user', p_target, '@' || coalesce(v_username, ''));
  return v_counts || jsonb_build_object('username', v_username);
end;
$$;
revoke all on function public.admin_erase_user(uuid) from public, anon;
grant execute on function public.admin_erase_user(uuid) to authenticated;

-- ১০) গ্রুপ/পেজ মোছা: এক ট্রানজাকশন + অডিট ভেতরে ------------------------------
create or replace function public.admin_delete_group(p_group uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_name text;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  select name into v_name from public.groups where id = p_group for update;
  if not found then
    return false;
  end if;
  delete from public.posts where group_id = p_group;
  delete from public.group_members where group_id = p_group;
  delete from public.group_join_requests where group_id = p_group;
  delete from public.groups where id = p_group;
  insert into public.admin_audit (actor_id, action, target_type, target_id, detail)
  values (auth.uid(), 'group_delete', 'group', p_group, left(coalesce(v_name, ''), 500));
  return true;
end;
$$;
revoke all on function public.admin_delete_group(uuid) from public, anon;
grant execute on function public.admin_delete_group(uuid) to authenticated;

create or replace function public.admin_delete_page(p_page uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare v_name text;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  select name into v_name from public.pages where id = p_page for update;
  if not found then
    return false;
  end if;
  delete from public.posts where page_id = p_page;
  delete from public.page_followers where page_id = p_page;
  delete from public.page_admins where page_id = p_page;
  delete from public.pages where id = p_page;
  insert into public.admin_audit (actor_id, action, target_type, target_id, detail)
  values (auth.uid(), 'page_delete', 'page', p_page, left(coalesce(v_name, ''), 500));
  return true;
end;
$$;
revoke all on function public.admin_delete_page(uuid) from public, anon;
grant execute on function public.admin_delete_page(uuid) to authenticated;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select proname, prosecdef from pg_proc
--  where pronamespace = 'public'::regnamespace
--    and proname in ('is_admin','is_super_admin','profiles_guard',
--      'site_settings_guard','admin_audit_guard','reports_update_guard',
--      'admin_dashboard_counts','admin_erase_user','admin_delete_group',
--      'admin_delete_page','admin_storage_stats');
--   -- আশা: 11 rows, সব prosecdef true
-- select tablename, policyname, cmd from pg_policies
--  where policyname in ('profiles_delete_admin','site_settings_insert_admin',
--    'site_settings_update_admin','highlight_items_delete_admin',
--    'anon_questions_select_admin','anon_questions_delete_admin',
--    'media_delete_admin') order by tablename, policyname;
--   -- আশা: 7 rows; verification_requests_update_admin আর নেই:
-- select count(*) from pg_policies
--  where policyname = 'verification_requests_update_admin'; -- আশা: 0
-- select pg_get_constraintdef(oid) from pg_constraint
--  where conrelid = 'public.reports'::regclass and conname = 'reports_post_id_fkey';
--   -- আশা: ... ON DELETE SET NULL
-- select tgname from pg_trigger where not tgisinternal
--   and tgname in ('profiles_guard_trg','site_settings_guard_trg',
--     'admin_audit_guard_trg','reports_update_guard_trg');
--   -- আশা: 4 rows
-- ============================================================================
