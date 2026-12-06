-- DigitalSheba migration v23 — fix cleanup_expired_stories() (batch-2 item 13, v8.4).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- v22's version deleted from storage.objects directly — Supabase blocks that
-- with 42501 (storage.protect_delete(): "Direct deletion from storage tables
-- is not allowed. Use the Storage API instead."). The direct delete made the
-- whole function fail and roll back, so NO expired story was ever deleted
-- (verified 2026-12-07 ~04:48: 1 expired story still present).
-- This version deletes only the expired story ROWS (story_views +
-- story_reactions cascade). The image files stay in the 'media' bucket as
-- orphans — deleting them needs the Storage API with a service-role key,
-- which must never live in SQL. Orphan cost is tiny (a story photo is a few
-- hundred KB against the 1 GB free quota) and the rows — the part users and
-- the app can see — are cleaned. Run manually or on a pg_cron schedule.
-- NOTE: pg_cron was NOT installed on this project when v22 ran (pg_extension
-- lists only pg_net; cron.job does not exist) — the v22 schedule failed
-- silently inside its guarded block. Enable pg_cron (Dashboard > Database >
-- Extensions, or `create extension if not exists pg_cron;`) and then schedule:
--   select cron.schedule('cleanup-expired-stories', '0 3 * * *',
--                        'select public.cleanup_expired_stories()');
-- ============================================================================

create or replace function public.cleanup_expired_stories()
returns integer
language plpgsql
security definer
as $$
declare
  n int := 0;
begin
  -- স্টোরি ডিলিট করলে story_views + story_reactions cascade-এ মুছে যায়
  delete from public.stories
  where created_at <= now() - interval '24 hours';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select pg_get_functiondef('public.cleanup_expired_stories()'::regprocedure);
--   -- আশা: ফাংশনে storage.objects-এর কোনো উল্লেখ নেই, শুধু stories ডিলিট
-- select public.cleanup_expired_stories();
--   -- আশা: 1 (2026-12-07 ~04:48-এ 1টি মেয়াদোত্তীর্ণ স্টোরি ছিল)
-- select count(*) from public.stories
--   where created_at <= now() - interval '24 hours';
--   -- আশা: 0
-- select * from pg_extension where extname = 'pg_cron';
--   -- আশা: 1 row — না থাকলে Dashboard > Database > Extensions থেকে
--   --   pg_cron চালু করতে হবে; ততক্ষণ স্বয়ংক্রিয় ক্লিনআপ বন্ধ আছে
--   --   (ফাংশনটি SQL editor থেকে হাতে চালানো যায়)
-- select jobname, schedule, active from cron.job
--   where jobname = 'cleanup-expired-stories';
--   -- আশা: 1 row, '0 3 * * *', active — শুধু pg_cron চালু থাকলে
-- ============================================================================
