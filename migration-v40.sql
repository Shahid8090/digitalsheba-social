-- ============================================================================
-- DigitalSheba Social — migration v40
-- লুডু গেম (batch-3 item 16, v8.23): ২–৪ জনের টার্ন-ভিত্তিক অনলাইন লুডু।
-- ludo_games টেবিলে এক সারিতে পুরো গেমের অবস্থা থাকে (state jsonb):
--   players: [{user_id}] (রং শুরুতে বসে — ২ জন হলে red+yellow, ৩ জন হলে
--     red+green+yellow, ৪ জন হলে চার রং; join-ক্রমে রং মেলে)
--   tokens: {red: [-1,-1,-1,-1], ...} (-1 = ঘাঁটিতে, 0..50 = মূল পথে,
--     51..55 = ঘরের পথে, 56 = ঘরে পৌঁছে গেছে)
--   turn: বর্তমান রং, phase: roll|move|over, dice: শেষ চাল, sixes:
--     পরপর ৬-এর সংখ্যা, winner: জয়ী রং, moves: চালের কাউন্টার।
-- নিয়ম (ক্লায়েন্টে যাচাই — বন্ধুদের মধ্যে casual-trust মডেল, লগে লেখা):
-- ৬ ছাড়া ঘাঁটি থেকে বের হওয়া যায় না; ৬/খেলে ফেলা/ঘরে পৌঁছালে আবার
-- চাল; পরপর তিনবার ৬ পড়লে চাল বাতিল; নিরাপদ ঘর (৮টি: ৪টি শুরুর ঘর +
-- ৪টি তারা) ছাড়া প্রতিপক্ষের গুটির ওপর পড়লে সেটা ঘাঁটিতে ফেরে; ঘরে
-- ঢুকতে হুবহু চাল লাগে; ৪ গুটি ঘরে পৌঁছালেই জয়।
-- join/start/leave সার্ভার-যাচাইসহ SECURITY DEFINER ফাংশনে (RLS দিয়ে
-- leave করা যায় না — WITH CHECK-এ ছেড়ে-যাওয়া খেলোয়াড় আর থাকে না)।
-- চাল (state আপডেট) সরাসরি UPDATE — RLS শুধু খেলোয়াড়দেরই দেয়, আর
-- ক্লায়েন্ট updated_at মিলিয়ে লেখে (কেউ আগে বদলে থাকলে ০ সারি ফেরে)।
-- 'ludo_invite' নোটিফিকেশন ধরন (v39 প্যাটার্ন): detail = "ludo:<game-id>"।
-- শুধু যোগ-ধর্মী: নতুন টেবিল + ৩টি ফাংশন + ১টি ধরন; পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) ludo_games টেবিল
create table if not exists public.ludo_games (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'waiting'
    check (status in ('waiting', 'playing', 'finished', 'cancelled')),
  max_players integer not null default 4
    check (max_players between 2 and 4),
  state jsonb not null default
    '{"players":[],"tokens":{},"turn":null,"phase":"roll","dice":null,"sixes":0,"winner":null,"moves":0}'::jsonb,
  winner_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists idx_ludo_games_status
  on public.ludo_games (status, created_at desc);
create index if not exists idx_ludo_games_host
  on public.ludo_games (host_id, updated_at desc);

alter table public.ludo_games enable row level security;

-- খেলোয়াড় কি না: state.players-এ {user_id: <আমার id>} আছে কি না
-- (jsonb containment — অবজেক্টে শুধু এই key থাকলেই মেলে)।
-- ২) RLS: খোলা (waiting) রুম সব লগইন-করা ব্যবহারকারী দেখতে পায় (join
--    করার জন্য); নিজের গেম (হোস্ট/খেলোয়াড়) সব অবস্থায় দেখা যায়।
drop policy if exists ludo_games_select on public.ludo_games;
create policy ludo_games_select on public.ludo_games
  for select using (
    status = 'waiting'
    or host_id = auth.uid()
    or state -> 'players' @> jsonb_build_array(jsonb_build_object('user_id', auth.uid()::text))
    or public.is_admin(auth.uid())
  );

-- ৩) RLS: রুম তৈরি — শুধু নিজেকে হোস্ট করে, খালি players দিয়ে।
drop policy if exists ludo_games_insert_own on public.ludo_games;
create policy ludo_games_insert_own on public.ludo_games
  for insert with check (
    host_id = auth.uid()
    and status = 'waiting'
    and (state -> 'players') = '[]'::jsonb
  );

-- ৪) RLS: চাল — শুধু হোস্ট/খেলোয়াড়, আর খেলোয়াড়ের তালিকা বদলায় না
--    (join/leave ফাংশনে হয়; এখানে বদলালে WITH CHECK আটকায় না, তবে
--    ক্লায়েন্ট কখনো players বদলায় না — moves শুধু tokens/turn/phase)।
drop policy if exists ludo_games_update_player on public.ludo_games;
create policy ludo_games_update_player on public.ludo_games
  for update using (
    host_id = auth.uid()
    or state -> 'players' @> jsonb_build_array(jsonb_build_object('user_id', auth.uid()::text))
  ) with check (
    host_id = auth.uid()
    or state -> 'players' @> jsonb_build_array(jsonb_build_object('user_id', auth.uid()::text))
  );

-- ৫) RLS: মুছে ফেলা — হোস্ট শুধু waiting রুম মুছতে পারে (খেলার মাঝে
--    নয় — তখন leave), অ্যাডমিন যেকোনো।
drop policy if exists ludo_games_delete_host on public.ludo_games;
create policy ludo_games_delete_host on public.ludo_games
  for delete using (
    (host_id = auth.uid() and status = 'waiting')
    or public.is_admin(auth.uid())
  );

-- ৬) Realtime: গেমের UPDATE সব খেলোয়াড়ের কাছে পৌঁছায় (বোর্ড লাইভ)।
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ludo_games'
  ) then
    alter publication supabase_realtime add table public.ludo_games;
  end if;
end $$;

-- ৭) notifications + notification_preferences-এর type চেকে 'ludo_invite'
--    যোগ (v13/v27/v28/v32/v39 প্যাটার্ন)। detail = "ludo:<game-id>"।
do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%ludo_invite%'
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
        'ludo_invite'));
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
      and pg_get_constraintdef(oid) not ilike '%ludo_invite%'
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
        'ludo_invite'));
  end if;
end $$;

-- ৮) ludo_join_game(p_game_id): waiting রুমে যোগদান (সার্ভার-যাচাই)।
--    ফেরত: {ok: true, players: n} বা {ok: false, error: '...'}।
create or replace function public.ludo_join_game(p_game_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb;
  v_me text := auth.uid()::text;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'error', 'game_not_waiting');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  if v_players @> jsonb_build_array(jsonb_build_object('user_id', v_me)) then
    return jsonb_build_object('ok', false, 'error', 'already_joined');
  end if;
  if jsonb_array_length(v_players) >= v_game.max_players then
    return jsonb_build_object('ok', false, 'error', 'game_full');
  end if;
  v_players := v_players || jsonb_build_array(jsonb_build_object('user_id', v_me));
  update public.ludo_games
    set state = jsonb_set(state, '{players}', v_players),
        updated_at = now()
    where id = p_game_id;
  return jsonb_build_object('ok', true, 'players', jsonb_array_length(v_players));
end;
$$;
revoke all on function public.ludo_join_game(uuid) from public;
grant execute on function public.ludo_join_game(uuid) to authenticated;

-- ৯) ludo_start_game(p_game_id): হোস্ট গেম শুরু করে (≥২ জন)।
--    খেলোয়াড়ের সংখ্যা অনুযায়ী রং: ২ জন red+yellow, ৩ জন red+green+yellow,
--    ৪ জন red+green+yellow+blue। tokens সব -1, প্রথম চাল red-এর।
create or replace function public.ludo_start_game(p_game_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb;
  v_n integer;
  v_colors text[];
  v_tokens jsonb := '{}'::jsonb;
  v_i integer;
  v_state jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.host_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_host');
  end if;
  if v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'error', 'game_not_waiting');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  v_n := jsonb_array_length(v_players);
  if v_n < 2 then
    return jsonb_build_object('ok', false, 'error', 'need_two_players');
  end if;
  if v_n = 2 then v_colors := array['red', 'yellow'];
  elsif v_n = 3 then v_colors := array['red', 'green', 'yellow'];
  else v_colors := array['red', 'green', 'yellow', 'blue'];
  end if;
  -- join-ক্রমে রং বসাই, tokens শুরু করি
  for v_i in 0 .. v_n - 1 loop
    v_players := jsonb_set(v_players, array[v_i::text, 'color'], to_jsonb(v_colors[v_i + 1]));
    v_tokens := v_tokens || jsonb_build_object(v_colors[v_i + 1], '[-1,-1,-1,-1]'::jsonb);
  end loop;
  v_state := v_game.state;
  v_state := jsonb_set(v_state, '{players}', v_players);
  v_state := jsonb_set(v_state, '{tokens}', v_tokens);
  v_state := jsonb_set(v_state, '{turn}', to_jsonb('red'::text));
  v_state := jsonb_set(v_state, '{phase}', to_jsonb('roll'::text));
  v_state := jsonb_set(v_state, '{dice}', 'null'::jsonb);
  v_state := jsonb_set(v_state, '{sixes}', '0'::jsonb);
  v_state := jsonb_set(v_state, '{winner}', 'null'::jsonb);
  v_state := jsonb_set(v_state, '{moves}', '0'::jsonb);
  update public.ludo_games
    set status = 'playing', state = v_state, updated_at = now()
    where id = p_game_id;
  return jsonb_build_object('ok', true, 'players', v_n);
end;
$$;
revoke all on function public.ludo_start_game(uuid) from public;
grant execute on function public.ludo_start_game(uuid) to authenticated;

-- ১০) ludo_leave_game(p_game_id): খেলোয়াড় গেম ছাড়ে।
--     waiting: তালিকা থেকে বাদ; হোস্ট ছাড়লে পরের জন হোস্ট হয়, কেউ না
--       থাকলে রুম cancelled।
--     playing: খেলোয়াড় + তার গুটি বাদ; তার চাল থাকলে পরের জনের চাল;
--       ১ জন বাকি থাকলে সে-ই জয়ী (finished), কেউ না থাকলে cancelled।
create or replace function public.ludo_leave_game(p_game_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb := '[]'::jsonb;
  v_tokens jsonb;
  v_me text := auth.uid()::text;
  v_elem jsonb;
  v_idx integer := -1;
  v_i integer;
  v_my_color text := null;
  v_left_count integer;
  v_next_idx integer;
  v_next_color text;
  v_last jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.status = 'finished' or v_game.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'game_over');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  v_tokens := coalesce(v_game.state -> 'tokens', '{}'::jsonb);
  -- আমার এন্ট্রি খুঁজি (index + রং)
  for v_i in 0 .. jsonb_array_length(v_players) - 1 loop
    v_elem := v_players -> v_i;
    if v_elem ->> 'user_id' = v_me then
      v_idx := v_i;
      v_my_color := v_elem ->> 'color';
    end if;
  end loop;
  if v_idx = -1 then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;
  -- তালিকা থেকে বাদ দিই (index অনুযায়ী পুনর্গঠন)
  v_players := '[]'::jsonb;
  for v_i in 0 .. jsonb_array_length(coalesce(v_game.state -> 'players', '[]'::jsonb)) - 1 loop
    if v_i <> v_idx then
      v_players := v_players || jsonb_build_array((v_game.state -> 'players') -> v_i);
    end if;
  end loop;
  if v_my_color is not null then
    v_tokens := v_tokens - v_my_color;
  end if;
  v_left_count := jsonb_array_length(v_players);

  if v_game.status = 'waiting' then
    if v_left_count = 0 then
      update public.ludo_games
        set status = 'cancelled', state = jsonb_set(v_game.state, '{players}', v_players),
            updated_at = now(), finished_at = now()
        where id = p_game_id;
      return jsonb_build_object('ok', true, 'cancelled', true);
    end if;
    -- হোস্ট ছাড়লে পরের জন হোস্ট
    if v_game.host_id = auth.uid() then
      update public.ludo_games
        set host_id = ((v_players -> 0) ->> 'user_id')::uuid,
            state = jsonb_set(v_game.state, '{players}', v_players),
            updated_at = now()
        where id = p_game_id;
    else
      update public.ludo_games
        set state = jsonb_set(v_game.state, '{players}', v_players),
            updated_at = now()
        where id = p_game_id;
    end if;
    return jsonb_build_object('ok', true, 'players', v_left_count);
  end if;

  -- playing: আমার চাল থাকলে পরের জনের চাল; ১ জন বাকি থাকলে সে জয়ী
  if v_left_count = 0 then
    update public.ludo_games
      set status = 'cancelled',
          state = jsonb_set(jsonb_set(v_game.state, '{players}', v_players), '{tokens}', v_tokens),
          updated_at = now(), finished_at = now()
      where id = p_game_id;
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  if v_left_count = 1 then
    v_last := v_players -> 0;
    update public.ludo_games
      set status = 'finished',
          winner_id = ((v_last ->> 'user_id'))::uuid,
          state = jsonb_set(
            jsonb_set(
              jsonb_set(
                jsonb_set(v_game.state, '{players}', v_players),
                '{tokens}', v_tokens),
              '{winner}', to_jsonb(v_last ->> 'color')),
            '{phase}', to_jsonb('over'::text)),
          updated_at = now(), finished_at = now()
      where id = p_game_id;
    return jsonb_build_object('ok', true, 'winner', v_last ->> 'user_id');
  end if;
  -- ২+ জন বাকি: চাল এগিয়ে দিই (আমার চাল থাকলে পরের জন)
  v_next_color := v_game.state ->> 'turn';
  if v_my_color is not null and v_game.state ->> 'turn' = v_my_color then
    -- ছেড়ে-যাওয়ার পরের index: পুরনো তালিকায় আমার পরের জন
    v_next_idx := (v_idx + 1) % (v_left_count + 1);
    if v_next_idx > v_idx then
      -- পরের জন নতুন তালিকায় (v_next_idx - 1) অবস্থানে
      v_next_color := (v_players -> (v_next_idx - 1)) ->> 'color';
    else
      -- আমার পরে কেউ না থাকলে (আমিই শেষ) — প্রথম জন
      v_next_color := (v_players -> 0) ->> 'color';
    end if;
    update public.ludo_games
      set state = jsonb_set(
          jsonb_set(
            jsonb_set(
              jsonb_set(v_game.state, '{players}', v_players),
              '{tokens}', v_tokens),
            '{turn}', to_jsonb(v_next_color)),
          '{phase}', to_jsonb('roll'::text)),
          updated_at = now()
      where id = p_game_id;
    -- হোস্ট ছাড়লে পরের জন হোস্ট (খেলা চললেও)
    if v_game.host_id = auth.uid() then
      update public.ludo_games
        set host_id = ((v_players -> 0) ->> 'user_id')::uuid
        where id = p_game_id;
    end if;
  else
    update public.ludo_games
      set state = jsonb_set(
          jsonb_set(v_game.state, '{players}', v_players),
          '{tokens}', v_tokens),
          updated_at = now()
      where id = p_game_id;
    if v_game.host_id = auth.uid() then
      update public.ludo_games
        set host_id = ((v_players -> 0) ->> 'user_id')::uuid
        where id = p_game_id;
    end if;
  end if;
  -- ছয়-চালের কাউন্টারও শূন্য করি (পরের খেলোয়াড়ের নতুন চাল)
  update public.ludo_games
    set state = jsonb_set(jsonb_set(state, '{dice}', 'null'::jsonb), '{sixes}', '0'::jsonb)
    where id = p_game_id
      and (state ->> 'turn') <> (v_game.state ->> 'turn');
  return jsonb_build_object('ok', true, 'players', v_left_count);
end;
$$;
revoke all on function public.ludo_leave_game(uuid) from public;
grant execute on function public.ludo_leave_game(uuid) to authenticated;

-- ============================================================================
-- যাচাই (SQL editor-এ আলাদা করে চালাতে হবে; এখানে শুধু রেকর্ড):
--   select column_name, data_type from information_schema.columns
--     where table_schema='public' and table_name='ludo_games';
--   select policyname from pg_policies
--     where schemaname='public' and tablename='ludo_games';
--     -- প্রত্যাশা: ludo_games_select, ludo_games_insert_own,
--     --   ludo_games_update_player, ludo_games_delete_host (৪টি)
--   select proname, prosecdef from pg_proc
--     where proname in ('ludo_join_game','ludo_start_game','ludo_leave_game');
--     -- প্রত্যাশা: ৩টি, সব prosecdef true
--   select has_function_privilege('authenticated',
--     'public.ludo_join_game(uuid)', 'execute');
--   select tablename from pg_publication_tables
--     where pubname='supabase_realtime' and tablename='ludo_games';
--     -- প্রত্যাশা: ১ সারি
--   select pg_get_constraintdef(oid) from pg_constraint
--     where conrelid='public.notifications'::regclass and contype='c'
--       and pg_get_constraintdef(oid) ilike '%type%';
--     -- প্রত্যাশা: তালিকায় 'ludo_invite' আছে (দুটো চেকেই)
-- ============================================================================
