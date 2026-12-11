-- ============================================================================
-- DigitalSheba Social — migration v61 (batch-4 Phase 3 P3)
-- মেসেজ ফরওয়ার্ড + নিজের মেসেজ এডিট ("edited" চিহ্নসহ):
-- ১) messages.edited_at (সার্ভার বসায়) + messages.is_forwarded।
-- ২) insert guard: edited_at জন্মে null; ফরওয়ার্ড করা মেসেজে অন্যের
--    storage-এর media চলবে শুধু যদি সেই একই media-ওয়ালা কোনো মেসেজ
--    ফরওয়ার্ডকারীর নিজের দেখা থ্রেডে থাকে (অচেনা URL বসানো যাবে না)।
--    call record ফরওয়ার্ড করা যাবে না, ফরওয়ার্ডে reply-quote থাকবে না।
-- ৩) update: প্রেরক নিজের মেসেজের লেখা (caption-সহ) বদলাতে পারবে —
--    guard edited_at সার্ভার-সময়ে বসায়, বাকি সব কলাম অপরিবর্তনীয়;
--    প্রাপক আগের মতো শুধু is_read বদলাতে পারবে; প্রেরক নিজের
--    মেসেজ "Seen" করতে পারবে না। super_admin-ও অন্যের লেখা বদলাতে
--    পারবে না (মোছার ক্ষমতা আগের মতোই আলাদা policy-তে)।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) নতুন কলাম ---------------------------------------------------------------
alter table public.messages
  add column if not exists edited_at timestamptz;
alter table public.messages
  add column if not exists is_forwarded boolean not null default false;

-- ২) insert guard (v53-এর উপর ফরওয়ার্ড-নিয়ম যোগ) ------------------------------
create or replace function public.messages_insert_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_parent public.messages%rowtype;
  v_url text;
begin
  new.is_read := false;
  new.created_at := now();
  new.edited_at := null; -- এডিটের সময় শুধু update guard বসায়
  new.is_forwarded := coalesce(new.is_forwarded, false);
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
  if new.is_forwarded and new.parent_id is not null then
    raise exception 'forwarded message cannot carry a reply quote';
  end if;
  if new.call_info is not null then
    if new.is_forwarded then
      raise exception 'call records cannot be forwarded';
    end if;
    if new.call_info !~ '^(audio|video):(missed|declined|busy|ended( [0-9]+:[0-9]{2})?)$' then
      raise exception 'invalid call record';
    end if;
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
      -- ফরওয়ার্ড: অন্যের media চলবে শুধু যদি ঠিক সেই URL-এর মেসেজ
      -- প্রেরকের নিজের দেখা কোনো থ্রেডে (১-১ পক্ষ বা গ্রুপ সদস্য) থাকে
      if not new.is_forwarded or not exists (
        select 1 from public.messages m
        where (m.image_url = v_url or m.audio_url = v_url or m.video_url = v_url)
          and (m.sender_id = new.sender_id or m.receiver_id = new.sender_id
               or (m.conversation_id is not null
                   and public.is_conversation_member(m.conversation_id, new.sender_id)))
      ) then
        raise exception 'media must be uploaded to your own storage folder';
      end if;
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

-- ৩) update: প্রেরক লেখা এডিট, প্রাপক শুধু is_read ----------------------------
drop policy if exists "messages_update_receiver" on public.messages;
drop policy if exists "messages_update_party" on public.messages;
create policy "messages_update_party" on public.messages for update
  using (auth.uid() = sender_id or auth.uid() = receiver_id)
  with check (auth.uid() = sender_id or auth.uid() = receiver_id);

create or replace function public.messages_update_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new; -- service/SQL-editor পথ
  end if;
  -- পরিচয়/ঠিকানা/media/ধরন কখনোই বদলাবে না
  if new.id is distinct from old.id
     or new.sender_id is distinct from old.sender_id
     or new.receiver_id is distinct from old.receiver_id
     or new.conversation_id is distinct from old.conversation_id
     or new.image_url is distinct from old.image_url
     or new.audio_url is distinct from old.audio_url
     or new.video_url is distinct from old.video_url
     or new.call_info is distinct from old.call_info
     or new.parent_id is distinct from old.parent_id
     or new.location_lat is distinct from old.location_lat
     or new.location_lng is distinct from old.location_lng
     or new.sticker_id is distinct from old.sticker_id
     or new.is_forwarded is distinct from old.is_forwarded
     or new.created_at is distinct from old.created_at then
    raise exception 'only the message text or read marker can be changed';
  end if;
  if new.content is distinct from old.content then
    -- লেখা বদলাবে শুধু প্রেরক নিজে; call/sticker/location মেসেজে নয়
    if auth.uid() <> old.sender_id then
      raise exception 'only the sender can edit this message';
    end if;
    if old.call_info is not null or old.sticker_id is not null
       or old.location_lat is not null then
      raise exception 'this message cannot be edited';
    end if;
    new.content := coalesce(new.content, '');
    if char_length(new.content) > 4000 then
      raise exception 'message too long';
    end if;
    if btrim(new.content) = ''
       and old.image_url is null and old.audio_url is null
       and old.video_url is null then
      raise exception 'empty message';
    end if;
    if new.is_read is distinct from old.is_read then
      raise exception 'sender cannot change the read marker';
    end if;
    new.edited_at := now(); -- "edited" চিহ্নের সময় সার্ভারের
  else
    -- লেখা অপরিবর্তিত: শুধু প্রাপকের is_read বদল চলবে
    if new.edited_at is distinct from old.edited_at then
      raise exception 'edited marker is set by the server';
    end if;
    if new.is_read is distinct from old.is_read
       and (old.receiver_id is null or auth.uid() <> old.receiver_id) then
      raise exception 'only the receiver can change the read marker';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists messages_update_guard_trg on public.messages;
create trigger messages_update_guard_trg
  before update on public.messages
  for each row execute function public.messages_update_guard();

-- যাচাই (SQL editor-এ আলাদা করে চালানো যায়):
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'messages'
--    and column_name in ('edited_at', 'is_forwarded');
-- প্রত্যাশা: edited_at, is_forwarded — দুটো সারি।
-- select policyname from pg_policies where tablename = 'messages' order by policyname;
-- প্রত্যাশা: messages_delete_admin, messages_delete_sender, messages_insert_own,
-- messages_select_admin, messages_select_party, messages_update_party।
