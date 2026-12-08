-- DigitalSheba migration v44 — Photo albums (batch-3 item 21, v8.28).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- (1) albums — a named photo collection on a profile's Photos tab.
--     Title 1-60 chars, optional description (<=200 chars), privacy
--     public|friends|only_me, cover_url (first item's image by default).
-- (2) album_items — one row per photo in an album. image_url is the
--     source of truth; post_id links back to the source post when the
--     photo came from one of the owner's posts (NULL for a directly
--     uploaded photo — ON DELETE SET NULL so deleting the post keeps
--     the photo in the album). Unique (album_id, image_url): the same
--     photo can't sit twice in one album.
-- (3) RLS mirrors the highlights pattern (v34) with the album's own
--     privacy added: anyone may read a public album of a public owner
--     (or a follower of a private owner); a friends album only friends
--     (accepted friend_requests either way, or mutual follows — the same
--     definition the client uses for state.friends); an only_me album
--     only the owner/admin. Blocks and private-profile gating are also
--     enforced client-side by canViewAlbum, same as canViewHighlight.
--     Writes are owner-only (delete: owner or admin). No storage or
--     cron change: album photos live in the public media bucket like
--     post photos (direct media URLs are public by design); deleting
--     an album never deletes the source post.
-- (4) delete_my_account() (v38) needs no change: albums.user_id
--     references profiles ON DELETE CASCADE, album_items cascade from
--     albums. The app's deleteMyStorageFiles folder list gains
--     "albums" so directly-uploaded album photos are removed too.
-- ============================================================================

create table if not exists public.albums (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 60),
  description text check (description is null or char_length(description) <= 200),
  privacy     text not null default 'public'
              check (privacy in ('public', 'friends', 'only_me')),
  cover_url   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists albums_user_idx
  on public.albums (user_id, created_at);

create table if not exists public.album_items (
  id         uuid primary key default gen_random_uuid(),
  album_id   uuid not null references public.albums (id) on delete cascade,
  post_id    uuid references public.posts (id) on delete set null,
  image_url  text not null,
  position   int not null default 0,
  created_at timestamptz not null default now(),
  constraint album_items_one_photo unique (album_id, image_url)
);

create index if not exists album_items_album_idx
  on public.album_items (album_id, created_at);

alter table public.albums enable row level security;
alter table public.album_items enable row level security;

-- অ্যালবাম পড়া: নিজের, অ্যাডমিনের, অথবা privacy অনুযায়ী —
-- public: মালিক পাবলিক / আমি ফলোয়ার; friends: বন্ধু (accepted
-- friend_request দুদিকের যেকোনো একটা, অথবা পারস্পরিক ফলো);
-- only_me: শুধু মালিক/অ্যাডমিন (নিচের শাখাগুলোতে পড়ে না)
drop policy if exists "albums_select_visible" on public.albums;
create policy "albums_select_visible" on public.albums for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or (
    privacy = 'public'
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = albums.user_id and coalesce(p.is_private, false)
      )
      or exists (
        select 1 from public.follows f
        where f.follower_id = auth.uid() and f.following_id = albums.user_id
      )
    )
  )
  or (
    privacy = 'friends'
    and (
      exists (
        select 1 from public.friend_requests fr
        where fr.status = 'accepted'
          and ((fr.sender_id = auth.uid() and fr.receiver_id = albums.user_id)
            or (fr.sender_id = albums.user_id and fr.receiver_id = auth.uid()))
      )
      or (
        exists (
          select 1 from public.follows f1
          where f1.follower_id = auth.uid() and f1.following_id = albums.user_id
        )
        and exists (
          select 1 from public.follows f2
          where f2.follower_id = albums.user_id and f2.following_id = auth.uid()
        )
      )
    )
  )
);

drop policy if exists "albums_insert_own" on public.albums;
create policy "albums_insert_own" on public.albums
  for insert with check (auth.uid() = user_id);

drop policy if exists "albums_update_own" on public.albums;
create policy "albums_update_own" on public.albums
  for update using (auth.uid() = user_id);

drop policy if exists "albums_delete_own_or_admin" on public.albums;
create policy "albums_delete_own_or_admin" on public.albums
  for delete using (auth.uid() = user_id or public.is_admin(auth.uid()));

-- আইটেম পড়া: মা অ্যালবামটি দেখা যায় এমন হলেই (উপরের শর্তই পুনরাবৃত্ত)
drop policy if exists "album_items_select_visible" on public.album_items;
create policy "album_items_select_visible" on public.album_items for select using (
  exists (
    select 1 from public.albums a
    where a.id = album_items.album_id
      and (
        auth.uid() = a.user_id
        or public.is_admin(auth.uid())
        or (
          a.privacy = 'public'
          and (
            not exists (
              select 1 from public.profiles p
              where p.id = a.user_id and coalesce(p.is_private, false)
            )
            or exists (
              select 1 from public.follows f
              where f.follower_id = auth.uid() and f.following_id = a.user_id
            )
          )
        )
        or (
          a.privacy = 'friends'
          and (
            exists (
              select 1 from public.friend_requests fr
              where fr.status = 'accepted'
                and ((fr.sender_id = auth.uid() and fr.receiver_id = a.user_id)
                  or (fr.sender_id = a.user_id and fr.receiver_id = auth.uid()))
            )
            or (
              exists (
                select 1 from public.follows f1
                where f1.follower_id = auth.uid() and f1.following_id = a.user_id
              )
              and exists (
                select 1 from public.follows f2
                where f2.follower_id = a.user_id and f2.following_id = auth.uid()
              )
            )
          )
        )
      )
  )
);

drop policy if exists "album_items_insert_own" on public.album_items;
create policy "album_items_insert_own" on public.album_items for insert with check (
  exists (
    select 1 from public.albums a
    where a.id = album_items.album_id and a.user_id = auth.uid()
  )
);

drop policy if exists "album_items_delete_own" on public.album_items;
create policy "album_items_delete_own" on public.album_items for delete using (
  exists (
    select 1 from public.albums a
    where a.id = album_items.album_id and a.user_id = auth.uid()
  )
);

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'albums'
--   order by ordinal_position;
--   -- আশা: id, user_id, title, description, privacy, cover_url,
--   --       created_at, updated_at (8 সারি)
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'album_items'
--   order by ordinal_position;
--   -- আশা: id, album_id, post_id, image_url, position, created_at (6 সারি)
-- select tablename, count(*) from pg_policies
--   where tablename in ('albums', 'album_items') group by tablename;
--   -- আশা: albums 4, album_items 3
-- select policyname from pg_policies
--   where tablename in ('albums', 'album_items') order by tablename, policyname;
--   -- আশা: album_items_delete_own, album_items_insert_own,
--   --       album_items_select_visible, albums_delete_own_or_admin,
--   --       albums_insert_own, albums_select_visible, albums_update_own
--   --       (7 সারি; pg_policies-এ কলামটির নাম policyname, polname নয়)
-- select conname from pg_constraint
--   where conrelid = 'public.album_items'::regclass and contype = 'u';
--   -- আশা: album_items_one_photo
-- ============================================================================
