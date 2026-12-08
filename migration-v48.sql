-- DigitalSheba migration v48 — Chat stickers (batch-3 item 26, v8.33).
-- messages.sticker_id: "<pack>:<id>" (যেমন "faces:laugh") — স্টিকার
-- চ্যাটে বড় গ্লিফ হিসেবে রেন্ডার হয়, বাবল ছাড়া। গ্লিফগুলো অ্যাপের
-- ভেতরেই ডেটা হিসেবে থাকে (app.js STICKER_PACKS) — কোনো বাইরের স্টিকার
-- API বা স্টোরেজ ফাইল লাগে না; sticker_id শুধু কোন স্টিকার তা চেনায়।
-- RLS বদলায় না (messages-এর পলিসিগুলো নতুন কলামটাও কভার করে);
-- কোনো নতুন নোটিফিকেশন ধরন নেই — মেসেজে নোটিফিকেশন হয় না, তাই
-- send-push Edge Function-এও কোনো বদল লাগে না।
alter table public.messages
  add column if not exists sticker_id text;

-- sticker_id হয় null, নয়তো "<pack>:<id>" আকারের হতে হবে — ছোট হাতের
-- অক্ষর, সংখ্যা ও আন্ডারস্কোর ছাড়া আর কিছু ঢুকতে পারবে না।
alter table public.messages
  drop constraint if exists messages_sticker_id_check;
alter table public.messages
  add constraint messages_sticker_id_check
  check (sticker_id is null or sticker_id ~ '^[a-z]+:[a-z0-9_]+$');

-- যাচাই (Supabase SQL editor-এ চালানোর পর):
-- select column_name, data_type from information_schema.columns
--   where table_name = 'messages' and column_name = 'sticker_id';
-- প্রত্যাশা: sticker_id | text (১ সারি)।
-- select conname from pg_constraint where conrelid = 'public.messages'::regclass
--   and conname = 'messages_sticker_id_check';
-- প্রত্যাশা: messages_sticker_id_check (১ সারি)।
-- select policyname from pg_policies where tablename = 'messages' order by policyname;
-- প্রত্যাশা (v37-এর সংশোধনী অনুযায়ী মোট ৬টি — v48 নতুন কিছু যোগ করে না):
-- messages_delete_admin, messages_delete_party, messages_insert_own,
-- messages_select_admin, messages_select_party, messages_update_receiver।
-- select column_name from information_schema.columns
--   where table_name = 'messages' and column_name in ('location_lat', 'location_lng');
-- প্রত্যাশা: location_lat, location_lng (v37-এর কলাম দুটি অপরিবর্তিত)।
