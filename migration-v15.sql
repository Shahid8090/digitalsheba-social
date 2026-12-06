-- ============================================================================
-- DigitalSheba Social — migration v15
-- মেসেজ রিঅ্যাকশন (batch-2 item 5, v7.7): চ্যাটের প্রতিটি মেসেজে একটাই
-- রিঅ্যাকশন — ❤️😆😮😢😡👍 (likes টেবিলের ছয় ধরনই)।
-- message_reactions: message_id (যে মেসেজ), user_id (যে রিঅ্যাক্ট করল),
-- type (like/love/haha/wow/sad/angry), created_at।
-- unique(message_id, user_id) = একজন এক মেসেজে একটাই রিঅ্যাকশন; বদলাতে
-- চাইলে একই সারি upsert হয়, মুছতে চাইলে delete।
-- RLS: সারি দেখতে পারে শুধু ওই মেসেজের প্রেরক বা প্রাপক; লেখা/বদল/মোছা
-- শুধু নিজের নামে এবং শুধু নিজে জড়িত মেসেজে (অন্যের চ্যাটে নয়)।
-- শুধু যোগ-ধর্মী (additive): পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create table if not exists public.message_reactions (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.messages (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  type        text not null
              constraint message_reactions_type_check
              check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at  timestamptz not null default now(),
  constraint message_reactions_unique unique (message_id, user_id)
);

create index if not exists idx_message_reactions_message
  on public.message_reactions (message_id);

alter table public.message_reactions enable row level security;

-- দেখা: শুধু মেসেজের প্রেরক বা প্রাপক
create policy "message_reactions_select_party" on public.message_reactions for select
  using (exists (
    select 1 from public.messages m
    where m.id = message_reactions.message_id
      and (auth.uid() = m.sender_id or auth.uid() = m.receiver_id)
  ));

-- লেখা: শুধু নিজের নামে, নিজে জড়িত মেসেজে
create policy "message_reactions_insert_party" on public.message_reactions for insert
  with check (auth.uid() = user_id and exists (
    select 1 from public.messages m
    where m.id = message_reactions.message_id
      and (auth.uid() = m.sender_id or auth.uid() = m.receiver_id)
  ));

-- বদল: শুধু নিজের সারি
create policy "message_reactions_update_own" on public.message_reactions for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- মোছা: শুধু নিজের সারি
create policy "message_reactions_delete_own" on public.message_reactions for delete
  using (auth.uid() = user_id);

-- যাচাই (আলাদা query হিসেবে চালান):
-- select count(*) from pg_policies where tablename = 'message_reactions';
-- প্রত্যাশা: 4 (select/insert/update/delete)।
-- select conname from pg_constraint where conrelid = 'public.message_reactions'::regclass;
-- প্রত্যাশা: message_reactions_unique, message_reactions_type_check সহ সব কনস্ট্রেইন্ট।
