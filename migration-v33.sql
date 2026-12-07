-- DigitalSheba migration v33 — batch-3 item 8: photo comments (v8.15)
-- A comment can include one photo (comments.image_url).
-- No RLS change needed: comments_select_all is already open (select using true)
-- and comments_insert_own / comments_update_own are owner-only, so the new
-- column is covered by the existing policies. Uploads go through the
-- compressed uploadImageTo() path (batch-3 item 1) into the media bucket.
--
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- Verify with:
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'comments'
--      and column_name = 'image_url';
--   -- expected: image_url | text | YES
--   select policyname, cmd from pg_policies
--    where schemaname = 'public' and tablename = 'comments';
--   -- expected (unchanged): comments_select_all / comments_insert_own /
--   -- comments_update_own / comments_delete_own_or_post_author
alter table public.comments
  add column if not exists image_url text;
