-- ============================================================================
-- DigitalSheba Social — migration v51 (batch-4 B4: stories/highlights/polls/reels/watch)
-- বাগ: স্টোরির audience/private/block শুধু ক্লায়েন্টে মানা হতো — RLS-এ
-- stories_select_recent যেকোনো <24h স্টোরি (only_me-ও) পড়তে দিত; highlight
-- আইটেমের audience RLS-এ ছিল না; অন্যের স্টোরি নিজের হাইলাইটে ঢোকানো যেত;
-- story views/reactions/poll votes-এ viewability যাচাই ছিল না; ভোটদাতা
-- সবার voter_id+choice পড়তে পারত; option_index অপশন-সংখ্যার বাইরে যেত;
-- ভবিষ্যৎ-তারিখের স্টোরি কখনো expire হতো না। এছাড়া can_view_post গ্রুপ/পেজ
-- পোস্টে visibility মানত না, post_views-এ can_view যাচাই ছিল না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) বন্ধু কিনা (accepted friend_request যেকোনো দিকে) — বারবার লাগে
create or replace function public.is_friend_of(p_a uuid, p_b uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.friend_requests fr
    where fr.status = 'accepted'
      and ((fr.sender_id = p_a and fr.receiver_id = p_b)
        or (fr.sender_id = p_b and fr.receiver_id = p_a))
  );
$$;
grant execute on function public.is_friend_of(uuid, uuid) to authenticated;

-- ২) can_view_story(story_id, uid): ক্লায়েন্টের canViewStory +
-- canViewHighlightItem-এর সার্ভার-রূপ। মালিক/অ্যাডমিন সবসময়; অন্যরা:
-- ব্লক নয়, banned নয়, private হলে follower/friend, এবং (সক্রিয় স্টোরি
-- audience অনুযায়ী) অথবা (মালিকের হাইলাইটে থাকা আইটেমের audience অনুযায়ী)।
create or replace function public.can_view_story(p_story_id uuid, p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.stories s
    where s.id = p_story_id
      and (
        s.user_id = p_uid
        or public.is_admin(p_uid)
        or (
          p_uid is not null
          and not exists (
            select 1 from public.profiles bp
            where bp.id = p_uid and coalesce(bp.is_banned, false)
          )
          and not exists (
            select 1 from public.blocks bl
            where (bl.blocker_id = p_uid and bl.blocked_id = s.user_id)
               or (bl.blocker_id = s.user_id and bl.blocked_id = p_uid)
          )
          and (
            not exists (
              select 1 from public.profiles pr
              where pr.id = s.user_id and coalesce(pr.is_private, false)
            )
            or exists (
              select 1 from public.follows f
              where f.follower_id = p_uid and f.following_id = s.user_id
            )
            or public.is_friend_of(p_uid, s.user_id)
          )
          and (
            (
              s.created_at > now() - interval '24 hours'
              and (
                coalesce(s.audience, 'friends') = 'public'
                or (s.audience = 'friends' and public.is_friend_of(p_uid, s.user_id))
              )
            )
            or exists (
              select 1
              from public.highlight_items hi
              join public.highlights h on h.id = hi.highlight_id
              where hi.story_id = s.id
                and h.user_id = s.user_id
                and (
                  hi.audience = 'public'
                  or (hi.audience = 'friends' and public.is_friend_of(p_uid, s.user_id))
                )
            )
          )
        )
      )
  );
$$;
grant execute on function public.can_view_story(uuid, uuid) to authenticated;

-- ৩) stories: পড়া can_view_story দিয়ে; লেখা নিজের নামে (guard ট্রিগার নিচে)
drop policy if exists "stories_select_recent" on public.stories;
create policy "stories_select_visible" on public.stories for select
  using (public.can_view_story(id, auth.uid()));

-- স্টোরি guard: created_at সার্ভার-সময় (ভবিষ্যৎ-তারিখে অমর স্টোরি নয়),
-- image_url নিজের storage পথেই হতে হবে (বাইরের/tracking URL নয়)
create or replace function public.stories_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := now();
  if new.image_url is null
     or new.image_url not like '%/storage/v1/object/public/media/' || new.user_id::text || '/stories/%' then
    raise exception 'story image must be an uploaded story image';
  end if;
  return new;
end;
$$;
drop trigger if exists stories_guard_trg on public.stories;
create trigger stories_guard_trg
  before insert on public.stories
  for each row execute function public.stories_guard();

-- ৪) story_views: লেখা শুধু দেখা-যায় এমন অন্যের স্টোরিতে
drop policy if exists "story_views_insert_own" on public.story_views;
create policy "story_views_insert_visible" on public.story_views for insert
  with check (
    auth.uid() = viewer_id
    and public.can_view_story(story_id, auth.uid())
    and not exists (
      select 1 from public.stories s
      where s.id = story_views.story_id and s.user_id = auth.uid()
    )
  );

-- ৫) story_reactions: দেওয়া/বদলানো শুধু দেখা-যায় এমন অন্যের স্টোরিতে
drop policy if exists "story_reactions_insert_own" on public.story_reactions;
create policy "story_reactions_insert_visible" on public.story_reactions for insert
  with check (
    auth.uid() = user_id
    and public.can_view_story(story_id, auth.uid())
    and not exists (
      select 1 from public.stories s
      where s.id = story_reactions.story_id and s.user_id = auth.uid()
    )
  );
drop policy if exists "story_reactions_update_own" on public.story_reactions;
create policy "story_reactions_update_visible" on public.story_reactions for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.can_view_story(story_id, auth.uid())
  );

-- ৬) highlights: পড়ায় ব্লক + private-এ friend-ও; লেখা নিজের
drop policy if exists "highlights_select_visible" on public.highlights;
create policy "highlights_select_visible" on public.highlights for select using (
  auth.uid() = user_id
  or public.is_admin(auth.uid())
  or (
    not exists (
      select 1 from public.blocks bl
      where (bl.blocker_id = auth.uid() and bl.blocked_id = highlights.user_id)
         or (bl.blocker_id = highlights.user_id and bl.blocked_id = auth.uid())
    )
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = highlights.user_id and coalesce(p.is_private, false)
      )
      or exists (
        select 1 from public.follows f
        where f.follower_id = auth.uid() and f.following_id = highlights.user_id
      )
      or public.is_friend_of(auth.uid(), highlights.user_id)
    )
  )
);

-- highlight_items পড়া: আইটেমের নিজের audience + ব্লক + private-মালিক
drop policy if exists "highlight_items_select_visible" on public.highlight_items;
create policy "highlight_items_select_visible" on public.highlight_items for select using (
  exists (
    select 1 from public.highlights h
    where h.id = highlight_items.highlight_id
      and (
        auth.uid() = h.user_id
        or public.is_admin(auth.uid())
        or (
          not exists (
            select 1 from public.blocks bl
            where (bl.blocker_id = auth.uid() and bl.blocked_id = h.user_id)
               or (bl.blocker_id = h.user_id and bl.blocked_id = auth.uid())
          )
          and (
            not exists (
              select 1 from public.profiles p
              where p.id = h.user_id and coalesce(p.is_private, false)
            )
            or exists (
              select 1 from public.follows f
              where f.follower_id = auth.uid() and f.following_id = h.user_id
            )
            or public.is_friend_of(auth.uid(), h.user_id)
          )
          and (
            highlight_items.audience = 'public'
            or (highlight_items.audience = 'friends'
                and public.is_friend_of(auth.uid(), h.user_id))
          )
        )
      )
  )
);

-- highlight_items লেখা: হাইলাইট নিজের + স্টোরি নিজের + snapshot হুবহু
-- স্টোরির মতো (অন্যের only_me স্টোরি public করে পুনঃপ্রকাশ নয়) + সর্বোচ্চ ১০০
create or replace function public.highlight_item_count(p_highlight_id uuid)
returns integer
language sql
security definer
set search_path = public
stable
as $$
  select count(*)::integer from public.highlight_items
  where highlight_id = p_highlight_id;
$$;
grant execute on function public.highlight_item_count(uuid) to authenticated;

drop policy if exists "highlight_items_insert_own" on public.highlight_items;
create policy "highlight_items_insert_own_story" on public.highlight_items for insert with check (
  public.highlight_item_count(highlight_id) < 100
  and exists (
    select 1
    from public.highlights h
    join public.stories s on s.id = highlight_items.story_id
    where h.id = highlight_items.highlight_id
      and h.user_id = auth.uid()
      and s.user_id = auth.uid()
      and highlight_items.image_url = s.image_url
      and highlight_items.audience = coalesce(s.audience, 'friends')
      and highlight_items.story_created_at = s.created_at
  )
);

-- ৭) story polls: পড়া can_view_story দিয়ে; লেখা মালিক + সক্রিয় স্টোরিতে;
-- options প্রতিটি string ১–৩০ অক্ষর, ডুপ্লিকেট নয় (guard ট্রিগার)
drop policy if exists "story_polls_select_viewable" on public.story_polls;
create policy "story_polls_select_visible" on public.story_polls for select using (
  public.can_view_story(story_id, auth.uid())
);
drop policy if exists "story_polls_insert_owner" on public.story_polls;
create policy "story_polls_insert_owner" on public.story_polls for insert with check (
  exists (
    select 1 from public.stories s
    where s.id = story_polls.story_id
      and s.user_id = auth.uid()
      and s.created_at > now() - interval '24 hours'
  )
);

create or replace function public.story_polls_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  elem jsonb;
  seen text[] := '{}';
  v text;
begin
  new.question := btrim(new.question);
  for elem in select value from jsonb_array_elements(new.options) loop
    if jsonb_typeof(elem) <> 'string' then
      raise exception 'poll options must be strings';
    end if;
    v := btrim(elem #>> '{}');
    if char_length(v) < 1 or char_length(v) > 30 then
      raise exception 'poll options must be 1-30 characters';
    end if;
    if lower(v) = any (seen) then
      raise exception 'poll options must be different';
    end if;
    seen := seen || lower(v);
  end loop;
  return new;
end;
$$;
drop trigger if exists story_polls_guard_trg on public.story_polls;
create trigger story_polls_guard_trg
  before insert or update on public.story_polls
  for each row execute function public.story_polls_guard();

-- ৮) story poll votes: সারি পড়া শুধু নিজের ভোট/মালিক/অ্যাডমিন (কে কী
-- ভোট দিল তা অন্য ভোটদাতা দেখবে না); ফলাফল RPC দিয়ে (শুধু গণনা)।
-- লেখা: নিজের নামে, মালিক নয়, দেখা-যায় এমন স্টোরি, option_index সীমায়।
drop policy if exists "story_poll_votes_select_voter_or_owner" on public.story_poll_votes;
create policy "story_poll_votes_select_own_or_owner" on public.story_poll_votes for select using (
  auth.uid() = voter_id
  or public.is_admin(auth.uid())
  or exists (
    select 1 from public.story_polls p
    join public.stories s on s.id = p.story_id
    where p.id = story_poll_votes.poll_id and s.user_id = auth.uid()
  )
);
drop policy if exists "story_poll_votes_insert_own" on public.story_poll_votes;
create policy "story_poll_votes_insert_visible" on public.story_poll_votes for insert with check (
  auth.uid() = voter_id
  and exists (
    select 1 from public.story_polls p
    join public.stories s on s.id = p.story_id
    where p.id = story_poll_votes.poll_id
      and s.user_id <> auth.uid()
      and story_poll_votes.option_index < jsonb_array_length(p.options)
      and public.can_view_story(s.id, auth.uid())
  )
);

-- ফলাফল RPC: {counts:[...], total:n, my_option:i|null} — ভোট না দেওয়া
-- দর্শক (মালিক/অ্যাডমিন ছাড়া) গণনা পায় না, শুধু my_option=null।
create or replace function public.story_poll_results(p_poll_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_story_id uuid;
  v_owner uuid;
  v_options jsonb;
  v_my integer;
  v_counts jsonb;
  v_total integer;
begin
  select p.story_id, s.user_id, p.options
    into v_story_id, v_owner, v_options
  from public.story_polls p
  join public.stories s on s.id = p.story_id
  where p.id = p_poll_id;
  if v_story_id is null then
    return null;
  end if;
  if not public.can_view_story(v_story_id, auth.uid()) then
    return null;
  end if;
  select v.option_index into v_my
  from public.story_poll_votes v
  where v.poll_id = p_poll_id and v.voter_id = auth.uid();
  if v_my is null and v_owner <> auth.uid() and not public.is_admin(auth.uid()) then
    return jsonb_build_object('counts', null, 'total', null, 'my_option', null);
  end if;
  select coalesce(jsonb_agg(cnt order by idx), '[]'::jsonb), coalesce(sum(cnt), 0)
    into v_counts, v_total
  from (
    select gs.idx,
           (select count(*) from public.story_poll_votes v
            where v.poll_id = p_poll_id and v.option_index = gs.idx) as cnt
    from generate_series(0, jsonb_array_length(v_options) - 1) as gs(idx)
  ) t;
  return jsonb_build_object('counts', v_counts, 'total', v_total, 'my_option', v_my);
end;
$$;
grant execute on function public.story_poll_results(uuid) to authenticated;

-- ৯) can_view_post: গ্রুপ/পেজ পোস্টেও visibility মানা হবে (ক্লায়েন্টের মতো)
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
          (coalesce(po.status, 'published') = 'published' or po.scheduled_at <= now())
          and (
            po.user_id = p_uid
            or (
              not exists (
                select 1 from public.blocks bl
                where (bl.blocker_id = p_uid and bl.blocked_id = po.user_id)
                   or (bl.blocker_id = po.user_id and bl.blocked_id = p_uid)
              )
              -- গ্রুপ-প্রবেশ: গ্রুপ নয়, অথবা public গ্রুপ, অথবা সদস্য
              and (
                po.group_id is null
                or exists (
                  select 1 from public.groups g
                  where g.id = po.group_id and coalesce(g.privacy, 'public') <> 'private'
                )
                or exists (
                  select 1 from public.group_members gm
                  where gm.group_id = po.group_id and gm.user_id = p_uid
                )
              )
              -- visibility সব সারফেসে (গ্রুপ/পেজসহ)
              and (
                coalesce(po.visibility, 'public') = 'public'
                or (po.visibility = 'friends' and public.is_friend_of(p_uid, po.user_id))
              )
              -- private অ্যাকাউন্ট: শুধু ব্যক্তিগত পোস্টে (গ্রুপ/পেজে নয়)
              and (
                po.group_id is not null
                or po.page_id is not null
                or not exists (
                  select 1 from public.profiles pr
                  where pr.id = po.user_id and coalesce(pr.is_private, false)
                )
                or exists (
                  select 1 from public.follows f
                  where f.follower_id = p_uid and f.following_id = po.user_id
                )
                or public.is_friend_of(p_uid, po.user_id)
              )
            )
          )
        )
      )
  );
$$;

-- ১০) post_views: ভিউ লেখা শুধু দেখা-যায় এমন পোস্টে
drop policy if exists "post_views_insert_own" on public.post_views;
create policy "post_views_insert_visible" on public.post_views for insert
  with check (
    auth.uid() = viewer_id
    and auth.uid() <> (select user_id from public.posts where id = post_id)
    and public.can_view_post(post_id, auth.uid())
  );
drop policy if exists "post_views_update_own" on public.post_views;
create policy "post_views_update_visible" on public.post_views for update
  using (auth.uid() = viewer_id)
  with check (
    auth.uid() = viewer_id
    and public.can_view_post(post_id, auth.uid())
  );

-- ============================================================================
-- যাচাই (আলাদা query):
-- select proname, prosecdef from pg_proc
--   where proname in ('can_view_story','is_friend_of','story_poll_results',
--                     'highlight_item_count','stories_guard','story_polls_guard');
--   -- আশা: ৬ সারি, prosecdef সব true
-- select policyname from pg_policies
--   where tablename in ('stories','story_views','story_reactions','highlights',
--     'highlight_items','story_polls','story_poll_votes','post_views')
--   order by tablename, policyname;
--   -- আশা: stories_select_visible, story_views_insert_visible,
--   -- story_reactions_insert_visible/update_visible,
--   -- highlight_items_insert_own_story, story_polls_select_visible,
--   -- story_poll_votes_select_own_or_owner/insert_visible,
--   -- post_views_insert_visible/update_visible থাকবে
-- select tgname from pg_trigger
--   where tgname in ('stories_guard_trg','story_polls_guard_trg');
--   -- আশা: ২ সারি
