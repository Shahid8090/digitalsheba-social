-- ============================================================================
-- DigitalSheba Social — migration v36
-- চ্যাটের ডাকনাম + চ্যাটের রং (batch-3 item 12, v8.19): প্রতি ১-১ চ্যাটে
-- অন্যের জন্য নিজের দেখা ডাকনাম (শুধু যে দেয় সেই দেখে), আর প্রতি চ্যাটে
-- একটি অ্যাকসেন্ট রং (দুজন/সবাই একই রং দেখে — নিজের বাবল + হেডার)।
-- ১-১ চ্যাটের কোনো conversations সারি নেই (মেসেজ receiver_id-এ থাকে),
-- তাই ১-১ রং আলাদা chat_colors টেবিলে জোড়া-কীতে (peer_a < peer_b) থাকে;
-- গ্রুপের রং conversations.accent_color কলামে থাকে।
-- ডাকনাম chat_nicknames-এ: conversation_id null = ১-১ (setter+target-এ
-- একটি), সেট করা থাকলে = ওই গ্রুপে ওই সদস্যের ডাকনাম।
-- লেখা (insert/update/delete) তিনটি SECURITY DEFINER RPC দিয়ে হয় —
-- সার্ভারেই যাচাই (নাম ১–৩০ অক্ষর, রং #RRGGBB, গ্রুপে সদস্য কি না) আর
-- আংশিক ইউনিক ইনডেক্সে ON CONFLICT upsert; পড়া সরাসরি টেবিল থেকে
-- (RLS: নিজের সারিই দেখে)। শুধু যোগ-ধর্মী; পুরনো ডেটা বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) গ্রুপ চ্যাটের রং — conversations-এ নতুন কলাম
alter table public.conversations
  add column if not exists accent_color text
  constraint conversations_accent_color_check
  check (accent_color is null or accent_color ~ '^#[0-9a-fA-F]{6}$');

-- ২) চ্যাটের ডাকনাম
create table if not exists public.chat_nicknames (
  id              uuid primary key default gen_random_uuid(),
  setter_id       uuid not null references public.profiles (id) on delete cascade,
  target_id       uuid not null references public.profiles (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  nickname        text not null
                  constraint chat_nicknames_nickname_check
                  check (char_length(nickname) between 1 and 30),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint chat_nicknames_no_self check (setter_id <> target_id)
);
-- ১-১: এক setter-এর এক target-এর একটিই ডাকনাম
create unique index if not exists chat_nicknames_1to1_unique
  on public.chat_nicknames (setter_id, target_id) where conversation_id is null;
-- গ্রুপ: এক গ্রুপে এক setter-এর এক সদস্যের একটিই ডাকনাম
create unique index if not exists chat_nicknames_group_unique
  on public.chat_nicknames (conversation_id, setter_id, target_id) where conversation_id is not null;

alter table public.chat_nicknames enable row level security;
drop policy if exists "chat_nicknames_select_own" on public.chat_nicknames;
drop policy if exists "chat_nicknames_insert_own" on public.chat_nicknames;
drop policy if exists "chat_nicknames_update_own" on public.chat_nicknames;
drop policy if exists "chat_nicknames_delete_own" on public.chat_nicknames;
-- শুধু নিজের দেওয়া ডাকনামই দেখে/বদলায়/মোছে (অন্যের ডাকনাম কখনো দেখা যায় না)
create policy "chat_nicknames_select_own" on public.chat_nicknames for select
  using (auth.uid() = setter_id);
create policy "chat_nicknames_insert_own" on public.chat_nicknames for insert
  with check (
    auth.uid() = setter_id
    and (conversation_id is null or exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = chat_nicknames.conversation_id
        and cm.user_id = auth.uid()
    ))
  );
create policy "chat_nicknames_update_own" on public.chat_nicknames for update
  using (auth.uid() = setter_id) with check (auth.uid() = setter_id);
create policy "chat_nicknames_delete_own" on public.chat_nicknames for delete
  using (auth.uid() = setter_id);

-- ৩) ১-১ চ্যাটের রং — জোড়া-কী (ছোট id আগে, যাতে (A,B) আর (B,A) একই সারি হয়)
create table if not exists public.chat_colors (
  id         uuid primary key default gen_random_uuid(),
  peer_a     uuid not null references public.profiles (id) on delete cascade,
  peer_b     uuid not null references public.profiles (id) on delete cascade,
  color      text not null
             constraint chat_colors_color_check
             check (color ~ '^#[0-9a-fA-F]{6}$'),
  updated_at timestamptz not null default now(),
  constraint chat_colors_ordered check (peer_a < peer_b),
  constraint chat_colors_no_self check (peer_a <> peer_b),
  constraint chat_colors_one_pair unique (peer_a, peer_b)
);

alter table public.chat_colors enable row level security;
drop policy if exists "chat_colors_select_party" on public.chat_colors;
drop policy if exists "chat_colors_insert_party" on public.chat_colors;
drop policy if exists "chat_colors_update_party" on public.chat_colors;
drop policy if exists "chat_colors_delete_party" on public.chat_colors;
-- জোড়ার দুজনই রং দেখে/বদলায়; তৃতীয় কেউ নয়
create policy "chat_colors_select_party" on public.chat_colors for select
  using (auth.uid() = peer_a or auth.uid() = peer_b);
create policy "chat_colors_insert_party" on public.chat_colors for insert
  with check (auth.uid() = peer_a or auth.uid() = peer_b);
create policy "chat_colors_update_party" on public.chat_colors for update
  using (auth.uid() = peer_a or auth.uid() = peer_b)
  with check (auth.uid() = peer_a or auth.uid() = peer_b);
create policy "chat_colors_delete_party" on public.chat_colors for delete
  using (auth.uid() = peer_a or auth.uid() = peer_b);

-- ৪) ডাকনাম দেওয়া/বদলানো/মোছা — একজনই (setter) নিজের ডাকনাম লেখে।
--    p_nickname null বা ফাঁকা হলে সারি মুছে যায় (ডাকনাম তোলা)।
create or replace function public.set_chat_nickname(
  p_target_id uuid, p_conversation_id uuid, p_nickname text)
returns boolean
language plpgsql
security definer
as $$
declare
  v_me uuid := auth.uid();
  v_name text := nullif(btrim(coalesce(p_nickname, '')), '');
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  if p_target_id is null or p_target_id = v_me then
    raise exception 'cannot nickname yourself';
  end if;
  if not exists (select 1 from public.profiles where id = p_target_id) then
    raise exception 'person not found';
  end if;
  if p_conversation_id is not null and not exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id and cm.user_id = v_me
  ) then
    raise exception 'not a member of this group';
  end if;
  if v_name is null then
    -- ডাকনাম তোলা
    delete from public.chat_nicknames
      where setter_id = v_me and target_id = p_target_id
        and conversation_id is not distinct from p_conversation_id;
    return true;
  end if;
  if char_length(v_name) > 30 then
    raise exception 'nickname too long';
  end if;
  if p_conversation_id is null then
    insert into public.chat_nicknames (setter_id, target_id, conversation_id, nickname)
      values (v_me, p_target_id, null, v_name)
    on conflict (setter_id, target_id) where conversation_id is null
      do update set nickname = excluded.nickname, updated_at = now();
  else
    insert into public.chat_nicknames (setter_id, target_id, conversation_id, nickname)
      values (v_me, p_target_id, p_conversation_id, v_name)
    on conflict (conversation_id, setter_id, target_id) where conversation_id is not null
      do update set nickname = excluded.nickname, updated_at = now();
  end if;
  return true;
end;
$$;
grant execute on function public.set_chat_nickname(uuid, uuid, text) to authenticated;

-- ৫) ১-১ চ্যাটের রং দেওয়া/বদলানো/মোছা — জোড়ার দুজনের যে কেউ; দুজনেই
--    একই রং দেখে। p_color null হলে সারি মুছে যায় (ডিফল্ট নীল রং ফেরে)।
create or replace function public.set_chat_color_1to1(p_peer_id uuid, p_color text)
returns boolean
language plpgsql
security definer
as $$
declare
  v_me uuid := auth.uid();
  v_a uuid;
  v_b uuid;
  v_color text := nullif(btrim(coalesce(p_color, '')), '');
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  if p_peer_id is null or p_peer_id = v_me then
    raise exception 'cannot set colour for yourself';
  end if;
  if not exists (select 1 from public.profiles where id = p_peer_id) then
    raise exception 'person not found';
  end if;
  if v_me < p_peer_id then v_a := v_me; v_b := p_peer_id;
  else v_a := p_peer_id; v_b := v_me; end if;
  if v_color is null then
    delete from public.chat_colors where peer_a = v_a and peer_b = v_b;
    return true;
  end if;
  if v_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'invalid colour';
  end if;
  insert into public.chat_colors (peer_a, peer_b, color)
    values (v_a, v_b, v_color)
  on conflict (peer_a, peer_b)
    do update set color = excluded.color, updated_at = now();
  return true;
end;
$$;
grant execute on function public.set_chat_color_1to1(uuid, text) to authenticated;

-- ৬) গ্রুপ চ্যাটের রং দেওয়া/বদলানো/মোছা — গ্রুপের যে কোনো সদস্য (নাম
--    বদলানোর মতো শুধু অ্যাডমিন নয় — মেসেঞ্জারের মতো সবাই থিম বদলাতে
--    পারে)। p_color null হলে রং মোছে (ডিফল্ট নীল ফেরে)।
create or replace function public.set_group_chat_color(p_conversation_id uuid, p_color text)
returns boolean
language plpgsql
security definer
as $$
declare
  v_me uuid := auth.uid();
  v_color text := nullif(btrim(coalesce(p_color, '')), '');
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;
  if p_conversation_id is null then
    raise exception 'no group given';
  end if;
  if not exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id and cm.user_id = v_me
  ) then
    raise exception 'not a member of this group';
  end if;
  if v_color is not null and v_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'invalid colour';
  end if;
  update public.conversations set accent_color = v_color where id = p_conversation_id;
  return true;
end;
$$;
grant execute on function public.set_group_chat_color(uuid, text) to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns where table_name = 'conversations' and column_name = 'accent_color';
-- প্রত্যাশা: accent_color text ১ সারি।
-- select tablename, count(*) from pg_policies where tablename in ('chat_nicknames', 'chat_colors') group by tablename;
-- প্রত্যাশা: chat_nicknames 4 (select/insert/update/delete_own), chat_colors 4 (select/insert/update/delete_party)।
-- select policyname from pg_policies where tablename in ('chat_nicknames', 'chat_colors') order by tablename, policyname;
-- প্রত্যাশা: chat_nicknames_select_own, chat_nicknames_insert_own, chat_nicknames_update_own, chat_nicknames_delete_own, chat_colors_select_party, chat_colors_insert_party, chat_colors_update_party, chat_colors_delete_party।
-- select proname, prosecdef from pg_proc where proname in ('set_chat_nickname', 'set_chat_color_1to1', 'set_group_chat_color');
-- প্রত্যাশা: ৩ সারি, সব prosecdef true।
-- select indexname from pg_indexes where tablename = 'chat_nicknames';
-- প্রত্যাশা: chat_nicknames_1to1_unique, chat_nicknames_group_unique।
-- select conname from pg_constraint where conrelid = 'public.chat_colors'::regclass;
-- প্রত্যাশা: chat_colors_one_pair, chat_colors_ordered, chat_colors_no_self সহ সব কনস্ট্রেইন্ট।
