-- ============================================================================
-- DigitalSheba Social — migration v47
-- গোপনীয়তা টগল (batch-3 item 25, v8.32): রিড রিসিট বন্ধ করার সুইচ।
-- profiles.hide_read_receipts boolean (default false): চালু থাকলে ক্লায়েন্ট
-- নিজের পড়া সার্ভারে লেখে না — ১-১ চ্যাটে messages.is_read আপডেট করে না,
-- গ্রুপে conversation_members.last_read_at এগিয়ে দেয় না। ফলে প্রেরক
-- "Seen" দেখতে পায় না। নিজের ব্যাজ যাতে আটকে না থাকে, পড়ার অবস্থা শুধু
-- এই ডিভাইসের localStorage-এ থাকে (ds_local_reads_<uid>) — সার্ভারে নয়।
-- "অনলাইন অবস্থা লুকানো" অংশটি নতুন নয়: show_active টগল (migration-v2)
-- আগেই সেটা করে — বন্ধ করলে touchPresence চলে না, last_seen মুছে যায়,
-- isOnline/presenceText/অনলাইন-বন্ধুর সংখ্যা সবাই সেটা মানে। তাই এই
-- মাইগ্রেশনে শুধু hide_read_receipts কলামটিই যোগ হচ্ছে; কোনো RLS বদল
-- লাগে না (profiles_update_own পলিসি নিজের সারি আপডেট করতে দেয়)।
-- শুধু যোগ-ধর্মী (additive): পুরনো কিছু বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

alter table public.profiles
  add column if not exists hide_read_receipts boolean not null default false;

-- ----------------------------------------------------------------------------
-- যাচাই (SQL editor-এ একে একে চালান — সবগুলো সফল হতে হবে):
--   1) select column_name, data_type, column_default
--        from information_schema.columns
--       where table_schema = 'public' and table_name = 'profiles'
--         and column_name = 'hide_read_receipts';
--      → 1 row: hide_read_receipts | boolean | false
--   2) select count(*) from public.profiles
--       where hide_read_receipts is null;
--      → 0 (NOT NULL + default — পুরনো সারিতেও false বসেছে)
--   3) select policyname from pg_policies
--       where schemaname = 'public' and tablename = 'profiles'
--         and policyname = 'profiles_update_own';
--      → 1 row (নিজের সারি আপডেটের পলিসি আগেই আছে — নতুন পলিসি লাগে না)
--   4) select column_name from information_schema.columns
--       where table_schema = 'public' and table_name = 'profiles'
--         and column_name = 'show_active';
--      → 1 row (অনলাইন-লুকানো টগলের কলাম আগেই আছে — v2 থেকে)
-- ============================================================================
