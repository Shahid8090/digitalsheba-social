-- ============================================================================
-- DigitalSheba Social — migration v29
-- পিন করা পোস্ট + পিন করা মন্তব্য (batch-3 item 4, v8.11): পোস্টের মালিক
-- নিজের একটি পোস্ট নিজের প্রোফাইলের উপরে পিন করতে পারে; পোস্টের মালিক
-- নিজের পোস্টে একটি মন্তব্য পিন করতে পারে। একজনের একটিই পিন করা পোস্ট,
-- একটি পোস্টে একটিই পিন করা মন্তব্য — RPC-তেই তা নিশ্চিত করা হয়।
-- শুধু যোগ-ধর্মী; কোনো পুরনো ডেটা বদলায় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) পিন ফ্ল্যাগ
alter table public.posts    add column if not exists is_pinned boolean not null default false;
alter table public.comments add column if not exists is_pinned boolean not null default false;

-- পিন করা সারি দ্রুত খুঁজতে আংশিক ইনডেক্স
create index if not exists idx_posts_pinned    on public.posts    (user_id)    where is_pinned;
create index if not exists idx_comments_pinned on public.comments (post_id)    where is_pinned;

-- ২) পোস্ট পিন করা — শুধু পোস্টের মালিক; ব্যক্তিগত (প্রোফাইল) পোস্টেই চলে,
--    পেজ/গ্রুপের পোস্টে নয়। পিন করলে মালিকের আগের পিন করা পোস্ট খুলে যায়।
create or replace function public.set_pinned_post(p_post_id uuid, p_pin boolean)
returns void
language plpgsql
security definer
as $$
declare
  v_owner uuid;
  v_page  uuid;
  v_group uuid;
begin
  select user_id, page_id, group_id into v_owner, v_page, v_group
    from public.posts where id = p_post_id;
  if v_owner is null then
    raise exception 'post not found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'only the post owner can pin';
  end if;
  if v_page is not null or v_group is not null then
    raise exception 'only personal posts can be pinned';
  end if;
  if p_pin then
    update public.posts set is_pinned = false
      where user_id = v_owner and id <> p_post_id and is_pinned;
  end if;
  update public.posts set is_pinned = p_pin where id = p_post_id;
end;
$$;
grant execute on function public.set_pinned_post(uuid, boolean) to authenticated;

-- ৩) মন্তব্য পিন করা — শুধু পোস্টের মালিক (মন্তব্যের লেখক নয়); পিন করলে
--    ওই পোস্টের আগের পিন করা মন্তব্য খুলে যায়।
create or replace function public.set_pinned_comment(p_comment_id uuid, p_pin boolean)
returns void
language plpgsql
security definer
as $$
declare
  v_post_id uuid;
  v_owner   uuid;
begin
  select c.post_id, p.user_id into v_post_id, v_owner
    from public.comments c
    join public.posts p on p.id = c.post_id
    where c.id = p_comment_id;
  if v_post_id is null then
    raise exception 'comment not found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'only the post owner can pin a comment';
  end if;
  if p_pin then
    update public.comments set is_pinned = false
      where post_id = v_post_id and id <> p_comment_id and is_pinned;
  end if;
  update public.comments set is_pinned = p_pin where id = p_comment_id;
end;
$$;
grant execute on function public.set_pinned_comment(uuid, boolean) to authenticated;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name in ('posts', 'comments')
--   and column_name = 'is_pinned';
--   -- আশা: 2 সারি (posts + comments), boolean
-- select proname, prosecdef from pg_proc
--   where proname in ('set_pinned_post', 'set_pinned_comment');
--   -- আশা: 2 সারি, prosecdef true
-- select indexname from pg_indexes
--   where tablename in ('posts', 'comments')
--   and indexname in ('idx_posts_pinned', 'idx_comments_pinned');
--   -- আশা: 2 সারি
-- ============================================================================
