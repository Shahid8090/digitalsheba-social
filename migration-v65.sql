-- ============================================================================
-- DigitalSheba Social — migration v65 (batch-4 P8: video upgrades)
-- 1) posts.video_thumbnail_url + post_drafts.video_thumbnail_url:
--    client-side captured video thumbnail (poster). Guard trigger: the
--    thumbnail must be the author's own media-bucket upload and only on a
--    video post; anything else is rejected.
-- 2) post_view_counts: video/reel view counts are now public to anyone who
--    can view the post (can_view_post); non-video posts stay author/admin
--    only, exactly as v46.
-- ============================================================================

alter table public.posts add column if not exists video_thumbnail_url text;
alter table public.post_drafts add column if not exists video_thumbnail_url text;

create or replace function public.posts_video_thumb_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.video_thumbnail_url is not null then
    if new.video_url is null then
      raise exception 'thumbnail without video';
    end if;
    if new.video_thumbnail_url !~ ('^https://zpgpcyksjqkrgfxhotpw[.]supabase[.]co/storage/v1/object/public/media/' || new.user_id::text || '/') then
      raise exception 'thumbnail must be own upload';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists posts_video_thumb_guard_trg on public.posts;
create trigger posts_video_thumb_guard_trg
  before insert or update of video_url, video_thumbnail_url on public.posts
  for each row execute function public.posts_video_thumb_guard();

create or replace function public.post_view_counts(p_post_ids uuid[])
returns table (post_id uuid, view_count bigint)
language sql
security definer
set search_path = public
as $$
  select pv.post_id, count(*)::bigint
  from public.post_views pv
  join public.posts p on p.id = pv.post_id
  where pv.post_id = any (p_post_ids)
    and (p.user_id = auth.uid()
      or public.is_admin(auth.uid())
      or (p.video_url is not null and public.can_view_post(p.id, auth.uid())))
  group by pv.post_id;
$$;

revoke all on function public.post_view_counts(uuid[]) from public;
grant execute on function public.post_view_counts(uuid[]) to authenticated;

-- Verify:
--   select column_name from information_schema.columns
--     where table_name in ('posts','post_drafts')
--       and column_name = 'video_thumbnail_url';  -- 2 rows
--   select tgname from pg_trigger where tgname = 'posts_video_thumb_guard_trg';
--   select prosecdef from pg_proc where proname = 'post_view_counts';  -- true
