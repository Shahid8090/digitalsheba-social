-- ============================================================================
-- DigitalSheba Social — migration v17
-- গ্রুপ চ্যাট (batch-2 item 8, v8.0): বন্ধুদের নিয়ে গ্রুপ কথোপকথন।
-- conversations: id, created_by (যে তৈরি করেছে), name, created_at।
-- conversation_members: conversation_id, user_id, role (admin/member),
-- last_read_at (এই সদস্য শেষ কখন পড়েছে — অপঠিত গণনায় ব্যবহৃত হয়),
-- joined_at; unique(conversation_id, user_id) = একজন এক গ্রুপে একবারই।
-- messages.conversation_id: nullable — গ্রুপ মেসেজের ঠিকানা; ১-১ মেসেজ
-- আগের মতোই sender/receiver-এ থাকে, তাতে হাত দেওয়া হয় না।
-- messages.receiver_id nullable হয় (গ্রুপ মেসেজের কোনো একক প্রাপক নেই);
-- messages_no_self চেক এখন receiver null-ও মেনে নেয়; নতুন
-- messages_one_target_check নিশ্চিত করে ঠিক একটাই ঠিকানা আছে —
-- receiver_id অথবা conversation_id, দুটো একসাথে নয়, কোনোটাই খালি নয়।
-- RLS: গ্রুপ মেসেজ পড়তে/পাঠাতে পারে শুধু সদস্যরা; নিজের পাঠানো গ্রুপ
-- মেসেজ মুছতে পারে প্রেরক। কথোপকথন দেখে শুধু সদস্য; তৈরি করে
-- created_by; মোছে নির্মাতা বা অ্যাডমিন (events-এর is_admin প্যাটার্ন)।
-- সদস্য যোগ করতে পারে নির্মাতা বা অ্যাডমিন; নিজের সারি বদলাতে
-- (last_read_at) পারে শুধু নিজে; ছাড়তে পারে নিজে, সরাতে পারে
-- নির্মাতা বা অ্যাডমিন। শুধু যোগ-ধর্মী (additive): পুরনো ১-১ চ্যাট,
-- পলিসি বা ডেটা বদলায় না — শুধু messages-এর দুটো পলিসি প্রতিস্থাপিত
-- হয় (একই নামে, গ্রুপ-সদস্য শর্ত যোগ করে)।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.conversations (
  id         uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  name       text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists conversations_created_by_idx on public.conversations (created_by);

create table if not exists public.conversation_members (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null default 'member'
                  constraint conversation_members_role_check
                  check (role in ('admin', 'member')),
  last_read_at    timestamptz not null default now(),
  joined_at       timestamptz not null default now(),
  constraint conversation_members_unique unique (conversation_id, user_id)
);
create index if not exists conversation_members_conversation_id_idx on public.conversation_members (conversation_id);
create index if not exists conversation_members_user_id_idx on public.conversation_members (user_id);

-- মেসেজে গ্রুপ ঠিকানা: ১-১ মেসেজের receiver_id nullable হয়
alter table public.messages add column if not exists conversation_id uuid references public.conversations (id) on delete cascade;
create index if not exists messages_conversation_id_idx on public.messages (conversation_id);
alter table public.messages alter column receiver_id drop not null;
alter table public.messages drop constraint if exists messages_no_self;
alter table public.messages add constraint messages_no_self
  check (receiver_id is null or sender_id <> receiver_id);
alter table public.messages drop constraint if exists messages_one_target_check;
alter table public.messages add constraint messages_one_target_check
  check ((receiver_id is null) <> (conversation_id is null));

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;

drop policy if exists "conversations_select_member" on public.conversations;
drop policy if exists "conversations_insert_own"   on public.conversations;
drop policy if exists "conversations_update_creator" on public.conversations;
drop policy if exists "conversations_delete_creator" on public.conversations;
drop policy if exists "conversations_delete_admin" on public.conversations;
drop policy if exists "conversation_members_select_member" on public.conversation_members;
drop policy if exists "conversation_members_insert_creator_admin" on public.conversation_members;
drop policy if exists "conversation_members_update_own" on public.conversation_members;
drop policy if exists "conversation_members_delete_self_creator_admin" on public.conversation_members;

create policy "conversations_select_member" on public.conversations for select
  using (exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = conversations.id and cm.user_id = auth.uid()
  ));
create policy "conversations_insert_own" on public.conversations for insert
  with check (auth.uid() = created_by);
create policy "conversations_update_creator" on public.conversations for update
  using (auth.uid() = created_by) with check (auth.uid() = created_by);
create policy "conversations_delete_creator" on public.conversations for delete
  using (auth.uid() = created_by);
create policy "conversations_delete_admin" on public.conversations for delete
  using (public.is_admin(auth.uid()));

create policy "conversation_members_select_member" on public.conversation_members for select
  using (exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = conversation_members.conversation_id
      and cm.user_id = auth.uid()
  ));
create policy "conversation_members_insert_creator_admin" on public.conversation_members for insert
  with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or exists (select 1 from public.conversation_members cm
               where cm.conversation_id = conversation_members.conversation_id
                 and cm.user_id = auth.uid() and cm.role = 'admin')
  );
create policy "conversation_members_update_own" on public.conversation_members for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "conversation_members_delete_self_creator_admin" on public.conversation_members for delete
  using (
    auth.uid() = user_id
    or exists (select 1 from public.conversations c
               where c.id = conversation_id and c.created_by = auth.uid())
    or exists (select 1 from public.conversation_members cm
               where cm.conversation_id = conversation_members.conversation_id
                 and cm.user_id = auth.uid() and cm.role = 'admin')
  );

-- মেসেজ পলিসি প্রতিস্থাপন: ১-১ নিয়ম অপরিবর্তিত, গ্রুপ-সদস্য শর্ত যোগ হয়
drop policy if exists "messages_select_party" on public.messages;
drop policy if exists "messages_insert_own" on public.messages;

create policy "messages_select_party" on public.messages for select
  using (
    auth.uid() = sender_id
    or auth.uid() = receiver_id
    or (conversation_id is not null and exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id
        and cm.user_id = auth.uid()
    ))
  );
create policy "messages_insert_own" on public.messages for insert
  with check (
    auth.uid() = sender_id
    and (
      (receiver_id is not null and receiver_id <> sender_id)
      or (conversation_id is not null and exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = messages.conversation_id
          and cm.user_id = auth.uid()
      ))
    )
  );
-- messages_update_receiver / messages_delete_party অপরিবর্তিত থাকে:
-- গ্রুপ মেসেজের is_read আপডেট হয় না (last_read_at-ই পড়ার হিসাব),
-- নিজের পাঠানো গ্রুপ মেসেজ মুছতে পারে প্রেরক (sender_id শর্তে)।

-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies where tablename in ('conversations', 'conversation_members', 'messages') group by tablename;
-- প্রত্যাশা: conversations 5 (select/insert/update/delete_creator/delete_admin), conversation_members 4 (select/insert/update/delete), messages 4 (select/insert/update_receiver/delete_party)।
-- select conname from pg_constraint where conrelid = 'public.conversation_members'::regclass;
-- প্রত্যাশা: conversation_members_unique, conversation_members_role_check সহ সব কনস্ট্রেইন্ট।
-- select conname from pg_constraint where conrelid = 'public.messages'::regclass and conname in ('messages_no_self', 'messages_one_target_check');
-- প্রত্যাশা: দুটোই আছে।
-- select column_name, is_nullable from information_schema.columns where table_name = 'messages' and column_name in ('receiver_id', 'conversation_id');
-- প্রত্যাশা: দুটোই YES।
