-- ============================================================================
-- DigitalSheba Social — migration v42
-- লাইভ অডিও রুম (batch-3 item 19, v8.26): হোস্ট + সর্বোচ্চ ৮ জন স্পিকার
-- কথা বলেন, বাকিরা শোনেন; হোস্ট শ্রোতাকে স্পিকার করতে / স্পিকারকে
-- শ্রোতায় ফেরাতে পারেন; হোস্ট রুম শেষ করেন। রুমের তালিকা সবার জন্য খোলা
-- (আবিষ্কারই উদ্দেশ্য); রুমে যোগদান/ভূমিকা বদল/শেষ করা SERVER-যাচাইসহ
-- SECURITY DEFINER ফাংশনে (RLS দিয়ে ভূমিকা বদলানো যায় না — সরাসরি
-- INSERT/UPDATE নীতি নেই, তাই ভূমিকা জালিয়াতি সম্ভব নয়)। অডিও প্রবাহ
-- নিজে Realtime broadcast চ্যানেল "room-<id>"-এ WebRTC মেশে চলে
-- (গ্রুপ কলের ধাঁচে, অডিও-শুধু) — ডেটাবেসে অডিও থাকে না।
-- শুধু যোগ-ধর্মী: ২টি নতুন টেবিল + ৩টি ফাংশন; পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) audio_rooms টেবিল
create table if not exists public.audio_rooms (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  status text not null default 'live'
    check (status in ('live', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists idx_audio_rooms_status
  on public.audio_rooms (status, created_at desc);
create index if not exists idx_audio_rooms_host
  on public.audio_rooms (host_id, created_at desc);

-- ২) audio_room_participants টেবিল (রুমে কে কোন ভূমিকায় আছে)
create table if not exists public.audio_room_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.audio_rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'listener'
    check (role in ('host', 'speaker', 'listener')),
  joined_at timestamptz not null default now(),
  constraint audio_room_participants_one_per_room
    unique (room_id, user_id)
);
create index if not exists idx_audio_room_participants_room
  on public.audio_room_participants (room_id, joined_at);

alter table public.audio_rooms enable row level security;
alter table public.audio_room_participants enable row level security;

-- ৩) RLS: audio_rooms — লাইভ রুম সবাই দেখে (তালিকাই আবিষ্কারের পথ);
--    শেষ হওয়া রুম শুধু হোস্ট/অ্যাডমিন দেখে। তৈরি শুধু নিজেকে হোস্ট করে।
drop policy if exists audio_rooms_select on public.audio_rooms;
create policy audio_rooms_select on public.audio_rooms
  for select using (
    status = 'live'
    or host_id = auth.uid()
    or public.is_admin(auth.uid())
  );

drop policy if exists audio_rooms_insert_own on public.audio_rooms;
create policy audio_rooms_insert_own on public.audio_rooms
  for insert with check (
    host_id = auth.uid()
    and status = 'live'
  );

drop policy if exists audio_rooms_update_host on public.audio_rooms;
create policy audio_rooms_update_host on public.audio_rooms
  for update using (
    host_id = auth.uid()
    or public.is_admin(auth.uid())
  ) with check (
    host_id = auth.uid()
    or public.is_admin(auth.uid())
  );

drop policy if exists audio_rooms_delete_host on public.audio_rooms;
create policy audio_rooms_delete_host on public.audio_rooms
  for delete using (
    host_id = auth.uid()
    or public.is_admin(auth.uid())
  );

-- ৪) RLS: audio_room_participants — তালিকা লাইভ রুমের সবার জন্য খোলা
--    (শেষ হওয়া রুমের তালিকা শুধু সাবেক অংশগ্রহণকারী/হোস্ট/অ্যাডমিন);
--    INSERT/UPDATE-এর কোনো নীতি নেই — যোগদান/ভূমিকা শুধু RPC দিয়ে।
--    DELETE: নিজের সারি, অথবা রুমের হোস্ট (কিক) / অ্যাডমিন।
drop policy if exists audio_room_participants_select on public.audio_room_participants;
create policy audio_room_participants_select on public.audio_room_participants
  for select using (
    exists (
      select 1 from public.audio_rooms r
      where r.id = room_id
        and (r.status = 'live'
          or r.host_id = auth.uid()
          or public.is_admin(auth.uid()))
    )
    or user_id = auth.uid()
  );

drop policy if exists audio_room_participants_delete on public.audio_room_participants;
create policy audio_room_participants_delete on public.audio_room_participants
  for delete using (
    user_id = auth.uid()
    or exists (
      select 1 from public.audio_rooms r
      where r.id = room_id and r.host_id = auth.uid()
    )
    or public.is_admin(auth.uid())
  );

-- ৫) Realtime: রুমের তালিকা + অংশগ্রহণকারীর তালিকা লাইভ আপডেট হয়।
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'audio_rooms'
  ) then
    alter publication supabase_realtime add table public.audio_rooms;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'audio_room_participants'
  ) then
    alter publication supabase_realtime add table public.audio_room_participants;
  end if;
end $$;

-- ৬) room_join(p_room_id): রুমে যোগদান (সার্ভার-যাচাই)।
--    হোস্ট → role 'host'; বাকিরা → 'listener'। ইতিমধ্যে থাকলে
--    বিদ্যমান ভূমিকাই ফেরে। ফেরত: {ok: true, role} বা {ok: false, error}।
create or replace function public.room_join(p_room_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_room public.audio_rooms%rowtype;
  v_role text;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'room_ended');
  end if;
  select role into v_role from public.audio_room_participants
    where room_id = p_room_id and user_id = auth.uid();
  if found then
    return jsonb_build_object('ok', true, 'role', v_role);
  end if;
  v_role := case when v_room.host_id = auth.uid() then 'host' else 'listener' end;
  insert into public.audio_room_participants (room_id, user_id, role)
    values (p_room_id, auth.uid(), v_role);
  return jsonb_build_object('ok', true, 'role', v_role);
end;
$$;
revoke all on function public.room_join(uuid) from public;
grant execute on function public.room_join(uuid) to authenticated;

-- ৭) room_set_role(p_room_id, p_user_id, p_role): হোস্ট ভূমিকা বদলায়।
--    speaker-এ উন্নীত করতে স্পিকার (host+speaker) ৮ জনের কম থাকতে হবে।
--    হোস্টের নিজের ভূমিকা বদলানো যায় না। ফেরত: {ok: true, role} বা
--    {ok: false, error}।
create or replace function public.room_set_role(p_room_id uuid, p_user_id uuid, p_role text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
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
  select * into v_room from public.audio_rooms where id = p_room_id;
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

-- ৮) room_end(p_room_id): হোস্ট রুম শেষ করেন।
create or replace function public.room_end(p_room_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_room public.audio_rooms%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_room.host_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_host');
  end if;
  if v_room.status <> 'live' then
    return jsonb_build_object('ok', false, 'error', 'room_ended');
  end if;
  update public.audio_rooms
    set status = 'ended', ended_at = now()
    where id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.room_end(uuid) from public;
grant execute on function public.room_end(uuid) to authenticated;

-- ============================================================================
-- যাচাই (SQL editor-এ আলাদা করে চালাতে হবে; এখানে শুধু রেকর্ড):
--   select column_name, data_type from information_schema.columns
--     where table_schema='public' and table_name in ('audio_rooms',
--     'audio_room_participants') order by table_name, ordinal_position;
--   select policyname from pg_policies
--     where schemaname='public' and tablename='audio_rooms';
--     -- প্রত্যাশা: audio_rooms_select, audio_rooms_insert_own,
--     --   audio_rooms_update_host, audio_rooms_delete_host (৪টি)
--   select policyname from pg_policies
--     where schemaname='public' and tablename='audio_room_participants';
--     -- প্রত্যাশা: audio_room_participants_select,
--     --   audio_room_participants_delete (২টি; INSERT/UPDATE নীতি নেই —
--     --   যোগদান/ভূমিকা শুধু RPC দিয়ে)
--   select proname, prosecdef from pg_proc
--     where proname in ('room_join','room_set_role','room_end');
--     -- প্রত্যাশা: ৩টি, সব prosecdef true
--   select has_function_privilege('authenticated',
--     'public.room_join(uuid)', 'execute');
--   select tablename from pg_publication_tables
--     where pubname='supabase_realtime'
--       and tablename in ('audio_rooms','audio_room_participants');
--     -- প্রত্যাশা: ২ সারি
-- ============================================================================
