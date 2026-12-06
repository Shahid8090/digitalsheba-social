-- ============================================================================
-- DigitalSheba Social — migration v12
-- সুপার অ্যাডমিন সম্প্রসারণ (v7.1): মালিকের অভিযোগ — অ্যাডমিনের হাতে এখনো
-- সব ক্ষমতা নেই। এই মাইগ্রেশনে যোগ হলো:
--   (১) মেসেজ তদারকি: অ্যাডমিন সব মেসেজ পড়তে পারে (শুধু সুপার অ্যাডমিনের
--       প্যানেলের "Messages" ট্যাবে read-only ভিউয়ারে ব্যবহার হয়)।
--   (২) অ্যাকাউন্ট পুরোপুরি মোছা (Delete account): প্রোফাইল সারি মোছার আগে
--       ব্যবহারকারীর সব ডেটা FK-নিরাপদ ক্রমে মুছতে প্রতিটি সংশ্লিষ্ট
--       টেবিলে অ্যাডমিন DELETE পলিসি।
-- শুধু যোগ-ধর্মী (additive): শুধু নতুন RLS পলিসি; কোনো পুরনো পলিসি/ডেটা
-- বদলায় না। সব পলিসিই v11-এর public.is_admin(auth.uid()) ব্যবহার করে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
--
-- কভার করা টেবিল (এই ফাইলে নতুন অ্যাডমিন DELETE পলিসি পেল):
--   profiles, likes, comment_likes, poll_options, poll_votes, follows,
--   notifications, messages, friend_requests, saves, blocks, story_views,
--   reports
-- আগেই কভার ছিল (migration v11, এখানে আবার দেওয়া হয়নি):
--   posts, comments, stories, groups, group_members (DELETE);
--   profiles (UPDATE), reports (SELECT/UPDATE), groups (UPDATE)
-- ============================================================================

-- ১) মেসেজ তদারকি: অ্যাডমিন সব মেসেজ দেখতে পারে (read-only ওভারসাইট ভিউয়ার)
create policy "messages_select_admin" on public.messages
  for select using (public.is_admin(auth.uid()));

-- ২) অ্যাকাউন্ট মোছার ক্যাসকেডের জন্য অ্যাডমিন DELETE পলিসি ---------------

-- প্রোফাইল নিজে (ক্যাসকেডের একদম শেষ ধাপ)
create policy "profiles_delete_admin" on public.profiles
  for delete using (public.is_admin(auth.uid()));

-- নোটিফিকেশন: ব্যবহারকারী প্রাপক (user_id) বা অভিনেতা (actor_id) — দুটোই
create policy "notifications_delete_admin" on public.notifications
  for delete using (public.is_admin(auth.uid()));

-- মেসেজ: প্রেরক বা প্রাপক হিসেবে থাকা সব সারি
create policy "messages_delete_admin" on public.messages
  for delete using (public.is_admin(auth.uid()));

-- রিঅ্যাকশন: পোস্টের লাইক ও কমেন্টের লাইক
create policy "likes_delete_admin" on public.likes
  for delete using (public.is_admin(auth.uid()));
create policy "comment_likes_delete_admin" on public.comment_likes
  for delete using (public.is_admin(auth.uid()));

-- পোল: ভোট (poll_options পোস্ট মোছার সঙ্গে cascade-এ যায়, তবু সরাসরি
-- মোছার অনুমতিও রাখা হলো যাতে ক্রম সম্পূর্ণ ক্লায়েন্ট-নিয়ন্ত্রিত থাকে)
create policy "poll_votes_delete_admin" on public.poll_votes
  for delete using (public.is_admin(auth.uid()));
create policy "poll_options_delete_admin" on public.poll_options
  for delete using (public.is_admin(auth.uid()));

-- সংরক্ষিত পোস্ট
create policy "saves_delete_admin" on public.saves
  for delete using (public.is_admin(auth.uid()));

-- ব্লক: দুই দিকেই (blocker_id / blocked_id)
create policy "blocks_delete_admin" on public.blocks
  for delete using (public.is_admin(auth.uid()));

-- ফলো: দুই দিকেই (follower_id / following_id)
create policy "follows_delete_admin" on public.follows
  for delete using (public.is_admin(auth.uid()));

-- বন্ধুত্বের অনুরোধ: দুই দিকেই (sender_id / receiver_id)
create policy "friend_requests_delete_admin" on public.friend_requests
  for delete using (public.is_admin(auth.uid()));

-- রিপোর্ট: ব্যবহারকারীর নিজের করা রিপোর্ট (reporter_id); তার পোস্টের
-- রিপোর্ট পোস্ট মোছার সঙ্গে cascade-এ যায়
create policy "reports_delete_admin" on public.reports
  for delete using (public.is_admin(auth.uid()));

-- স্টোরি-ভিউ: দর্শক হিসেবে তার সারি (তার স্টোরির ভিউ স্টোরি মোছায় cascade)
create policy "story_views_delete_admin" on public.story_views
  for delete using (public.is_admin(auth.uid()));

-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, policyname, cmd from pg_policies
--   where policyname like '%_admin' order by tablename, policyname;
