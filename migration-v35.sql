-- DigitalSheba migration v35 — batch-3 item 11: voice posts (v8.18)
-- A post can carry a recorded voice note (posts.audio_url + audio_duration
-- in seconds). The composer records with MediaRecorder and uploads the file
-- through uploadMediaFile() into the media bucket (folder "voice-posts",
-- 25 MB cap — same cap as chat voice messages). Drafts/scheduled posts keep
-- the voice too (post_drafts.audio_url + audio_duration), so saving a draft
-- never silently drops a recorded voice post.
-- No RLS change needed: posts_insert_own / posts_update_own are owner-only
-- and posts_select_all is the existing read policy, so the new columns are
-- covered by the existing policies; post_drafts policies are owner-only.
-- audio_duration is nullable (unknown for very old rows / failed timing);
-- the player renders fine without it. Duration is informational only —
-- nothing enforces it server-side; the composer caps recording at 5 min.
--
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- Verify with:
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'posts'
--      and column_name in ('audio_url', 'audio_duration');
--   -- expected: audio_url | text | YES
--   --           audio_duration | integer | YES
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'post_drafts'
--      and column_name in ('audio_url', 'audio_duration');
--   -- expected: audio_url | text | YES
--   --           audio_duration | integer | YES
--   select policyname, cmd from pg_policies
--    where schemaname = 'public' and tablename = 'posts';
--   -- expected (unchanged): posts_delete_admin / posts_delete_own /
--   -- posts_insert_own / posts_select_all / posts_update_admin /
--   -- posts_update_own (6 policies — v30 rewrote posts_select_all)
alter table public.posts
  add column if not exists audio_url text,
  add column if not exists audio_duration integer;

alter table public.post_drafts
  add column if not exists audio_url text,
  add column if not exists audio_duration integer;
