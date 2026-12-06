-- DigitalSheba migration v22 — Stories completion (batch-2 item 13, v8.4).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- (1) stories.audience — privacy per story: public / friends / only_me.
--     Default 'friends' (Facebook default). NOTE: pre-existing stories become
--     friends-only when this runs — that is the intended privacy tightening.
-- (2) story_reactions — one reaction per viewer per story (same 6 types as
--     message_reactions, v15).
-- (3) notifications gain the 'story_reaction' type (same drop/recreate
--     pattern as migration-v13 for 'mention').
-- (4) cleanup_expired_stories() — deletes stories older than 24h (story_views
--     + story_reactions cascade) AND their files from storage.objects
--     (bucket 'media'; story image paths are <uid>/stories/<file>).
--     Expired rows were previously only HIDDEN by the 24h RLS filter — the
--     rows and files stayed in Supabase forever.
-- (5) pg_cron daily schedule for the cleanup (guarded: if pg_cron is not
--     available on this plan the block only raises a NOTICE and the migration
--     still succeeds — then run the function manually from the SQL editor).
-- ============================================================================

-- (1) story audience
alter table public.stories
  add column if not exists audience text not null default 'friends'
  check (audience in ('public', 'friends', 'only_me'));

-- (2) story reactions
create table if not exists public.story_reactions (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references public.stories (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null check (type in ('like', 'love', 'haha', 'wow', 'sad', 'angry')),
  created_at timestamptz not null default now(),
  constraint story_reactions_unique unique (story_id, user_id)
);

alter table public.story_reactions enable row level security;

-- পড়া: নিজের রিঅ্যাকশন, অথবা নিজের স্টোরির রিঅ্যাকশন
drop policy if exists "story_reactions_select_own_or_owner" on public.story_reactions;
create policy "story_reactions_select_own_or_owner" on public.story_reactions
  for select using (
    auth.uid() = user_id
    or exists (
      select 1 from public.stories s
      where s.id = public.story_reactions.story_id and s.user_id = auth.uid()
    )
  );

-- দেওয়া/বদলানো/তোলা: শুধু নিজের নামে
drop policy if exists "story_reactions_insert_own" on public.story_reactions;
create policy "story_reactions_insert_own" on public.story_reactions
  for insert with check (auth.uid() = user_id);
drop policy if exists "story_reactions_update_own" on public.story_reactions;
create policy "story_reactions_update_own" on public.story_reactions
  for update using (auth.uid() = user_id);
drop policy if exists "story_reactions_delete_own" on public.story_reactions;
create policy "story_reactions_delete_own" on public.story_reactions
  for delete using (auth.uid() = user_id);

create index if not exists story_reactions_story_idx
  on public.story_reactions (story_id);

-- (3) 'story_reaction' notification type
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.notifications'::regclass
             and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%type%' loop
    execute format('alter table public.notifications drop constraint %I', c.conname);
  end loop;
  alter table public.notifications
    add constraint notifications_type_check
    check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept',
                    'share', 'call', 'tag', 'mention', 'story_reaction'));
end $$;

-- (4) expired-story cleanup — rows + storage files
create or replace function public.cleanup_expired_stories()
returns integer
language plpgsql
security definer
as $$
declare
  n int := 0;
  media_path text;
begin
  -- পুরনো স্টোরিগুলোর storage পাথ আগে সংগ্রহ করি (ডিলিটের পর আর পাওয়া যাবে না)
  for media_path in
    select regexp_replace(image_url, '^.*/storage/v1/object/public/media/', '')
    from public.stories
    where created_at <= now() - interval '24 hours'
      and image_url like '%/storage/v1/object/public/media/%'
  loop
    delete from storage.objects
    where bucket_id = 'media' and name = media_path;
  end loop;
  -- স্টোরি ডিলিট করলে story_views + story_reactions cascade-এ মুছে যায়
  delete from public.stories
  where created_at <= now() - interval '24 hours';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- (5) daily schedule — best effort; pg_cron না থাকলে শুধু NOTICE
do $$
begin
  begin
    create extension if not exists pg_cron;
    perform cron.unschedule('cleanup-expired-stories');
  exception when others then
    raise notice 'cleanup-expired-stories: unschedule skipped (%)', sqlerrm;
  end;
  begin
    perform cron.schedule(
      'cleanup-expired-stories',
      '0 3 * * *',
      'select public.cleanup_expired_stories()'
    );
  exception when others then
    raise notice 'cleanup-expired-stories: pg_cron schedule failed (%) — run cleanup_expired_stories() manually', sqlerrm;
  end;
end $$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'stories' and column_name = 'audience';
--   -- আশা: audience, 'friends'::text
-- select tablename, count(*) from pg_policies
--   where tablename = 'story_reactions' group by tablename;
--   -- আশা: story_reactions 4
-- select conname, contype from pg_constraint
--   where conrelid = 'public.story_reactions'::regclass;
--   -- আশা: story_reactions_pkey + story_reactions_story_id_fkey +
--   --       story_reactions_user_id_fkey + story_reactions_type_check +
--   --       story_reactions_unique
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass
--     and conname = 'notifications_type_check';
--   -- আশা: CHECK (type = ANY (ARRAY['like', 'comment', 'follow',
--   --   'friend_request', 'friend_accept', 'share', 'call', 'tag',
--   --   'mention', 'story_reaction']))
-- select proname from pg_proc where proname = 'cleanup_expired_stories';
--   -- আশা: cleanup_expired_stories (1 row)
-- select public.cleanup_expired_stories();
--   -- আশা: 0 (কোনো মেয়াদোত্তীর্ণ স্টোরি না থাকলে)
-- select jobname, schedule, active from cron.job
--   where jobname = 'cleanup-expired-stories';
--   -- আশা: 1 row, '0 3 * * *', active — না থাকলে pg_cron অনুপলব্ধ,
--   --   তখন cleanup_expired_stories() হাতে চালাতে হবে (লগে লিখুন)
-- ============================================================================
