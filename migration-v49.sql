-- ============================================================================
-- DigitalSheba Social — migration v49
-- পেজ ইনসাইটস (batch-3 item 27, v8.34): পেজ-অ্যাডমিন যাতে পেজের সব পোস্টের
-- ভিউ-সংখ্যা দেখতে পারে — post_view_counts (v46) শুধু নিজের পোস্টের
-- সংখ্যাই দেয়, অন্য অ্যাডমিনের লেখা পেজ-পোস্টেরটা দেয় না। তাই পেজ-স্কোপের
-- একটি নতুন RPC: page_post_view_counts(p_page_id)।
-- নিরাপত্তা: SECURITY DEFINER হলেও ফেরায় শুধু তখনই, যখন কলকারী ওই পেজের
-- অ্যাডমিন (is_page_admin, v20) অথবা সাইট-অ্যাডমিন — অন্য পেজের সংখ্যা
-- ফাঁস হয় না। ফলোয়ার-সংখ্যা আলাদা RPC লাগে না: page_followers-এর
-- select পলিসি using(true) (v20), তাই ক্লায়েন্ট created_at সরাসরি পড়ে।
-- লাইক-সংখ্যাও আলাদা কিছু লাগে না: likes-এর select পলিসি using(true),
-- আর POST_SELECT-এ likes এমবেড করা থাকে (normalizePost-এ likeCount)।
-- RLS-এ কোনো বদল নেই; delete_my_account (v38) / adminEraseUser-এও নয় —
-- post_views-এর দুটো FK-তেই ON DELETE CASCADE আছে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ----------------------------------------------------------------------------
-- page_post_view_counts(p_page_id uuid) — পেজের পোস্টগুলোর ভিউ-সংখ্যা
-- (SECURITY DEFINER: RLS বাইপাস করে, কিন্তু শুধু ওই পেজের অ্যাডমিন —
-- বা সাইট-অ্যাডমিন — হলেই সংখ্যা ফেরায়; শূন্য-ভিউ পোস্টের সারি আসে না,
-- ক্লায়েন্ট ০ ধরে — v46-এর post_view_counts-এর একই ধাঁচ)
-- ----------------------------------------------------------------------------
create or replace function public.page_post_view_counts(p_page_id uuid)
returns table (post_id uuid, view_count bigint)
language sql
security definer
set search_path = public
as $$
  select pv.post_id, count(*)::bigint
  from public.post_views pv
  join public.posts p on p.id = pv.post_id
  where p.page_id = p_page_id
    and (public.is_page_admin(p_page_id, auth.uid()) or public.is_admin(auth.uid()))
  group by pv.post_id;
$$;

revoke all on function public.page_post_view_counts(uuid) from public;
grant execute on function public.page_post_view_counts(uuid) to authenticated;

-- ============================================================================
-- যাচাই (Supabase SQL editor — আলাদা query হিসেবে চালান):
--   select proname, prosecdef, has_function_privilege('authenticated',
--     'public.page_post_view_counts(uuid)', 'execute')
--     from pg_proc where proname = 'page_post_view_counts';
--   -- প্রত্যাশা: page_post_view_counts, prosecdef true,
--   --   has_function_privilege true।
--   select count(*) from pg_policies where tablename = 'post_views';
--   -- প্রত্যাশা: 3 (v46-এর মতোই — এই মাইগ্রেশন কোনো পলিসি বদলায় না)।
-- ============================================================================
