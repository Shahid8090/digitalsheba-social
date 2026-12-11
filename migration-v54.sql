-- ============================================================================
-- DigitalSheba migration v54 (batch-4 B7: friends/follow/block bug hunt)
--  ১) CRITICAL: friend_requests/follow_requests insert-এ status ক্লায়েন্ট
--     বসাতে পারত — status='accepted'/'approved' দিয়ে সরাসরি বন্ধুত্ব/
--     ব্যক্তিগত অ্যাকাউন্টে ফলো, সম্মতি ছাড়াই। Guard trigger এখন insert-এ
--     status='pending', created_at=now(), accepted_at=null জোর করে;
--     update-এ শুধু pending→accepted/declined (প্রাপক), বাকি সব জমাট।
--  ২) approve_follow_request: auth.uid() null হলে তুলনা null হয়ে গার্ড
--     পেরিয়ে যেত (anon RPC-তে অনুমোদন!) + কোনো revoke/grant ছিল না।
--     এখন null-চেক, row lock, banned/blocked চেক, revoke/grant।
--  ৩) accept_friend_request RPC (definer): আগের ক্লায়েন্ট পথে দুই দিকের
--     follows upsert RLS-এ (auth.uid()=follower_id) ব্যর্থ হতো — status
--     accepted হলেও error toast, নোটিফিকেশন যেত না, counts নড়ত না।
--     এখন এক কলেই atomic: accepted + দুই follows + follow_requests পরিষ্কার।
--  ৪) ব্লক সার্ভারেই কার্যকর: blocks insert-এ trigger দুই দিকের follows/
--     friend_requests/follow_requests মুছে দেয় (আগে শুধু ক্লায়েন্ট, তাও
--     উল্টো দিকের follow RLS-এ নীরবে ০ সারি)। follows delete এখন দুই
--     পক্ষের যেকোনো একজন (remove follower সম্ভব)। accepted friend সারি
--     মুছলে (unfriend) follows+follow_requests-ও সার্ভারে মোছে।
--  ৫) সব insert-এ banned/blocked চেক (guard trigger-এ, definer helper
--     দিয়ে — কাঁচা blocks subquery RLS-এ অর্ধেক দেখত)। created_at জমাট।
--  ৬) উল্টো দিকের duplicate friend request: পুরনো জোড়া dedupe (accepted
--     > pending > declined, তারপর পুরনোটা) + least/greatest unique index।
--  ৭) follows select শুধু authenticated (anon social-graph scraping বন্ধ)।
--     is_friend_of/is_blocked_either oracle বন্ধ: পক্ষ/admin ছাড়া false,
--     anon/public থেকে revoke।
--  ৮) জন্মদিন ২৯ ফেব্রুয়ারি: অধিবর্ষ ছাড়া বছরে ২৮ ফেব্রুয়ারি ধরা হয়
--     (ক্লায়েন্ট তালিকা/ক্যালেন্ডারের সঙ্গে একই নিয়ম) + blocked চেক।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) helper oracle বন্ধ -------------------------------------------------------
create or replace function public.is_friend_of(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_a is not null and p_b is not null and p_a <> p_b
    and (auth.uid() is null or auth.uid() = p_a or auth.uid() = p_b
         or public.is_admin(auth.uid()))
    and exists (select 1 from public.friend_requests fr
                where fr.status = 'accepted'
                  and ((fr.sender_id = p_a and fr.receiver_id = p_b)
                       or (fr.sender_id = p_b and fr.receiver_id = p_a)));
$$;
revoke all on function public.is_friend_of(uuid, uuid) from public, anon;
grant execute on function public.is_friend_of(uuid, uuid) to authenticated;

create or replace function public.is_blocked_either(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_a is not null and p_b is not null
    and (auth.uid() is null or auth.uid() = p_a or auth.uid() = p_b
         or public.is_admin(auth.uid()))
    and exists (select 1 from public.blocks b
                where (b.blocker_id = p_a and b.blocked_id = p_b)
                   or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function public.is_blocked_either(uuid, uuid) from public, anon;
grant execute on function public.is_blocked_either(uuid, uuid) to authenticated;

revoke all on function public.my_blockers() from public, anon;
grant execute on function public.my_blockers() to authenticated;

-- banned যাচাই helper (guard গুলোতে বারবার লাগে)
create or replace function public.is_banned_user(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = p_uid and p.is_banned);
$$;
revoke all on function public.is_banned_user(uuid) from public, anon;
grant execute on function public.is_banned_user(uuid) to authenticated;

-- ২) উল্টো দিকের duplicate friend request dedupe + symmetric unique ---------
delete from public.friend_requests fr
using public.friend_requests keep
where least(fr.sender_id, fr.receiver_id) = least(keep.sender_id, keep.receiver_id)
  and greatest(fr.sender_id, fr.receiver_id) = greatest(keep.sender_id, keep.receiver_id)
  and fr.id <> keep.id
  and (
    (case keep.status when 'accepted' then 3 when 'pending' then 2 else 1 end)
      > (case fr.status when 'accepted' then 3 when 'pending' then 2 else 1 end)
    or ((case keep.status when 'accepted' then 3 when 'pending' then 2 else 1 end)
      = (case fr.status when 'accepted' then 3 when 'pending' then 2 else 1 end)
      and (keep.created_at < fr.created_at
           or (keep.created_at = fr.created_at and keep.id < fr.id)))
  );
create unique index if not exists idx_friend_req_pair
  on public.friend_requests (least(sender_id, receiver_id), greatest(sender_id, receiver_id));

-- ৩) friend_requests guard ----------------------------------------------------
create or replace function public.friend_requests_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.status := 'pending';
    new.created_at := now();
    new.accepted_at := null;
    if auth.uid() is not null then
      if new.sender_id <> auth.uid() then
        raise exception 'friend request sender must be yourself';
      end if;
      if public.is_banned_user(new.sender_id) or public.is_banned_user(new.receiver_id) then
        raise exception 'account unavailable';
      end if;
      if public.is_blocked_either(new.sender_id, new.receiver_id) then
        raise exception 'blocked';
      end if;
      if public.is_friend_of(new.sender_id, new.receiver_id) then
        raise exception 'already friends';
      end if;
    end if;
    return new;
  end if;
  -- UPDATE: শুধু প্রাপক, শুধু pending থেকে accepted/declined; বাকি জমাট
  if auth.uid() is not null and not public.is_admin(auth.uid()) then
    if old.receiver_id <> auth.uid() then
      raise exception 'only the receiver can respond';
    end if;
    if old.status <> 'pending' or new.status not in ('accepted', 'declined') then
      raise exception 'request is no longer pending';
    end if;
    if new.status = 'accepted'
       and (public.is_banned_user(old.sender_id)
            or public.is_blocked_either(old.sender_id, old.receiver_id)) then
      raise exception 'account unavailable';
    end if;
  end if;
  new.id := old.id;
  new.sender_id := old.sender_id;
  new.receiver_id := old.receiver_id;
  new.created_at := old.created_at;
  if new.status = 'accepted' and old.status <> 'accepted' then
    new.accepted_at := now();
  elsif new.status <> 'accepted' then
    new.accepted_at := null;
  else
    new.accepted_at := old.accepted_at;
  end if;
  return new;
end;
$$;
drop trigger if exists friend_requests_guard_trg on public.friend_requests;
create trigger friend_requests_guard_trg
  before insert or update on public.friend_requests
  for each row execute function public.friend_requests_guard();

-- accepted সারি মুছলে (unfriend/admin erase) follows + follow_requests-ও মোছে
create or replace function public.friend_requests_sever()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'accepted' then
    delete from public.follows
     where (follower_id = old.sender_id and following_id = old.receiver_id)
        or (follower_id = old.receiver_id and following_id = old.sender_id);
    delete from public.follow_requests
     where (requester_id = old.sender_id and target_id = old.receiver_id)
        or (requester_id = old.receiver_id and target_id = old.sender_id);
  end if;
  return old;
end;
$$;
drop trigger if exists friend_requests_sever_trg on public.friend_requests;
create trigger friend_requests_sever_trg
  after delete on public.friend_requests
  for each row execute function public.friend_requests_sever();

-- ৪) follow_requests guard -----------------------------------------------------
create or replace function public.follow_requests_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.status := 'pending';
    new.created_at := now();
    if auth.uid() is not null then
      if new.requester_id <> auth.uid() then
        raise exception 'follow request must be your own';
      end if;
      if public.is_banned_user(new.requester_id) or public.is_banned_user(new.target_id) then
        raise exception 'account unavailable';
      end if;
      if public.is_blocked_either(new.requester_id, new.target_id) then
        raise exception 'blocked';
      end if;
      if exists (select 1 from public.follows f
                 where f.follower_id = new.requester_id and f.following_id = new.target_id) then
        raise exception 'already following';
      end if;
    end if;
    return new;
  end if;
  -- UPDATE শুধু approve RPC (definer) দিয়ে; সরাসরি update পলিসি নেই, তবু জমাট
  new.id := old.id;
  new.requester_id := old.requester_id;
  new.target_id := old.target_id;
  new.created_at := old.created_at;
  if old.status <> 'pending' or new.status not in ('pending', 'approved') then
    raise exception 'request is no longer pending';
  end if;
  return new;
end;
$$;
drop trigger if exists follow_requests_guard_trg on public.follow_requests;
create trigger follow_requests_guard_trg
  before insert or update on public.follow_requests
  for each row execute function public.follow_requests_guard();

-- ৫) follows / blocks guard + ব্লকে sever --------------------------------------
create or replace function public.follows_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  if auth.uid() is not null then
    -- accept/approve RPC definer হলেও auth.uid() থাকে পক্ষের একজন;
    -- তৃতীয় পক্ষের নামে follow বসানো যাবে না
    if auth.uid() <> new.follower_id and auth.uid() <> new.following_id then
      raise exception 'cannot follow for someone else';
    end if;
    if public.is_banned_user(new.follower_id) or public.is_banned_user(new.following_id) then
      raise exception 'account unavailable';
    end if;
    if public.is_blocked_either(new.follower_id, new.following_id) then
      raise exception 'blocked';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists follows_guard_trg on public.follows;
create trigger follows_guard_trg
  before insert on public.follows
  for each row execute function public.follows_guard();

create or replace function public.blocks_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  if auth.uid() is not null and new.blocker_id <> auth.uid() then
    raise exception 'block must be your own';
  end if;
  return new;
end;
$$;
drop trigger if exists blocks_guard_trg on public.blocks;
create trigger blocks_guard_trg
  before insert on public.blocks
  for each row execute function public.blocks_guard();

create or replace function public.blocks_sever()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.follows
   where (follower_id = new.blocker_id and following_id = new.blocked_id)
      or (follower_id = new.blocked_id and following_id = new.blocker_id);
  delete from public.friend_requests
   where (sender_id = new.blocker_id and receiver_id = new.blocked_id)
      or (sender_id = new.blocked_id and receiver_id = new.blocker_id);
  delete from public.follow_requests
   where (requester_id = new.blocker_id and target_id = new.blocked_id)
      or (requester_id = new.blocked_id and target_id = new.blocker_id);
  return new;
end;
$$;
drop trigger if exists blocks_sever_trg on public.blocks;
create trigger blocks_sever_trg
  after insert on public.blocks
  for each row execute function public.blocks_sever();

-- follows delete: দুই পক্ষের যেকোনো একজন (unfollow / remove follower)
drop policy if exists "follows_delete_own" on public.follows;
create policy "follows_delete_party" on public.follows for delete
  to authenticated
  using (auth.uid() = follower_id or auth.uid() = following_id);

-- follows select: anon নয়
drop policy if exists "follows_select_all" on public.follows;
create policy "follows_select_auth" on public.follows for select
  to authenticated using (true);

-- follow_requests admin delete (admin erase-এর ধারাবাহিকতা)
drop policy if exists "follow_requests_delete_admin" on public.follow_requests;
create policy "follow_requests_delete_admin" on public.follow_requests for delete
  to authenticated using (public.is_admin(auth.uid()));

-- ৬) accept_friend_request RPC -------------------------------------------------
create or replace function public.accept_friend_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  r public.friend_requests%rowtype;
begin
  if auth.uid() is null then
    return false;
  end if;
  if public.is_banned_user(auth.uid()) then
    return false;
  end if;
  select * into r from public.friend_requests where id = p_request_id for update;
  if not found or r.receiver_id <> auth.uid() or r.status <> 'pending' then
    return false;
  end if;
  if public.is_banned_user(r.sender_id)
     or public.is_blocked_either(r.sender_id, r.receiver_id) then
    return false;
  end if;
  update public.friend_requests set status = 'accepted' where id = r.id;
  insert into public.follows (follower_id, following_id)
    values (r.sender_id, r.receiver_id), (r.receiver_id, r.sender_id)
    on conflict do nothing;
  delete from public.follow_requests
   where (requester_id = r.sender_id and target_id = r.receiver_id)
      or (requester_id = r.receiver_id and target_id = r.sender_id);
  return true;
end;
$$;
revoke all on function public.accept_friend_request(uuid) from public, anon;
grant execute on function public.accept_friend_request(uuid) to authenticated;

-- ৭) approve_follow_request ঠিক করা ---------------------------------------------
create or replace function public.approve_follow_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  r public.follow_requests%rowtype;
begin
  if auth.uid() is null then
    return false;
  end if;
  if public.is_banned_user(auth.uid()) then
    return false;
  end if;
  select * into r from public.follow_requests where id = p_request_id for update;
  if not found or r.target_id <> auth.uid() or r.status <> 'pending' then
    return false;
  end if;
  if public.is_banned_user(r.requester_id)
     or public.is_blocked_either(r.requester_id, r.target_id) then
    return false;
  end if;
  insert into public.follows (follower_id, following_id)
    values (r.requester_id, r.target_id)
    on conflict do nothing;
  update public.follow_requests set status = 'approved' where id = r.id;
  return true;
end;
$$;
revoke all on function public.approve_follow_request(uuid) from public, anon;
grant execute on function public.approve_follow_request(uuid) to authenticated;

-- ৮) জন্মদিন: ২৯ ফেব্রুয়ারি → অধিবর্ষ ছাড়া বছরে ২৮ ফেব্রুয়ারি + blocked চেক --
-- (create_daily_notification-এর বাকি অংশ v32-এর মতোই; শুধু birthday যাচাই বদল)
create or replace function public.create_daily_notification(
  p_type text, p_actor_id uuid, p_post_id uuid, p_detail text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Dhaka')::date;
  v_post public.posts%rowtype;
  v_want date;
begin
  if v_me is null then
    return false;
  end if;
  if p_type not in ('birthday', 'memory') then
    return false;
  end if;
  if not public.notif_type_enabled(v_me, p_type) then
    return false;
  end if;
  if exists (
    select 1 from public.notifications n
    where n.user_id = v_me and n.type = p_type and n.actor_id = p_actor_id
      and n.post_id is not distinct from p_post_id
      and (n.created_at at time zone 'Asia/Dhaka')::date = v_today
  ) then
    return false;
  end if;

  if p_type = 'birthday' then
    if p_post_id is not null or p_actor_id is null or p_actor_id = v_me then
      return false;
    end if;
    if public.is_blocked_either(v_me, p_actor_id)
       or public.is_banned_user(p_actor_id) then
      return false;
    end if;
    if not public.is_friend_of(v_me, p_actor_id)
       and not (exists (select 1 from public.follows f1
                        where f1.follower_id = v_me and f1.following_id = p_actor_id)
                and exists (select 1 from public.follows f2
                            where f2.follower_id = p_actor_id and f2.following_id = v_me)) then
      return false;
    end if;
    -- জন্মদিন আজ কি না; ২৯ ফেব্রুয়ারি জন্ম হলে অধিবর্ষ ছাড়া বছরে
    -- ২৮ ফেব্রুয়ারিতে ধরা হয় (ক্লায়েন্ট তালিকার সঙ্গে মিলিয়ে)
    if not exists (
      select 1 from public.profiles p
      where p.id = p_actor_id and p.dob is not null
        and (
          (extract(month from p.dob) = extract(month from v_today)
           and extract(day from p.dob) = extract(day from v_today))
          or (extract(month from p.dob) = 2 and extract(day from p.dob) = 29
              and extract(month from v_today) = 2 and extract(day from v_today) = 28
              and not (extract(year from v_today)::int % 4 = 0
                       and (extract(year from v_today)::int % 100 <> 0
                            or extract(year from v_today)::int % 400 = 0)))
        )
    ) then
      return false;
    end if;
  else -- 'memory'
    if p_actor_id <> v_me or p_post_id is null
       or p_detail not in ('1y', '6m') then
      return false;
    end if;
    select * into v_post from public.posts where id = p_post_id;
    if not found then
      return false;
    end if;
    if v_post.user_id <> v_me or v_post.page_id is not null
       or v_post.group_id is not null or v_post.status <> 'published' then
      return false;
    end if;
    v_want := case when p_detail = '1y'
                   then v_today - interval '1 year'
                   else v_today - interval '6 months' end;
    if (v_post.created_at at time zone 'Asia/Dhaka')::date <> v_want then
      return false;
    end if;
  end if;

  insert into public.notifications (user_id, actor_id, type, post_id, detail)
    values (v_me, p_actor_id, p_type, p_post_id, p_detail);
  return true;
end;
$$;
revoke all on function public.create_daily_notification(text, uuid, uuid, text) from public, anon;
grant execute on function public.create_daily_notification(text, uuid, uuid, text) to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select proname, prosecdef from pg_proc where proname in
--   ('accept_friend_request','approve_follow_request','friend_requests_guard',
--    'follow_requests_guard','follows_guard','blocks_guard','blocks_sever',
--    'friend_requests_sever','is_banned_user','is_friend_of','is_blocked_either');
--   -- আশা: ১১টি, সব prosecdef true
-- select tgname from pg_trigger where not tgisinternal and tgname like '%_trg'
--   and tgrelid in ('public.friend_requests'::regclass,'public.follow_requests'::regclass,
--                   'public.follows'::regclass,'public.blocks'::regclass);
--   -- আশা: friend_requests_guard_trg, friend_requests_sever_trg,
--   --       follow_requests_guard_trg, follows_guard_trg, blocks_guard_trg, blocks_sever_trg
-- select polname from pg_policies where tablename = 'follows';
--   -- আশা: follows_select_auth, follows_insert_own, follows_delete_party, follows_delete_admin
-- select indexname from pg_indexes where indexname = 'idx_friend_req_pair';
-- select has_function_privilege('anon','public.approve_follow_request(uuid)','execute'),
--        has_function_privilege('anon','public.accept_friend_request(uuid)','execute');
--   -- আশা: false, false
