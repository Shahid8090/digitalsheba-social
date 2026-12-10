-- ============================================================================
-- DigitalSheba Social — migration v50 (batch-4 B3: comments + reactions)
-- বাগ: comments/likes/comment_likes-এর RLS ছিল select using(true) +
-- insert শুধু নিজের নামে — পোস্টের privacy (only_me/friends/private-group/
-- scheduled/private-account/blocked) সার্ভারে মানা হতো না। যে কেউ post_id
-- জানলেই গোপন পোস্টের কমেন্ট পড়তে/কমেন্ট করতে/রিঅ্যাকশন দিতে পারত।
-- posts_select-ও visibility (friends/only_me) ও block মানত না।
-- এছাড়া কমেন্ট লেখক API দিয়ে is_pinned/post_id/parent_id বদলাতে পারত।
-- এই মাইগ্রেশন: can_view_post() হেল্পার + পলিসি টাইট + কমেন্ট গার্ড ট্রিগার।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) can_view_post(post_id, uid): ক্লায়েন্টের canViewPost-এর সার্ভার-রূপ।
-- SECURITY DEFINER — পলিসির ভেতর থেকে অন্য টেবিল পড়তে recursion এড়াতে।
create or replace function public.can_view_post(p_post_id uuid, p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.posts po
    where po.id = p_post_id
      and (
        public.is_admin(p_uid)
        or (
          -- সময় না আসা নির্ধারিত পোস্ট লেখক ছাড়া কেউ নয় (লেখক নিজেও
          -- সাধারণ সারফেসে দেখে না; কমেন্ট/রিঅ্যাকশনের জন্য এখানে বন্ধ)
          (coalesce(po.status, 'published') = 'published' or po.scheduled_at <= now())
          and (
            po.user_id = p_uid
            or (
              -- ব্লক থাকলে (যেকোনো দিকে) দেখা যাবে না
              not exists (
                select 1 from public.blocks bl
                where (bl.blocker_id = p_uid and bl.blocked_id = po.user_id)
                   or (bl.blocker_id = po.user_id and bl.blocked_id = p_uid)
              )
              and (
                po.page_id is not null
                or (
                  po.group_id is not null
                  and (
                    exists (
                      select 1 from public.groups g
                      where g.id = po.group_id and coalesce(g.privacy, 'public') <> 'private'
                    )
                    or exists (
                      select 1 from public.group_members gm
                      where gm.group_id = po.group_id and gm.user_id = p_uid
                    )
                  )
                )
                or (
                  po.group_id is null and po.page_id is null
                  and (
                    coalesce(po.visibility, 'public') = 'public'
                    or (
                      po.visibility = 'friends'
                      and exists (
                        select 1 from public.friend_requests fr
                        where fr.status = 'accepted'
                          and ((fr.sender_id = p_uid and fr.receiver_id = po.user_id)
                            or (fr.sender_id = po.user_id and fr.receiver_id = p_uid))
                      )
                    )
                  )
                  and (
                    not exists (
                      select 1 from public.profiles pr
                      where pr.id = po.user_id and coalesce(pr.is_private, false)
                    )
                    or exists (
                      select 1 from public.follows f
                      where f.follower_id = p_uid and f.following_id = po.user_id
                    )
                    or exists (
                      select 1 from public.friend_requests fr2
                      where fr2.status = 'accepted'
                        and ((fr2.sender_id = p_uid and fr2.receiver_id = po.user_id)
                          or (fr2.sender_id = po.user_id and fr2.receiver_id = p_uid))
                    )
                  )
                )
              )
            )
          )
        )
      )
  );
$$;
grant execute on function public.can_view_post(uuid, uuid) to authenticated;

-- ২) posts_select: visibility + block এখন সার্ভারেও (লেখক/অ্যাডমিন আগের মতোই
-- নিজের নির্ধারিত পোস্ট দেখে — Scheduled তালিকা ভাঙবে না)।
drop policy if exists "posts_select_all" on public.posts;
create policy "posts_select_all" on public.posts for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or public.can_view_post(id, auth.uid())
);

-- ৩) comments: পড়া/লেখা শুধু দেখা-যায় এমন পোস্টে (নিজের কমেন্ট সবসময় পড়া যায় —
-- data export-এর জন্য)। এডিট/মোছা আগের পলিসিতেই থাকে।
drop policy if exists "comments_select_all" on public.comments;
create policy "comments_select_visible" on public.comments for select using (
  auth.uid() = user_id
  or public.can_view_post(post_id, auth.uid())
);
drop policy if exists "comments_insert_own" on public.comments;
create policy "comments_insert_visible" on public.comments for insert with check (
  auth.uid() = user_id
  and public.can_view_post(post_id, auth.uid())
);

-- ৪) likes (পোস্ট রিঅ্যাকশন): একই নিয়ম।
drop policy if exists "likes_select_all" on public.likes;
create policy "likes_select_visible" on public.likes for select using (
  auth.uid() = user_id
  or public.can_view_post(post_id, auth.uid())
);
drop policy if exists "likes_insert_own" on public.likes;
create policy "likes_insert_visible" on public.likes for insert with check (
  auth.uid() = user_id
  and public.can_view_post(post_id, auth.uid())
);
drop policy if exists "likes_update_own" on public.likes;
create policy "likes_update_visible" on public.likes for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and public.can_view_post(post_id, auth.uid()));

-- ৫) comment_likes: কমেন্টের পোস্ট দেখা গেলেই।
drop policy if exists "comment_likes_select_all" on public.comment_likes;
create policy "comment_likes_select_visible" on public.comment_likes for select using (
  auth.uid() = user_id
  or exists (
    select 1 from public.comments c
    where c.id = comment_likes.comment_id
      and public.can_view_post(c.post_id, auth.uid())
  )
);
drop policy if exists "comment_likes_insert_own" on public.comment_likes;
create policy "comment_likes_insert_visible" on public.comment_likes for insert with check (
  auth.uid() = user_id
  and exists (
    select 1 from public.comments c
    where c.id = comment_likes.comment_id
      and public.can_view_post(c.post_id, auth.uid())
  )
);
drop policy if exists "comment_likes_update_own" on public.comment_likes;
create policy "comment_likes_update_visible" on public.comment_likes for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.comments c
      where c.id = comment_likes.comment_id
        and public.can_view_post(c.post_id, auth.uid())
    )
  );

-- ৬) পেজ অ্যাডমিন নিজের পেজের পোস্টের কমেন্ট মুছতে পারবে (ক্লায়েন্ট B3-তে
-- বাটন দেখায়; সার্ভারেও অনুমতি লাগবে)। পিন RPC পেজ-অ্যাডমিনের জন্য নিচে।
drop policy if exists "comments_delete_page_admin" on public.comments;
create policy "comments_delete_page_admin" on public.comments for delete using (
  exists (
    select 1 from public.posts po
    join public.page_admins pa on pa.page_id = po.page_id
    where po.id = comments.post_id and pa.user_id = auth.uid()
  )
);

-- ৭) পিন RPC: পোস্ট মালিক অথবা পেজ অ্যাডমিন; রিপ্লাই পিন করা যাবে না।
create or replace function public.set_pinned_comment(p_comment_id uuid, p_pin boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post_id uuid;
  v_owner   uuid;
  v_page    uuid;
  v_parent  uuid;
begin
  select c.post_id, p.user_id, p.page_id, c.parent_id
    into v_post_id, v_owner, v_page, v_parent
    from public.comments c
    join public.posts p on p.id = c.post_id
    where c.id = p_comment_id;
  if v_post_id is null then
    raise exception 'comment not found';
  end if;
  if v_parent is not null then
    raise exception 'replies cannot be pinned';
  end if;
  if v_owner <> auth.uid()
     and not exists (
       select 1 from public.page_admins pa
       where pa.page_id = v_page and pa.user_id = auth.uid()
     ) then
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

-- ৮) কমেন্ট গার্ড ট্রিগার: API দিয়ে কলাম-কারসাজি বন্ধ।
-- INSERT: is_pinned/is_edited জোর করে false, created_at=now(), content ≤ ৫০০,
-- parent একই পোস্টের হতে হবে, রিপ্লাইয়ের রিপ্লাই মূলের নিচে (flatten),
-- image_url শুধু নিজেদের storage bucket-এর।
-- UPDATE: শুধু content (+is_edited) বদলানো যায়; is_pinned শুধু পোস্ট মালিক/
-- পেজ অ্যাডমিন (পিন RPC-র পথ), বাকি কলাম আগের মানেই ফিরে যায়।
create or replace function public.comments_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent_post uuid;
  v_parent_parent uuid;
  v_post_owner uuid;
  v_page uuid;
begin
  if tg_op = 'INSERT' then
    new.is_pinned := false;
    new.is_edited := false;
    new.created_at := now();
    if char_length(coalesce(new.content, '')) > 500 then
      raise exception 'comment too long';
    end if;
    if new.image_url is not null
       and new.image_url not like '%/storage/v1/object/public/media/%' then
      raise exception 'invalid comment image';
    end if;
    if new.parent_id is not null then
      select post_id, parent_id into v_parent_post, v_parent_parent
        from public.comments where id = new.parent_id;
      if v_parent_post is null or v_parent_post <> new.post_id then
        raise exception 'invalid parent comment';
      end if;
      if v_parent_parent is not null then
        new.parent_id := v_parent_parent;
      end if;
    end if;
    return new;
  end if;
  -- UPDATE
  new.post_id := old.post_id;
  new.user_id := old.user_id;
  new.parent_id := old.parent_id;
  new.created_at := old.created_at;
  new.image_url := old.image_url;
  if char_length(coalesce(new.content, '')) > 500 then
    raise exception 'comment too long';
  end if;
  if new.content is distinct from old.content then
    new.is_edited := true;
  else
    new.is_edited := old.is_edited;
  end if;
  if new.is_pinned is distinct from old.is_pinned then
    select user_id, page_id into v_post_owner, v_page
      from public.posts where id = old.post_id;
    if v_post_owner is distinct from auth.uid()
       and not exists (
         select 1 from public.page_admins pa
         where pa.page_id = v_page and pa.user_id = auth.uid()
       ) then
      new.is_pinned := old.is_pinned;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists comments_guard_trg on public.comments;
create trigger comments_guard_trg
  before insert or update on public.comments
  for each row execute function public.comments_guard();

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select proname, prosecdef from pg_proc
--   where proname in ('can_view_post','set_pinned_comment','comments_guard');
-- select policyname, cmd from pg_policies
--   where tablename in ('posts','comments','likes','comment_likes')
--   order by tablename, policyname;
-- select tgname from pg_trigger where tgname = 'comments_guard_trg';
-- ============================================================================
