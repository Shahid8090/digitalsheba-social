-- ============================================================================
-- DigitalSheba Social — migration v37
-- চ্যাটে লোকেশন শেয়ার (batch-3 item 13, v8.20): অ্যাটাচ মেনুর "Location"
-- দিয়ে একবারের ভূ-অবস্থান (one-time geolocation) পাঠানো যায় — কোনো লাইভ/
-- ধারাবাহিক ট্র্যাকিং নয়। মেসেজে location_lat/location_lng থাকে; অ্যাপ
-- কার্ড আকারে স্থানাঙ্ক + "Open in Maps" লিংক দেখায় (Google Maps q=lat,lng)।
-- শুধু যোগ-ধর্মী; পুরনো ডেটা বদলায় না। messages-এর RLS বদলায় না —
-- messages_select_party / insert_own / update_receiver / delete_party
-- নতুন কলাম দুটোকেও ঢেকে রাখে (একই সারির অংশ)।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) লোকেশনের স্থানাঙ্ক — messages-এ নতুন কলাম
alter table public.messages
  add column if not exists location_lat double precision,
  add column if not exists location_lng double precision;

-- ২) জোড়া + সীমা যাচাই: দুটোই null (সাধারণ মেসেজ) অথবা দুটোই বৈধ সীমায়
alter table public.messages drop constraint if exists messages_location_check;
alter table public.messages add constraint messages_location_check
  check (
    (location_lat is null and location_lng is null) or
    (location_lat between -90 and 90 and location_lng between -180 and 180)
  );

-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns where table_name = 'messages' and column_name in ('location_lat', 'location_lng') order by column_name;
-- প্রত্যাশা: location_lat double precision, location_lng double precision — ২ সারি।
-- select conname from pg_constraint where conrelid = 'public.messages'::regclass and conname = 'messages_location_check';
-- প্রত্যাশা: messages_location_check ১ সারি।
-- select tablename, count(*) from pg_policies where tablename = 'messages' group by tablename;
-- প্রত্যাশা: messages 4 (messages_select_party, messages_insert_own, messages_update_receiver, messages_delete_party) — v37-এর আগেও ৪টিই ছিল, বদলায়নি।
