-- ============================================================================
-- DigitalSheba Social — migration v38
-- নিজের ডেটা ডাউনলোড + নিজের অ্যাকাউন্ট মোছা (batch-3 item 14, v8.21):
-- delete_my_account() — SECURITY DEFINER ফাংশন; শুধু auth.uid()-এর
-- নিজের সারিই মোছে (অন্য কারও ডেটা ছোঁয় না)। ক্রম adminEraseUser
-- (app.js)-এর মতো FK-নিরাপদ: নিজের গ্রুপ/পেজের পোস্ট → সদস্যপদ →
-- গ্রুপ/পেজ, তারপর নিজের পোস্ট/মেসেজ/কমেন্ট/নোটিফিকেশন, সবার শেষে
-- প্রোফাইল সারি। প্রোফাইল সারি মোছার সময় ON DELETE CASCADE-এ বাকি সব
-- (নিজের তৈরি কনভারসেশন/ইভেন্ট/পেজ/গ্রুপ, লাইক, ফলো, ব্লক, স্টোরি,
-- হাইলাইট, ড্রাফট, RSVP, নিকনেম, রঙ, push সাবস্ক্রিপশন…) নিজে থেকেই
-- মুছে যায় — যেসব কলাম SET NULL (admin_audit.actor_id,
-- verification_requests.decided_by) সেগুলো শুধু null হয়, সারি থাকে।
-- ডিজাইন সিদ্ধান্ত: ক্লায়েন্ট-সাইড RLS-মোছা এখানে আংশিকই হতো — প্রায়
-- ২০টি টেবিলে (chat_nicknames, post_drafts, verification_requests,
-- follow_requests, notification_preferences, push_subscriptions…)
-- নিজের সারি মোছার কোনো DELETE পলিসি নেই; আর প্রোফাইল সারি মোছার পর
-- অর্ধেক-মোছা অবস্থায় পড়ে থাকা চলবে না। তাই v27/v29/v32/v36-এর
-- RPC-প্যাটার্নেই একটিমাত্র SECURITY DEFINER ফাংশন — এক কলেই
-- সব-বা-কিছুই-না (ফাংশন এক ট্রানজাকশনে চলে), শুধু auth.uid() স্কোপে।
-- সৎ সীমা: auth.users-এর লগইন রেকর্ড ক্লায়েন্ট/SQL থেকে মোছা যায় না —
-- শুধু Supabase Dashboard থেকে যায়; ক্লায়েন্ট তাই updateUser দিয়ে
-- এলোমেলো পাসওয়ার্ড বসায় + সাইন আউট করে; প্রোফাইল সারি না থাকায়
-- লগইন গেট ("Account no longer exists") পুনরায় ঢোকা আটকায়।
-- স্টোরেজ ফাইল: ক্লায়েন্ট আগে Storage API দিয়ে <uid>/ মুছে (আসল ফাইল
-- মোছা); নিচের storage.objects মুছাটা শুধু সেফটি-নেট (ছুটে যাওয়া
-- সারির URL যাতে 404 হয়) — বাইট বাকেটে থেকে যেতে পারে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
  g record;
  p record;
begin
  if v_me is null then
    raise exception 'not signed in';
  end if;

  -- ১) নিজের তৈরি গ্রুপ: গ্রুপের পোস্ট → সদস্যপদ → যোগদান-অনুরোধ → গ্রুপ
  --    (অন্য সদস্যদের পোস্টও গ্রুপের সাথেই যায় — adminEraseUser-এর মতো)
  select count(*) into v_n from public.groups where created_by = v_me;
  v_counts := v_counts || jsonb_build_object('groups_created', v_n);
  for g in select id from public.groups where created_by = v_me loop
    delete from public.posts where group_id = g.id;
    delete from public.group_members where group_id = g.id;
    delete from public.group_join_requests where group_id = g.id;
    delete from public.groups where id = g.id;
  end loop;

  -- ২) নিজের তৈরি পেজ: পেজের পোস্ট → ফলোয়ার → অ্যাডমিন → পেজ
  --    (adminEraseUser পেজ ধরত না — এখানে গ্রুপের মতোই মোছা হয়)
  select count(*) into v_n from public.pages where created_by = v_me;
  v_counts := v_counts || jsonb_build_object('pages_created', v_n);
  for p in select id from public.pages where created_by = v_me loop
    delete from public.posts where page_id = p.id;
    delete from public.page_followers where page_id = p.id;
    delete from public.page_admins where page_id = p.id;
    delete from public.pages where id = p.id;
  end loop;

  -- ৩) নিজের তৈরি ইভেন্ট (RSVP ক্যাসকেডে যায়)
  delete from public.events where created_by = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('events_created', v_n);

  -- ৪) নোটিফিকেশন (নিজের কাছে আসা + নিজে অভিনেতা যেগুলোতে)
  delete from public.notifications where user_id = v_me or actor_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);

  -- ৫) মেসেজ (পাঠানো + পাওয়া; গ্রুপ-মেসেজে নিজের পাঠানোও যায়)
  delete from public.messages where sender_id = v_me or receiver_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('messages', v_n);

  delete from public.message_reactions where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('message_reactions', v_n);

  -- ৬) পোস্ট-সংক্রান্ত নিজের সারি
  delete from public.likes where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('likes', v_n);

  delete from public.comment_likes where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('comment_likes', v_n);

  delete from public.comments where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('comments', v_n);

  delete from public.poll_votes where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('poll_votes', v_n);

  delete from public.saves where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('saves', v_n);

  -- ৭) সম্পর্ক (দুই দিকই)
  delete from public.blocks where blocker_id = v_me or blocked_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('blocks', v_n);

  delete from public.follows where follower_id = v_me or following_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('follows', v_n);

  delete from public.friend_requests where sender_id = v_me or receiver_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('friend_requests', v_n);

  delete from public.follow_requests where requester_id = v_me or target_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('follow_requests', v_n);

  delete from public.reports where reporter_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('reports', v_n);

  -- ৮) হাইলাইট (আইটেম ক্যাসকেডে যায়), তারপর স্টোরি
  delete from public.highlights where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('highlights', v_n);

  delete from public.story_views where viewer_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('story_views', v_n);

  delete from public.story_reactions where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('story_reactions', v_n);

  delete from public.stories where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('stories', v_n);

  -- ৯) চ্যাট-সংক্রান্ত নিজের সারি (নিজের তৈরি কনভারসেশন প্রোফাইল
  --    মোছার সময় ক্যাসকেডে যাবে — সদস্যপদ এখানে আগেই মোছা হয়)
  delete from public.conversation_members where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('conversation_members', v_n);

  delete from public.chat_nicknames where setter_id = v_me or target_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('chat_nicknames', v_n);

  delete from public.chat_colors where peer_a = v_me or peer_b = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('chat_colors', v_n);

  -- ১০) গ্রুপ/পেজ/ইভেন্টে নিজের সদস্যপদ ও পছন্দ
  delete from public.group_members where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('group_members', v_n);

  delete from public.group_join_requests where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('group_join_requests', v_n);

  delete from public.event_rsvps where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('event_rsvps', v_n);

  delete from public.page_followers where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('page_followers', v_n);

  delete from public.page_admins where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('page_admins', v_n);

  delete from public.post_drafts where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('post_drafts', v_n);

  delete from public.verification_requests where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('verification_requests', v_n);

  delete from public.notification_preferences where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('notification_preferences', v_n);

  delete from public.profile_views where viewer_id = v_me or profile_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('profile_views', v_n);

  delete from public.push_subscriptions where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('push_subscriptions', v_n);

  -- ১১) নিজের পোস্ট (গ্রুপ/পেজের পোস্ট আগেই মোছা হয়েছে; অন্যের পোস্টে
  --     করা লাইক/কমেন্ট উপরে মোছা হয়েছে, তাই এই পোস্টগুলো এখন নিরাপদ)
  delete from public.posts where user_id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('posts', v_n);

  -- ১২) স্টোরেজ সেফটি-নেট: ক্লায়েন্ট Storage API দিয়ে আসল ফাইল মোছে;
  --     ছুটে যাওয়া সারির URL যাতে 404 হয়, সেজন্য মেটাডাটাও মোছা হয়।
  --     এটা ব্যর্থ হলেও অ্যাকাউন্ট মোছা থামবে না।
  begin
    delete from storage.objects where bucket_id = 'media' and owner = v_me;
    get diagnostics v_n = row_count;
    v_counts := v_counts || jsonb_build_object('storage_objects', v_n);
  exception when others then
    v_counts := v_counts || jsonb_build_object('storage_objects', -1);
  end;

  -- ১৩) প্রোফাইল সারি — সবার শেষে; ক্যাসকেডে ছুটে যাওয়া বাকি সব যায়
  delete from public.profiles where id = v_me;
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('profiles', v_n);

  return v_counts;
end;
$$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select proname, prosecdef from pg_proc where proname = 'delete_my_account';
--   -- আশা: delete_my_account, prosecdef true
-- select has_function_privilege('authenticated', 'public.delete_my_account()', 'execute');
--   -- আশা: true
-- select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname = 'delete_my_account';
--   -- আশা: 1
-- (নিরাপত্তা যাচাই — ফাংশনের বডিতে শুধু auth.uid() ব্যবহৃত হয়েছে কি না:)
-- select pg_get_functiondef(oid) from pg_proc where proname = 'delete_my_account';
--   -- আশা: বডির প্রতিটি delete-এ v_me (auth.uid()) শর্ত আছে; কোনো
--   --       প্যারামিটার-uuid দিয়ে অন্যের সারি মোছা যায় না
