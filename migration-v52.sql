-- ============================================================================
-- DigitalSheba Social — migration v52 (batch-4 B5 chat bug hunt)
-- চ্যাটের RLS ফাঁক বন্ধ:
--  ১) conversation_members-এর নিজের টেবিলে self-reference পলিসি
--     (infinite recursion ঝুঁকি) → SECURITY DEFINER helper দিয়ে বদল।
--  ২) সদস্য নিজের সারি অন্য গ্রুপে সরিয়ে যেকোনো গ্রুপে ঢুকতে পারত;
--     অ্যাডমিন created_by বদলে গ্রুপ দখল/মুছতে পারত; অ্যাডমিন
--     নির্মাতাকে সরাতে পারত; অ্যাডমিন সরাসরি admin সদস্য ঢোকাতে পারত।
--  ৩) প্রাপক পাওয়া মেসেজের লেখা/প্রেরক/সময় বদলে ফেলতে পারত এবং
--     প্রেরকের মেসেজ দুই দিক থেকেই মুছতে পারত।
--  ৪) ব্লক সার্ভারে কার্যকর ছিল না (blockedMe কখনো লোডই হতো না);
--     নিষিদ্ধ (banned) ব্যবহারকারী API দিয়ে মেসেজ পাঠাতে পারত।
--  ৫) গ্রুপ মেসেজে রিঅ্যাকশন RLS-এ আটকে ছিল (v15 গ্রুপের আগের);
--     message_reactions realtime publication-এ ছিল না।
--  ৬) যেকোনো admin (super_admin নয়) সব মেসেজ পড়তে/মুছতে পারত।
--  ৭) insert-এ is_read/created_at/call_info/parent_id/বাইরের media URL/
--     অসীম লেখা জাল করা যেত।
--  ৮) storage bucket-এ size/MIME সীমা ছিল না।
-- শুধু পলিসি/ট্রিগার/ফাংশন বদলায় — পুরনো ডেটা ছোঁয়া হয় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) Helper ফাংশন (SECURITY DEFINER — RLS recursion এড়াতে) -------------------
create or replace function public.is_conversation_member(p_conv uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conversation_members cm
                 where cm.conversation_id = p_conv and cm.user_id = p_uid);
$$;
create or replace function public.is_conversation_admin(p_conv uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conversation_members cm
                 where cm.conversation_id = p_conv and cm.user_id = p_uid
                   and cm.role = 'admin');
$$;
create or replace function public.is_blocked_either(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.blocks b
                 where (b.blocker_id = p_a and b.blocked_id = p_b)
                    or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
-- কে আমাকে ব্লক করেছে — শুধু id গুলো (blocks-এর RLS সরাসরি দেখতে দেয় না)
create or replace function public.my_blockers()
returns setof uuid language sql stable security definer set search_path = public as $$
  select b.blocker_id from public.blocks b where b.blocked_id = auth.uid();
$$;
grant execute on function public.is_conversation_member(uuid, uuid) to authenticated;
grant execute on function public.is_conversation_admin(uuid, uuid) to authenticated;
grant execute on function public.is_blocked_either(uuid, uuid) to authenticated;
grant execute on function public.my_blockers() to authenticated;

-- ২) conversations পলিসি -----------------------------------------------------
drop policy if exists "conversations_select_member" on public.conversations;
create policy "conversations_select_member" on public.conversations for select
  using (public.is_conversation_member(id, auth.uid()));

drop policy if exists "conversations_update_admin" on public.conversations;
create policy "conversations_update_admin" on public.conversations for update
  using (public.is_conversation_admin(id, auth.uid()))
  with check (public.is_conversation_admin(id, auth.uid()));

-- গ্রুপ মোছা: নির্মাতা নিজে, অথবা super_admin (সাধারণ admin নয়)
drop policy if exists "conversations_delete_admin" on public.conversations;
create policy "conversations_delete_admin" on public.conversations for delete
  using (public.is_super_admin(auth.uid()));

-- created_by জমাট + নাম ১–১০০ অক্ষর
create or replace function public.conversations_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.created_by is distinct from old.created_by then
    raise exception 'group creator cannot be changed';
  end if;
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 100 then
    raise exception 'group name must be 1-100 characters';
  end if;
  return new;
end;
$$;
drop trigger if exists conversations_guard_trg on public.conversations;
create trigger conversations_guard_trg
  before insert or update on public.conversations
  for each row execute function public.conversations_guard();

-- ৩) conversation_members পলিসি + গার্ড --------------------------------------
drop policy if exists "conversation_members_select_member" on public.conversation_members;
create policy "conversation_members_select_member" on public.conversation_members for select
  using (public.is_conversation_member(conversation_id, auth.uid()));

drop policy if exists "conversation_members_insert_creator_admin" on public.conversation_members;
create policy "conversation_members_insert_creator_admin" on public.conversation_members for insert
  with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or public.is_conversation_admin(conversation_id, auth.uid())
  );

drop policy if exists "conversation_members_update_creator_admin" on public.conversation_members;
create policy "conversation_members_update_creator_admin" on public.conversation_members for update
  using (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or public.is_conversation_admin(conversation_id, auth.uid())
  )
  with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or public.is_conversation_admin(conversation_id, auth.uid())
  );

-- মোছা: নিজে ছাড়তে পারে (নির্মাতা নয় — সে গ্রুপ মুছবে), নির্মাতা/অ্যাডমিন
-- অন্যকে সরাতে পারে কিন্তু নির্মাতাকে কখনো নয়
drop policy if exists "conversation_members_delete_self_creator_admin" on public.conversation_members;
create policy "conversation_members_delete_self_creator_admin" on public.conversation_members for delete
  using (
    (auth.uid() = user_id and not exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.created_by = user_id))
    or ((exists (select 1 from public.conversations c
                 where c.id = conversation_id and c.created_by = auth.uid())
         or public.is_conversation_admin(conversation_id, auth.uid()))
        and not exists (select 1 from public.conversations c
                        where c.id = conversation_id and c.created_by = user_id))
  );

-- সারির পরিচয় জমাট: conversation_id/user_id/joined_at বদলানো যাবে না;
-- last_read_at শুধু নিজের সারিতে নিজে বদলাতে পারে
create or replace function public.conversation_members_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- admin ভূমিকা শুধু নির্মাতা দিতে পারে; বাকিরা member হিসেবে ঢোকে
    if new.role = 'admin' and not exists (
      select 1 from public.conversations c
      where c.id = new.conversation_id and c.created_by = auth.uid()
    ) then
      new.role := 'member';
    end if;
    new.joined_at := now();
    new.last_read_at := now();
    return new;
  end if;
  if new.conversation_id is distinct from old.conversation_id
     or new.user_id is distinct from old.user_id
     or new.joined_at is distinct from old.joined_at then
    raise exception 'membership identity cannot be changed';
  end if;
  if new.last_read_at is distinct from old.last_read_at
     and auth.uid() is not null and auth.uid() <> old.user_id then
    raise exception 'only the member can change their read marker';
  end if;
  return new;
end;
$$;
drop trigger if exists conversation_members_guard_trg on public.conversation_members;
create trigger conversation_members_guard_trg
  before insert or update on public.conversation_members
  for each row execute function public.conversation_members_guard();

-- ৪) messages পলিসি -----------------------------------------------------------
drop policy if exists "messages_select_party" on public.messages;
create policy "messages_select_party" on public.messages for select
  using (
    auth.uid() = sender_id
    or auth.uid() = receiver_id
    or (conversation_id is not null
        and public.is_conversation_member(conversation_id, auth.uid()))
  );

-- পাঠানো: নিজের নামে, banned নয়, ১-১-এ ব্লক থাকলে নয়, গ্রুপে সদস্য হলেই
drop policy if exists "messages_insert_own" on public.messages;
create policy "messages_insert_own" on public.messages for insert
  with check (
    auth.uid() = sender_id
    and not exists (select 1 from public.profiles p
                    where p.id = auth.uid() and p.is_banned)
    and (
      (receiver_id is not null and receiver_id <> sender_id
       and not public.is_blocked_either(sender_id, receiver_id))
      or (conversation_id is not null
          and public.is_conversation_member(conversation_id, auth.uid()))
    )
  );

-- মোছা: শুধু প্রেরক (প্রাপক আর দুই দিক থেকে মুছতে পারে না)
drop policy if exists "messages_delete_party" on public.messages;
create policy "messages_delete_sender" on public.messages for delete
  using (auth.uid() = sender_id);

-- তদারকি: শুধু super_admin
drop policy if exists "messages_select_admin" on public.messages;
create policy "messages_select_admin" on public.messages for select
  using (public.is_super_admin(auth.uid()));
drop policy if exists "messages_delete_admin" on public.messages;
create policy "messages_delete_admin" on public.messages for delete
  using (public.is_super_admin(auth.uid()));

-- insert গার্ড: is_read/created_at সার্ভারের, লেখা ≤৪০০০, খালি মেসেজ নয়,
-- call_info আসল আকারের, parent একই থ্রেডের, media নিজের/প্রাপকের storage-এর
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
  if new.call_info is not null
     and new.call_info !~ '^(audio|video):(missed|declined|busy|ended( [0-9]+:[0-9]{2})?)$' then
    raise exception 'invalid call record';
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

-- update গার্ড: প্রাপক শুধু is_read বদলাতে পারে, আর কিছু নয়
create or replace function public.messages_update_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_super_admin(auth.uid()) then
    return new;
  end if;
  if new.sender_id is distinct from old.sender_id
     or new.receiver_id is distinct from old.receiver_id
     or new.conversation_id is distinct from old.conversation_id
     or new.content is distinct from old.content
     or new.image_url is distinct from old.image_url
     or new.audio_url is distinct from old.audio_url
     or new.video_url is distinct from old.video_url
     or new.call_info is distinct from old.call_info
     or new.parent_id is distinct from old.parent_id
     or new.location_lat is distinct from old.location_lat
     or new.location_lng is distinct from old.location_lng
     or new.sticker_id is distinct from old.sticker_id
     or new.created_at is distinct from old.created_at then
    raise exception 'only the read marker can be changed';
  end if;
  return new;
end;
$$;
drop trigger if exists messages_update_guard_trg on public.messages;
create trigger messages_update_guard_trg
  before update on public.messages
  for each row execute function public.messages_update_guard();

-- ৫) message_reactions: গ্রুপ সদস্যরাও পড়তে/দিতে পারে ------------------------
drop policy if exists "message_reactions_select_party" on public.message_reactions;
create policy "message_reactions_select_party" on public.message_reactions for select
  using (exists (
    select 1 from public.messages m
    where m.id = message_reactions.message_id
      and (auth.uid() = m.sender_id or auth.uid() = m.receiver_id
           or (m.conversation_id is not null
               and public.is_conversation_member(m.conversation_id, auth.uid())))
  ));
drop policy if exists "message_reactions_insert_party" on public.message_reactions;
create policy "message_reactions_insert_party" on public.message_reactions for insert
  with check (auth.uid() = user_id and exists (
    select 1 from public.messages m
    where m.id = message_reactions.message_id
      and (auth.uid() = m.sender_id or auth.uid() = m.receiver_id
           or (m.conversation_id is not null
               and public.is_conversation_member(m.conversation_id, auth.uid())))
  ));
create or replace function public.message_reactions_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.message_id is distinct from old.message_id
     or new.user_id is distinct from old.user_id then
    raise exception 'reaction identity cannot be changed';
  end if;
  return new;
end;
$$;
drop trigger if exists message_reactions_guard_trg on public.message_reactions;
create trigger message_reactions_guard_trg
  before update on public.message_reactions
  for each row execute function public.message_reactions_guard();

-- realtime-এ রিঅ্যাকশন (আগে ছিল না — হ্যান্ডলার কখনো চলতই না)
do $$
begin
  begin
    alter publication supabase_realtime add table public.message_reactions;
  exception when duplicate_object then null;
  end;
end $$;

-- ৬) ডাকনাম/রং সারির পরিচয় জমাট ---------------------------------------------
create or replace function public.chat_nicknames_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.setter_id is distinct from old.setter_id
     or new.target_id is distinct from old.target_id
     or new.conversation_id is distinct from old.conversation_id then
    raise exception 'nickname identity cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists chat_nicknames_guard_trg on public.chat_nicknames;
create trigger chat_nicknames_guard_trg
  before update on public.chat_nicknames
  for each row execute function public.chat_nicknames_guard();

create or replace function public.chat_colors_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.peer_a is distinct from old.peer_a
     or new.peer_b is distinct from old.peer_b then
    raise exception 'chat colour pair cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists chat_colors_guard_trg on public.chat_colors;
create trigger chat_colors_guard_trg
  before update on public.chat_colors
  for each row execute function public.chat_colors_guard();

-- ৭) storage bucket: ৫০ MB + শুধু ছবি/ভিডিও/অডিও MIME -------------------------
update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
      'image/heic', 'image/heif',
      'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
      'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav',
      'audio/x-wav', 'audio/aac', 'audio/x-m4a', 'audio/m4a'
    ]
where id = 'media';

-- যাচাই (আলাদা query হিসেবে চালান):
-- select proname, prosecdef from pg_proc where proname in
--   ('is_conversation_member','is_conversation_admin','is_blocked_either',
--    'my_blockers','messages_insert_guard','messages_update_guard',
--    'conversation_members_guard','conversations_guard');
-- প্রত্যাশা: ৮ সারি, সব prosecdef true।
-- select policyname from pg_policies where tablename = 'messages' order by policyname;
-- প্রত্যাশা: messages_delete_admin, messages_delete_sender, messages_insert_own,
-- messages_select_admin, messages_select_party, messages_update_receiver।
-- select tgname from pg_trigger where tgname like '%_guard_trg' order by tgname;
-- select file_size_limit, allowed_mime_types from storage.buckets where id = 'media';
