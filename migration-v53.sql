-- ============================================================================
-- DigitalSheba migration v53 (batch-4 B6: calls + group calls + audio rooms)
--  ১) অডিও রুমে heartbeat (last_seen_at) + stale পরিষ্কার: হোস্ট ট্যাব বন্ধ
--     করলে রুম চিরদিন live থাকত, শ্রোতা/স্পিকার ভূত হয়ে থাকত।
--  ২) room_join/room_set_role/room_end: row lock (race), banned/blocked
--     পরীক্ষা, অংশগ্রহণকারী cap, admin-ও রুম শেষ করতে পারে, শেষ হলে
--     participant সারি মোছে।
--  ৩) audio_rooms RLS: শুধু authenticated, এক হোস্টের একটাই live রুম,
--     guard trigger (host/created_at জমাট, ended রুম আবার live নয়)।
--  ৪) messages call_info: অন্য কিছুর সঙ্গে মেশানো নয়, দুই দিক একসঙ্গে নয়।
--  ৫) notifications insert: banned/blocked/pref-বন্ধ হলে সার্ভারেই বন্ধ।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) heartbeat কলাম -----------------------------------------------------------
alter table public.audio_room_participants
  add column if not exists last_seen_at timestamptz not null default now();

create or replace function public.room_heartbeat(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  update public.audio_room_participants
     set last_seen_at = now()
   where room_id = p_room_id and user_id = auth.uid();
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.room_heartbeat(uuid) from public;
grant execute on function public.room_heartbeat(uuid) to authenticated;

-- stale পরিষ্কার: হোস্ট ৯০ সেকেন্ডের বেশি অনুপস্থিত (বা participant সারিই
-- নেই এবং রুম ৯০ সেকেন্ডের পুরনো) হলে রুম ended; stale participant মোছে।
-- যে কেউ (authenticated) ডাকতে পারে — lobby লোডে ক্লায়েন্ট ডাকে।
create or replace function public.room_cleanup_stale()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ended integer := 0;
  v_pruned integer := 0;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  with stale_rooms as (
    select r.id from public.audio_rooms r
    where r.status = 'live'
      and not exists (
        select 1 from public.audio_room_participants p
        where p.room_id = r.id and p.user_id = r.host_id
          and p.last_seen_at > now() - interval '90 seconds'
      )
      and r.created_at < now() - interval '90 seconds'
  ), ended as (
    update public.audio_rooms r
       set status = 'ended', ended_at = now()
     where r.id in (select id from stale_rooms)
    returning r.id
  )
  select count(*) into v_ended from ended;

  delete from public.audio_room_participants p
   where p.last_seen_at < now() - interval '90 seconds'
      or exists (select 1 from public.audio_rooms r
                  where r.id = p.room_id and r.status <> 'live');
  get diagnostics v_pruned = row_count;
  return jsonb_build_object('ok', true, 'ended', v_ended, 'pruned', v_pruned);
end;
$$;
revoke all on function public.room_cleanup_stale() from public;
grant execute on function public.room_cleanup_stale() to authenticated;

-- ২) room_join: lock + banned/blocked + cap + on-conflict --------------------
create or replace function public.room_join(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_room public.audio_rooms%rowtype;
  v_role text;
  v_count integer;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_banned) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'room_ended');
  end if;
  if v_room.host_id <> auth.uid()
     and public.is_blocked_either(v_room.host_id, auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;
  select role into v_role from public.audio_room_participants
    where room_id = p_room_id and user_id = auth.uid();
  if found then
    update public.audio_room_participants set last_seen_at = now()
     where room_id = p_room_id and user_id = auth.uid();
    return jsonb_build_object('ok', true, 'role', v_role);
  end if;
  select count(*) into v_count from public.audio_room_participants
    where room_id = p_room_id;
  if v_count >= 50 then
    return jsonb_build_object('ok', false, 'error', 'room_full');
  end if;
  v_role := case when v_room.host_id = auth.uid() then 'host' else 'listener' end;
  insert into public.audio_room_participants (room_id, user_id, role)
    values (p_room_id, auth.uid(), v_role)
    on conflict (room_id, user_id) do update set last_seen_at = now()
    returning role into v_role;
  return jsonb_build_object('ok', true, 'role', v_role);
end;
$$;
revoke all on function public.room_join(uuid) from public;
grant execute on function public.room_join(uuid) to authenticated;

-- room_set_role: lock (দুই promote race-এ ৯ স্পিকার নয়) ----------------------
create or replace function public.room_set_role(p_room_id uuid, p_user_id uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_room public.audio_rooms%rowtype;
  v_current text;
  v_speakers integer;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if p_role not in ('speaker', 'listener') then
    return jsonb_build_object('ok', false, 'error', 'bad_role');
  end if;
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_room.host_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_host');
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'room_ended');
  end if;
  if p_user_id = v_room.host_id then
    return jsonb_build_object('ok', false, 'error', 'cannot_change_host');
  end if;
  select role into v_current from public.audio_room_participants
    where room_id = p_room_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_a_participant');
  end if;
  if v_current = p_role then
    return jsonb_build_object('ok', true, 'role', v_current);
  end if;
  if p_role = 'speaker' then
    select count(*) into v_speakers from public.audio_room_participants
      where room_id = p_room_id and role in ('host', 'speaker');
    if v_speakers >= 8 then
      return jsonb_build_object('ok', false, 'error', 'speakers_full');
    end if;
  end if;
  update public.audio_room_participants
    set role = p_role
    where room_id = p_room_id and user_id = p_user_id;
  return jsonb_build_object('ok', true, 'role', p_role);
end;
$$;
revoke all on function public.room_set_role(uuid, uuid, text) from public;
grant execute on function public.room_set_role(uuid, uuid, text) to authenticated;

-- room_end: হোস্ট বা admin; participant সারিও মোছে ---------------------------
create or replace function public.room_end(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_room public.audio_rooms%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_room.host_id <> auth.uid() and not public.is_admin(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'not_host');
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'room_ended');
  end if;
  update public.audio_rooms
    set status = 'ended', ended_at = now()
    where id = p_room_id;
  delete from public.audio_room_participants where room_id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.room_end(uuid) from public;
grant execute on function public.room_end(uuid) to authenticated;

-- ৩) audio_rooms RLS + guard ---------------------------------------------------
drop policy if exists audio_rooms_select on public.audio_rooms;
create policy audio_rooms_select on public.audio_rooms
  for select to authenticated using (
    status = 'live'
    or host_id = auth.uid()
    or public.is_admin(auth.uid())
  );
drop policy if exists audio_rooms_insert_own on public.audio_rooms;
create policy audio_rooms_insert_own on public.audio_rooms
  for insert to authenticated with check (
    host_id = auth.uid()
    and status = 'live'
    and ended_at is null
    and not exists (select 1 from public.profiles p
                     where p.id = auth.uid() and p.is_banned)
    and not exists (select 1 from public.audio_rooms r
                     where r.host_id = auth.uid() and r.status = 'live')
  );
drop policy if exists audio_rooms_update_host on public.audio_rooms;
create policy audio_rooms_update_host on public.audio_rooms
  for update to authenticated using (
    host_id = auth.uid() or public.is_admin(auth.uid())
  ) with check (
    host_id = auth.uid() or public.is_admin(auth.uid())
  );
drop policy if exists audio_rooms_delete_host on public.audio_rooms;
create policy audio_rooms_delete_host on public.audio_rooms
  for delete to authenticated using (
    host_id = auth.uid() or public.is_admin(auth.uid())
  );
drop policy if exists audio_room_participants_select on public.audio_room_participants;
create policy audio_room_participants_select on public.audio_room_participants
  for select to authenticated using (
    exists (
      select 1 from public.audio_rooms r
      where r.id = room_id
        and (r.status = 'live' or r.host_id = auth.uid()
             or public.is_admin(auth.uid()))
    )
    or user_id = auth.uid()
  );
drop policy if exists audio_room_participants_delete on public.audio_room_participants;
create policy audio_room_participants_delete on public.audio_room_participants
  for delete to authenticated using (
    user_id = auth.uid()
    or exists (select 1 from public.audio_rooms r
                where r.id = room_id and r.host_id = auth.uid())
    or public.is_admin(auth.uid())
  );

create or replace function public.audio_rooms_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.ended_at := null;
    new.title := btrim(coalesce(new.title, ''));
    return new;
  end if;
  if new.host_id is distinct from old.host_id
     or new.created_at is distinct from old.created_at then
    raise exception 'room host/created_at cannot be changed';
  end if;
  if old.status = 'ended' and new.status = 'live' then
    raise exception 'an ended room cannot be reopened';
  end if;
  new.title := btrim(coalesce(new.title, ''));
  return new;
end;
$$;
drop trigger if exists audio_rooms_guard_trg on public.audio_rooms;
create trigger audio_rooms_guard_trg
  before insert or update on public.audio_rooms
  for each row execute function public.audio_rooms_guard();

-- ৪) messages call_info guard: combo নয় ---------------------------------------
create or replace function public.messages_insert_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_parent public.messages%rowtype;
  v_url text;
begin
  new.is_read := false;
  new.created_at := now();
  new.content := coalesce(new.content, '');
  if char_length(new.content) > 4000 then
    raise exception 'message too long';
  end if;
  if btrim(new.content) = ''
     and new.image_url is null and new.audio_url is null and new.video_url is null
     and new.call_info is null and new.sticker_id is null
     and new.location_lat is null then
    raise exception 'empty message';
  end if;
  if new.call_info is not null then
    if new.call_info !~ '^(audio|video):(missed|declined|busy|ended( [0-9]+:[0-9]{2})?)$' then
      raise exception 'invalid call record';
    end if;
    -- কল-রেকর্ড একাই থাকবে: লেখা/media/sticker/location/reply মেশানো নয়,
    -- আর ১-১ (receiver) ও গ্রুপ (conversation) দুটো একসঙ্গে নয়
    if btrim(new.content) <> '' or new.image_url is not null
       or new.audio_url is not null or new.video_url is not null
       or new.sticker_id is not null or new.location_lat is not null
       or new.location_lng is not null or new.parent_id is not null then
      raise exception 'call record cannot carry other content';
    end if;
    if (new.receiver_id is null) = (new.conversation_id is null) then
      raise exception 'call record needs exactly one destination';
    end if;
    if new.receiver_id is not null and new.receiver_id = new.sender_id then
      raise exception 'cannot log a call to yourself';
    end if;
  end if;
  if new.sticker_id is not null and char_length(new.sticker_id) > 40 then
    raise exception 'invalid sticker';
  end if;
  foreach v_url in array array[new.image_url, new.audio_url, new.video_url] loop
    if v_url is not null
       and position('/storage/v1/object/public/media/' || new.sender_id::text || '/' in v_url) = 0
       and (new.receiver_id is null
            or position('/storage/v1/object/public/media/' || new.receiver_id::text || '/' in v_url) = 0) then
      raise exception 'media must be uploaded to your own storage folder';
    end if;
  end loop;
  if new.parent_id is not null then
    select * into v_parent from public.messages where id = new.parent_id;
    if not found then
      raise exception 'replied message not found';
    end if;
    if new.conversation_id is not null then
      if v_parent.conversation_id is distinct from new.conversation_id then
        raise exception 'reply must be in the same conversation';
      end if;
    elsif v_parent.conversation_id is not null
       or not ((v_parent.sender_id = new.sender_id and v_parent.receiver_id = new.receiver_id)
            or (v_parent.sender_id = new.receiver_id and v_parent.receiver_id = new.sender_id)) then
      raise exception 'reply must be in the same conversation';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists messages_insert_guard_trg on public.messages;
create trigger messages_insert_guard_trg
  before insert on public.messages
  for each row execute function public.messages_insert_guard();

-- ৫) notifications insert: banned/blocked/pref সার্ভারেই -----------------------
drop policy if exists "notifications_insert_actor" on public.notifications;
create policy "notifications_insert_actor" on public.notifications
  for insert to authenticated with check (
    auth.uid() = actor_id
    and auth.uid() <> user_id
    and not exists (select 1 from public.profiles p
                     where p.id = auth.uid() and p.is_banned)
    and not public.is_blocked_either(actor_id, user_id)
    and public.notif_type_enabled(user_id, type)
  );

-- যাচাই:
-- select proname, prosecdef from pg_proc where proname in
--   ('room_heartbeat','room_cleanup_stale','room_join','room_set_role',
--    'room_end','audio_rooms_guard','messages_insert_guard');
-- select policyname, roles from pg_policies
--   where tablename in ('audio_rooms','audio_room_participants','notifications');
-- select column_name from information_schema.columns
--   where table_name='audio_room_participants' and column_name='last_seen_at';
