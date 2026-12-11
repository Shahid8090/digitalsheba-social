-- ============================================================================
-- DigitalSheba Social — migration v58 (batch-4 B11: Ludo + anonymous Q)
-- ১) Ludo: সরাসরি UPDATE বন্ধ (আগে যেকোনো খেলোয়াড় roster/host/winner/
--    status বদলে পুরো গেম দখল করতে পারত) — চাল এখন ludo_save_state RPC
--    দিয়ে, roster অপরিবর্তনীয়, state আকার যাচাইসহ। insert guard
--    (id/সময়/state সার্ভারের, banned নয়, অপেক্ষার রুমের সীমা), RPC-তে
--    row lock (join/start/leave race শেষ), banned/blocked যাচাই, host
--    kick, anon-এর কাছে waiting রুম আর নয়, invite spam সীমা।
-- ২) বেনামে প্রশ্ন: Q&A কার্ডের প্রশ্ন posts.anon_question_text-এ snapshot
--    (আগে anon_questions RLS owner-only বলে অন্য দর্শকের কাছে প্রশ্ন
--    অদৃশ্য ছিল), ভুয়া Q&A linkage বন্ধ (শুধু RPC, GUC দিয়ে), উত্তর
--    race lock + পোস্ট মুছে গেলে আবার উত্তর, insert guard (id/সময়
--    সার্ভারের, ফাঁকা প্রশ্ন নয়, লক্ষ্যপ্রতি ঘণ্টায় সীমা)।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) Ludo policies: authenticated-only, banned/blocked host-এর রুম নয় ----
revoke all on public.ludo_games from anon;
drop policy if exists ludo_games_select on public.ludo_games;
create policy ludo_games_select on public.ludo_games
  for select to authenticated using (
    (status = 'waiting'
      and not public.is_banned_user(host_id)
      and not public.is_blocked_either(host_id, auth.uid()))
    or host_id = auth.uid()
    or state -> 'players' @> jsonb_build_array(jsonb_build_object('user_id', auth.uid()::text))
    or public.is_admin(auth.uid())
  );
drop policy if exists ludo_games_insert_own on public.ludo_games;
create policy ludo_games_insert_own on public.ludo_games
  for insert to authenticated with check (
    host_id = auth.uid()
    and status = 'waiting'
    and (state -> 'players') = '[]'::jsonb
    and not public.is_banned_user(auth.uid())
  );
-- সরাসরি UPDATE পুরোপুরি বন্ধ — চাল ludo_save_state RPC-তে হয়
drop policy if exists ludo_games_update_player on public.ludo_games;
drop policy if exists ludo_games_delete_host on public.ludo_games;
create policy ludo_games_delete_host on public.ludo_games
  for delete to authenticated using (
    (host_id = auth.uid() and status = 'waiting')
    or public.is_admin(auth.uid())
  );

-- state আকারের সীমা (নতুন সারিতে; পুরনো malformed থাকলেও migration আটকায় না)
alter table public.ludo_games drop constraint if exists ludo_games_state_shape;
alter table public.ludo_games add constraint ludo_games_state_shape
  check (jsonb_typeof(state) = 'object'
         and jsonb_typeof(state -> 'players') = 'array'
         and jsonb_array_length(state -> 'players') <= 4
         and length(state::text) < 8192) not valid;
alter table public.ludo_games drop constraint if exists ludo_games_winner_shape;
alter table public.ludo_games add constraint ludo_games_winner_shape
  check (winner_id is null or status = 'finished') not valid;

-- ২) Ludo insert guard: id/সময়/state/winner সার্ভারের + রুমের সীমা -------
create or replace function public.ludo_games_insert_guard()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if public.is_banned_user(auth.uid()) then
      raise exception 'banned account cannot create a room';
    end if;
    if (select count(*) from public.ludo_games g
        where g.host_id = auth.uid() and g.status = 'waiting') >= 3 then
      raise exception 'too many waiting rooms';
    end if;
  end if;
  new.id := gen_random_uuid();
  new.created_at := now();
  new.updated_at := now();
  new.finished_at := null;
  new.winner_id := null;
  new.state := '{"players":[],"tokens":{},"turn":null,"phase":"roll","dice":null,"sixes":0,"winner":null,"moves":0}'::jsonb;
  return new;
end;
$$;
drop trigger if exists ludo_games_insert_guard_trg on public.ludo_games;
create trigger ludo_games_insert_guard_trg
  before insert on public.ludo_games
  for each row execute function public.ludo_games_insert_guard();

-- ৩) ludo_save_state: চাল লেখা (roster অপরিবর্তনীয়, আকার যাচাই) --------
create or replace function public.ludo_save_state(
  p_game_id uuid, p_state jsonb, p_expected_updated_at timestamptz)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb;
  v_my_color text := null;
  v_elem jsonb;
  v_colors text[] := '{}';
  v_key text;
  v_toks jsonb;
  v_i integer;
  v_val integer;
  v_won boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if public.is_banned_user(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.status <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'game_not_playing');
  end if;
  if p_expected_updated_at is null or v_game.updated_at <> p_expected_updated_at then
    return jsonb_build_object('ok', false, 'error', 'conflict');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  for v_i in 0 .. jsonb_array_length(v_players) - 1 loop
    v_elem := v_players -> v_i;
    v_colors := v_colors || (v_elem ->> 'color');
    if v_elem ->> 'user_id' = auth.uid()::text then
      v_my_color := v_elem ->> 'color';
    end if;
  end loop;
  if v_my_color is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;
  -- state আকার: roster হুবহু এক, tokens শুধু roster রঙের, মান -1..56
  if jsonb_typeof(p_state) <> 'object'
     or length(p_state::text) >= 8192
     or (p_state -> 'players') is distinct from v_players
     or jsonb_typeof(p_state -> 'tokens') <> 'object'
     or not ((p_state ->> 'turn') = any (v_colors))
     or (p_state ->> 'phase') not in ('roll', 'move', 'over')
     or not (p_state -> 'dice' = 'null'::jsonb
             or (p_state ->> 'dice') ~ '^[1-6]$')
     or coalesce(case when (p_state ->> 'sixes') ~ '^[0-9]+$'
                      then (p_state ->> 'sixes')::integer end, -1) not between 0 and 2
     or coalesce(case when (p_state ->> 'moves') ~ '^[0-9]+$'
                      then (p_state ->> 'moves')::integer end, -1)
          not between coalesce(case when (v_game.state ->> 'moves') ~ '^[0-9]+$'
                                    then (v_game.state ->> 'moves')::integer end, 0)
                      and coalesce(case when (v_game.state ->> 'moves') ~ '^[0-9]+$'
                                        then (v_game.state ->> 'moves')::integer end, 0) + 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid_state');
  end if;
  for v_key in select jsonb_object_keys(p_state -> 'tokens') loop
    if not (v_key = any (v_colors)) then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
  end loop;
  foreach v_key in array v_colors loop
    v_toks := p_state -> 'tokens' -> v_key;
    if jsonb_typeof(v_toks) <> 'array' or jsonb_array_length(v_toks) <> 4 then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    for v_i in 0 .. 3 loop
      if jsonb_typeof(v_toks -> v_i) <> 'number'
         or (v_toks ->> v_i) !~ '^-?[0-9]+$' then
        return jsonb_build_object('ok', false, 'error', 'invalid_state');
      end if;
      v_val := (v_toks ->> v_i)::integer;
      if v_val < -1 or v_val > 56 then
        return jsonb_build_object('ok', false, 'error', 'invalid_state');
      end if;
    end loop;
  end loop;
  v_won := (p_state ->> 'phase') = 'over';
  if v_won then
    -- জয় শুধু নিজের: winner নিজের রং + নিজের ৪ গুটি ঘরে
    if (p_state ->> 'winner') is distinct from v_my_color
       or exists (select 1 from jsonb_array_elements_text(p_state -> 'tokens' -> v_my_color) t
                  where t::integer <> 56) then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    update public.ludo_games
      set state = p_state, status = 'finished', winner_id = auth.uid(),
          finished_at = now(), updated_at = now()
      where id = p_game_id;
  else
    if (p_state -> 'winner') is distinct from 'null'::jsonb then
      return jsonb_build_object('ok', false, 'error', 'invalid_state');
    end if;
    update public.ludo_games
      set state = p_state, updated_at = now()
      where id = p_game_id;
  end if;
  select * into v_game from public.ludo_games where id = p_game_id;
  return jsonb_build_object('ok', true, 'game', to_jsonb(v_game));
end;
$$;
revoke all on function public.ludo_save_state(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.ludo_save_state(uuid, jsonb, timestamptz) to authenticated;

-- ৪) join/start/leave: row lock + banned/blocked + roster যাচাই ----------
create or replace function public.ludo_join_game(p_game_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb;
  v_me text := auth.uid()::text;
  v_elem jsonb;
  v_i integer;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if public.is_banned_user(auth.uid())
     or not exists (select 1 from public.profiles p where p.id = auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'error', 'game_not_waiting');
  end if;
  if public.is_banned_user(v_game.host_id)
     or public.is_blocked_either(v_game.host_id, auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  if jsonb_typeof(v_players) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state');
  end if;
  for v_i in 0 .. jsonb_array_length(v_players) - 1 loop
    v_elem := v_players -> v_i;
    if v_elem ->> 'user_id' = v_me then
      return jsonb_build_object('ok', false, 'error', 'already_joined');
    end if;
    if (v_elem ->> 'user_id') ~ '^[0-9a-fA-F-]{36}$'
       and public.is_blocked_either((v_elem ->> 'user_id')::uuid, auth.uid()) then
      return jsonb_build_object('ok', false, 'error', 'blocked');
    end if;
  end loop;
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
revoke all on function public.ludo_join_game(uuid) from public, anon;
grant execute on function public.ludo_join_game(uuid) to authenticated;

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
  v_ids text[];
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if public.is_banned_user(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id for update;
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
  if jsonb_typeof(v_players) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state');
  end if;
  v_n := jsonb_array_length(v_players);
  if v_n < 2 then
    return jsonb_build_object('ok', false, 'error', 'need_two_players');
  end if;
  if v_n > v_game.max_players or v_n > 4 then
    return jsonb_build_object('ok', false, 'error', 'game_full');
  end if;
  select array_agg(x ->> 'user_id') into v_ids
    from jsonb_array_elements(v_players) x;
  if (select count(distinct u) from unnest(v_ids) u) <> v_n
     or not (auth.uid()::text = any (v_ids))
     or exists (select 1 from unnest(v_ids) u
                where u !~ '^[0-9a-fA-F-]{36}$'
                   or not exists (select 1 from public.profiles p
                                  where p.id = u::uuid and not p.is_banned)) then
    return jsonb_build_object('ok', false, 'error', 'invalid_players');
  end if;
  if v_n = 2 then v_colors := array['red', 'yellow'];
  elsif v_n = 3 then v_colors := array['red', 'green', 'yellow'];
  else v_colors := array['red', 'green', 'yellow', 'blue'];
  end if;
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
revoke all on function public.ludo_start_game(uuid) from public, anon;
grant execute on function public.ludo_start_game(uuid) to authenticated;

-- leave: v40-এর যুক্তি হুবহু, শুধু row lock যোগ (race-এ roster ফিরে আসা নয়)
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
  select * into v_game from public.ludo_games where id = p_game_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.status = 'finished' or v_game.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'game_over');
  end if;
  v_players := coalesce(v_game.state -> 'players', '[]'::jsonb);
  if jsonb_typeof(v_players) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state');
  end if;
  v_tokens := coalesce(v_game.state -> 'tokens', '{}'::jsonb);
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
  v_next_color := v_game.state ->> 'turn';
  if v_my_color is not null and v_game.state ->> 'turn' = v_my_color then
    v_next_idx := (v_idx + 1) % (v_left_count + 1);
    if v_next_idx > v_idx then
      v_next_color := (v_players -> (v_next_idx - 1)) ->> 'color';
    else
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
  else
    update public.ludo_games
      set state = jsonb_set(
          jsonb_set(v_game.state, '{players}', v_players),
          '{tokens}', v_tokens),
          updated_at = now()
      where id = p_game_id;
  end if;
  if v_game.host_id = auth.uid() then
    update public.ludo_games
      set host_id = ((v_players -> 0) ->> 'user_id')::uuid
      where id = p_game_id;
  end if;
  update public.ludo_games
    set state = jsonb_set(jsonb_set(state, '{dice}', 'null'::jsonb), '{sixes}', '0'::jsonb)
    where id = p_game_id
      and (state ->> 'turn') <> (v_game.state ->> 'turn');
  return jsonb_build_object('ok', true, 'players', v_left_count);
end;
$$;
revoke all on function public.ludo_leave_game(uuid) from public, anon;
grant execute on function public.ludo_leave_game(uuid) to authenticated;

-- ৫) host kick (waiting রুমে অবাঞ্ছিত খেলোয়াড় সরানো) ---------------------
create or replace function public.ludo_kick_player(p_game_id uuid, p_user_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_game public.ludo_games%rowtype;
  v_players jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_i integer;
  v_found boolean := false;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  select * into v_game from public.ludo_games where id = p_game_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'game_not_found');
  end if;
  if v_game.host_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_host');
  end if;
  if v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'error', 'game_not_waiting');
  end if;
  if p_user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'cannot_kick_self');
  end if;
  for v_i in 0 .. jsonb_array_length(coalesce(v_game.state -> 'players', '[]'::jsonb)) - 1 loop
    v_elem := (v_game.state -> 'players') -> v_i;
    if v_elem ->> 'user_id' = p_user_id::text then
      v_found := true;
    else
      v_players := v_players || jsonb_build_array(v_elem);
    end if;
  end loop;
  if not v_found then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;
  update public.ludo_games
    set state = jsonb_set(v_game.state, '{players}', v_players),
        updated_at = now()
    where id = p_game_id;
  return jsonb_build_object('ok', true, 'players', jsonb_array_length(v_players));
end;
$$;
revoke all on function public.ludo_kick_player(uuid, uuid) from public, anon;
grant execute on function public.ludo_kick_player(uuid, uuid) to authenticated;

-- ৬) ludo_invite বাড়তি guard: waiting+জায়গা আছে, প্রাপক খেলায় নেই/banned
--    নয়, post/event লিংক নয়, একই জনকে ঘণ্টায় সর্বোচ্চ ৩টি invite --------
create or replace function public.notifications_ludo_guard()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_gid uuid;
  v_game public.ludo_games%rowtype;
begin
  if new.type <> 'ludo_invite' then
    return new;
  end if;
  new.post_id := null;
  new.event_id := null;
  if coalesce(new.detail, '') !~ '^ludo:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    raise exception 'invalid ludo invite';
  end if;
  v_gid := split_part(new.detail, ':', 2)::uuid;
  select * into v_game from public.ludo_games where id = v_gid;
  if not found or v_game.status <> 'waiting'
     or jsonb_array_length(coalesce(v_game.state -> 'players', '[]'::jsonb)) >= v_game.max_players
     or new.user_id = v_game.host_id
     or coalesce(v_game.state -> 'players', '[]'::jsonb)
          @> jsonb_build_array(jsonb_build_object('user_id', new.user_id::text))
     or public.is_banned_user(new.user_id) then
    raise exception 'invalid ludo invite';
  end if;
  if (select count(*) from public.notifications n
      where n.actor_id = new.actor_id and n.user_id = new.user_id
        and n.type = 'ludo_invite'
        and n.created_at > now() - interval '1 hour') >= 3 then
    raise exception 'ludo invite rate limit';
  end if;
  return new;
end;
$$;
drop trigger if exists notifications_ludo_guard_trg on public.notifications;
create trigger notifications_ludo_guard_trg
  before insert on public.notifications
  for each row execute function public.notifications_ludo_guard();

-- ৭) বেনামে প্রশ্ন: প্রশ্নের snapshot পোস্টে (সব দর্শক কার্ড দেখবে) --------
alter table public.posts
  add column if not exists anon_question_text text
    check (anon_question_text is null
           or char_length(anon_question_text) between 1 and 500);
update public.posts p
  set anon_question_text = q.question
  from public.anon_questions q
  where p.anon_question_id = q.id and p.anon_question_text is null;

-- ভুয়া Q&A linkage বন্ধ: anon_question_id/text শুধু answer RPC বসাতে পারে
-- (RPC set local app.anon_answer='1' করে; সরাসরি insert/update-এ নয়)
create or replace function public.posts_anon_guard()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.anon_answer', true), '') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.anon_question_id is not null or new.anon_question_text is not null then
      raise exception 'anon question link is set by the answer function only';
    end if;
  else
    if new.anon_question_id is distinct from old.anon_question_id
       or new.anon_question_text is distinct from old.anon_question_text then
      raise exception 'anon question link cannot change';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists posts_anon_guard_trg on public.posts;
create trigger posts_anon_guard_trg
  before insert or update on public.posts
  for each row execute function public.posts_anon_guard();

-- ৮) answer RPC: lock, snapshot, পোস্ট মুছে গেলে আবার উত্তর, banned নয় --
create or replace function public.answer_anon_question(p_question_id uuid, p_answer text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_q public.anon_questions%rowtype;
  v_answer text;
  v_post_id uuid;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if public.is_banned_user(auth.uid()) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  v_answer := regexp_replace(coalesce(p_answer, ''), '^\s+|\s+$', '', 'g');
  if char_length(v_answer) < 1 or char_length(v_answer) > 1000 then
    return jsonb_build_object('ok', false, 'error', 'answer_length');
  end if;
  select * into v_q from public.anon_questions where id = p_question_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'question_not_found');
  end if;
  if v_q.target_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  -- উত্তর আছে + পোস্টও আছে = আবার নয়; পোস্ট মুছে গেলে (post_id null)
  -- আবার উত্তর দেওয়া যায় (আগে প্রশ্ন চিরতরে আটকে থাকত)
  if v_q.answer is not null and v_q.post_id is not null then
    return jsonb_build_object('ok', false, 'error', 'already_answered');
  end if;
  perform set_config('app.anon_answer', '1', true);
  insert into public.posts (user_id, content, visibility, anon_question_id, anon_question_text)
    values (auth.uid(), v_answer, 'public', p_question_id, v_q.question)
    returning id into v_post_id;
  update public.anon_questions
    set answer = v_answer, answered_at = now(), post_id = v_post_id
    where id = p_question_id;
  return jsonb_build_object('ok', true, 'post_id', v_post_id);
end;
$$;
revoke all on function public.answer_anon_question(uuid, text) from public, anon;
grant execute on function public.answer_anon_question(uuid, text) to authenticated;

-- ৯) anon insert guard: id/সময় সার্ভারের, ফাঁকা নয়, লক্ষ্যে spam সীমা -----
create or replace function public.anon_questions_insert_guard()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  new.id := gen_random_uuid();
  new.created_at := now();
  new.question := regexp_replace(coalesce(new.question, ''), '^\s+|\s+$', '', 'g');
  if char_length(new.question) < 1 or char_length(new.question) > 500 then
    raise exception 'question length';
  end if;
  if (select count(*) from public.anon_questions q
      where q.target_id = new.target_id
        and q.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too many questions right now';
  end if;
  return new;
end;
$$;
drop trigger if exists anon_questions_insert_guard_trg on public.anon_questions;
create trigger anon_questions_insert_guard_trg
  before insert on public.anon_questions
  for each row execute function public.anon_questions_insert_guard();

-- ============================================================================
-- যাচাই (SQL editor-এ আলাদা করে):
--   select proname, prosecdef from pg_proc where proname in
--     ('ludo_save_state','ludo_join_game','ludo_start_game','ludo_leave_game',
--      'ludo_kick_player','answer_anon_question','ludo_games_insert_guard',
--      'notifications_ludo_guard','posts_anon_guard',
--      'anon_questions_insert_guard'); -- ১০টি, সব prosecdef true
--   select policyname, cmd, roles from pg_policies
--     where schemaname='public' and tablename='ludo_games';
--     -- select/insert/delete authenticated; update পলিসি নেই
--   select tgname from pg_trigger where not tgisinternal and tgname in
--     ('ludo_games_insert_guard_trg','notifications_ludo_guard_trg',
--      'posts_anon_guard_trg','anon_questions_insert_guard_trg'); -- ৪টি
--   select column_name from information_schema.columns
--     where table_schema='public' and table_name='posts'
--       and column_name='anon_question_text'; -- ১ সারি
-- ============================================================================
