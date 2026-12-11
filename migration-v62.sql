-- ============================================================================
-- DigitalSheba Social — migration v62 (batch-4 Phase 3 P4)
-- Saved collections: সংরক্ষিত পোস্ট নাম-দেওয়া কালেকশনে সাজানো।
-- ১) saved_collections (নিজের, নাম ১–৬০ অক্ষর, একই নাম দুইবার নয় —
--    ছোট-বড় হরফ উপেক্ষা করে, সর্বোচ্চ ৫০টি/ব্যবহারকারী)।
-- ২) saved_collection_items (কালেকশন+পোস্ট; পোস্টটি আগে saves-এ থাকতেই
--    হবে — কালেকশনে যোগ করা মানেই সংরক্ষিতও বটে)।
-- ৩) দুটো টেবিলই সম্পূর্ণ ব্যক্তিগত: শুধু মালিক পড়তে/লিখতে/মুছতে পারে,
--    অ্যাডমিনও নয় (saves-এর মতোই ব্যক্তিগত তথ্য)।
-- ৪) পোস্ট unsave করলে সব কালেকশন থেকেও সরে যাবে (trigger)।
--    অ্যাকাউন্ট/পোস্ট মুছলে cascade-এ সব পরিষ্কার হবে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) টেবিল -------------------------------------------------------------------
create table if not exists public.saved_collections (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now()
);
create unique index if not exists idx_saved_collections_user_name
  on public.saved_collections (user_id, lower(btrim(name)));
create index if not exists idx_saved_collections_user
  on public.saved_collections (user_id, created_at);

create table if not exists public.saved_collection_items (
  collection_id uuid not null references public.saved_collections (id) on delete cascade,
  post_id       uuid not null references public.posts (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (collection_id, post_id)
);
create index if not exists idx_saved_collection_items_user_post
  on public.saved_collection_items (user_id, post_id);

alter table public.saved_collections enable row level security;
alter table public.saved_collection_items enable row level security;

grant select, insert, update, delete on public.saved_collections to authenticated;
grant select, insert, delete on public.saved_collection_items to authenticated;

-- ২) RLS — শুধু মালিক ---------------------------------------------------------
drop policy if exists "saved_collections_select_own" on public.saved_collections;
drop policy if exists "saved_collections_insert_own" on public.saved_collections;
drop policy if exists "saved_collections_update_own" on public.saved_collections;
drop policy if exists "saved_collections_delete_own" on public.saved_collections;
create policy "saved_collections_select_own" on public.saved_collections
  for select using (auth.uid() = user_id);
create policy "saved_collections_insert_own" on public.saved_collections
  for insert with check (auth.uid() = user_id);
create policy "saved_collections_update_own" on public.saved_collections
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "saved_collections_delete_own" on public.saved_collections
  for delete using (auth.uid() = user_id);

drop policy if exists "saved_collection_items_select_own" on public.saved_collection_items;
drop policy if exists "saved_collection_items_insert_own" on public.saved_collection_items;
drop policy if exists "saved_collection_items_delete_own" on public.saved_collection_items;
create policy "saved_collection_items_select_own" on public.saved_collection_items
  for select using (auth.uid() = user_id);
create policy "saved_collection_items_insert_own" on public.saved_collection_items
  for insert with check (auth.uid() = user_id);
create policy "saved_collection_items_delete_own" on public.saved_collection_items
  for delete using (auth.uid() = user_id);
-- update policy নেই ইচ্ছে করেই: আইটেম বদলানো যায় না, শুধু যোগ/তোলা।

-- ৩) guard: কালেকশন ----------------------------------------------------------
create or replace function public.saved_collections_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 60 then
    raise exception 'collection name must be 1-60 characters';
  end if;
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();      -- id সার্ভারের
    new.created_at := now();          -- সময় সার্ভারের
    if (select count(*) from public.saved_collections c where c.user_id = new.user_id) >= 50 then
      raise exception 'too many collections (max 50)';
    end if;
  else
    -- মালিক/id/তৈরির সময় বদলানো যাবে না, শুধু নাম
    new.id := old.id;
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_saved_collections_guard on public.saved_collections;
create trigger trg_saved_collections_guard
  before insert or update on public.saved_collections
  for each row execute function public.saved_collections_guard();

-- ৪) guard: আইটেম ------------------------------------------------------------
create or replace function public.saved_collection_items_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select c.user_id into v_owner
    from public.saved_collections c where c.id = new.collection_id;
  if v_owner is null then
    raise exception 'collection not found';
  end if;
  -- user_id ক্লায়েন্টের কথায় নয়, কালেকশনের মালিকই
  new.user_id := v_owner;
  if auth.uid() is not null and auth.uid() <> v_owner then
    raise exception 'not your collection';
  end if;
  -- কালেকশনে থাকা পোস্ট সংরক্ষিতও থাকতে হবে
  if not exists (select 1 from public.saves s
                 where s.user_id = v_owner and s.post_id = new.post_id) then
    raise exception 'post must be saved before adding to a collection';
  end if;
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists trg_saved_collection_items_guard on public.saved_collection_items;
create trigger trg_saved_collection_items_guard
  before insert on public.saved_collection_items
  for each row execute function public.saved_collection_items_guard();

-- ৫) unsave করলে কালেকশন থেকেও সরবে ------------------------------------------
create or replace function public.saves_cleanup_collections()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.saved_collection_items
   where user_id = old.user_id and post_id = old.post_id;
  return old;
end;
$$;
drop trigger if exists trg_saves_cleanup_collections on public.saves;
create trigger trg_saves_cleanup_collections
  after delete on public.saves
  for each row execute function public.saves_cleanup_collections();

-- ============================================================================
-- শেষ।
