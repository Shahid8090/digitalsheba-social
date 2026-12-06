-- ============================================================================
-- DigitalSheba Social — migration v11
-- সুপার অ্যাডমিন সিস্টেম (v7.0): সাইটের মালিক/অ্যাডমিন যেন পুরো সাইট
-- নিয়ন্ত্রণ করতে পারে — ব্যবহারকারী যাচাই/নিষিদ্ধ/ভূমিকা, রিপোর্ট
-- নিষ্পত্তি, যেকোনো পোস্ট/মন্তব্য/স্টোরি/গ্রুপ মোছা, আর সাইট সেটিংস
-- (নাম, ঘোষণা, রক্ষণাবেক্ষণ মোড, সাইনআপ খোলা/বন্ধ)।
-- শুধু যোগ-ধর্মী (additive): নতুন কলাম, নতুন টেবিল (site_settings),
-- নতুন ফাংশন ও নতুন RLS পলিসি। কোনো পুরনো পলিসি/ডেটা বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) নতুন কলাম: প্রোফাইলে ভূমিকা (user/admin/super_admin) ও নিষিদ্ধ পতাকা;
--    রিপোর্টে অবস্থা (open/resolved/dismissed)
alter table public.profiles add column if not exists role      text    not null default 'user';
alter table public.profiles add column if not exists is_banned boolean not null default false;
alter table public.reports  add column if not exists status    text    not null default 'open';

-- ২) সাইটের মালিককে সুপার অ্যাডমিন করি
update public.profiles set role = 'super_admin' where username = 'shahid_official';

-- ৩) is_admin(): কলকারী অ্যাডমিন কিনা যাচাই।
--    SECURITY DEFINER রাখা জরুরি: profiles টেবিলের পলিসির ভেতর থেকে
--    profiles পড়তে গেলে Postgres "infinite recursion" দেয়, কারণ পলিসি
--    নিজেই আবার profiles-এর RLS চালু করে। এই ফাংশন RLS পাশ কাটিয়ে
--    শুধু ভূমিকাটুকু পড়ে, তাই সব টেবিলের পলিসিতে নিরাপদে ব্যবহার করা যায়।
create or replace function public.is_admin(uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.role in ('admin', 'super_admin')
  );
$$;

-- ৪) অ্যাডমিন মডারেশন পলিসি (পুরনোগুলোর পাশাপাশি অতিরিক্ত অনুমতি)
-- প্রোফাইল: যাচাই/নিষিদ্ধ/ভূমিকা বদলাতে অ্যাডমিন যেকোনো প্রোফাইল আপডেট করতে পারে
create policy "profiles_update_admin" on public.profiles
  for update using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- পোস্ট / মন্তব্য / স্টোরি: অ্যাডমিন যেকোনোটা মুছতে পারে
create policy "posts_delete_admin" on public.posts
  for delete using (public.is_admin(auth.uid()));
create policy "comments_delete_admin" on public.comments
  for delete using (public.is_admin(auth.uid()));
create policy "stories_delete_admin" on public.stories
  for delete using (public.is_admin(auth.uid()));

-- রিপোর্ট: অ্যাডমিন সব রিপোর্ট দেখতে ও অবস্থা বদলাতে পারে
create policy "reports_select_admin" on public.reports
  for select using (public.is_admin(auth.uid()));
create policy "reports_update_admin" on public.reports
  for update using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- গ্রুপ: অ্যাডমিন যেকোনো গ্রুপ বদলাতে/মুছতে পারে; সদস্যপদও মুছতে পারে
create policy "groups_update_admin" on public.groups
  for update using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));
create policy "groups_delete_admin" on public.groups
  for delete using (public.is_admin(auth.uid()));
create policy "group_members_delete_admin" on public.group_members
  for delete using (public.is_admin(auth.uid()));

-- ৫) সাইট সেটিংস: key/value টেবিল — সবাই পড়তে পারে (ব্র্যান্ড নাম,
--    ঘোষণা, রক্ষণাবেক্ষণ ও সাইনআপ অবস্থা ক্লায়েন্টের দরকার), লেখা শুধু অ্যাডমিন
create table if not exists public.site_settings (
  key   text primary key,
  value text
);
alter table public.site_settings enable row level security;

create policy "site_settings_select_all" on public.site_settings
  for select using (true);
create policy "site_settings_insert_admin" on public.site_settings
  for insert with check (public.is_admin(auth.uid()));
create policy "site_settings_update_admin" on public.site_settings
  for update using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

insert into public.site_settings (key, value) values
  ('site_name', 'DigitalSheba'),
  ('announcement', ''),
  ('maintenance', 'off'),
  ('signups', 'open')
on conflict (key) do nothing;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select username, role, is_banned from public.profiles where role <> 'user';
-- select * from public.site_settings order by key;
-- select policyname, cmd from pg_policies
--   where policyname like '%_admin' or tablename = 'site_settings' order by tablename;
