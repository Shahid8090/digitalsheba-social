-- ============================================================================
-- DigitalSheba migration v66 (batch-4 P9: smart helpers)
-- Spam/abuse heuristic flagging: the client may flag its OWN new/edited post
-- into the admin Reports queue with reason 'Auto-flag: ...'. Until now
-- reports_guard (v57) rejected reporting your own post, so auto-flags could
-- never land. This replaces reports_guard with the same rules plus:
--   * a self-report is allowed ONLY for a post, ONLY with an
--     'Auto-flag: ' reason, and never with reported_user_id set;
--   * an 'Auto-flag: ' reason on somebody else's post is rejected, so the
--     system flag cannot be spoofed onto another user;
--   * everything else is unchanged (banned cannot report, can_view_post for
--     normal reports, reason 1-100 chars, one open report per reporter+post,
--     server id/status/created_at).
-- A flag only queues human review: it never hides a post or bans anyone.
-- Run: Supabase SQL editor (project digitalsheba-social) -> Run.
-- ============================================================================

create or replace function public.reports_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_auto boolean := coalesce(new.reason, '') like 'Auto-flag: %';
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.reporter_id <> auth.uid() or public.is_banned_user(auth.uid()) then
      raise exception 'invalid report';
    end if;
    if new.post_id is null and new.reported_user_id is null then
      raise exception 'report target required';
    end if;
    if new.reported_user_id = auth.uid() then
      raise exception 'cannot report yourself';
    end if;
    if v_auto and (new.post_id is null or new.reported_user_id is not null) then
      raise exception 'invalid auto-flag';
    end if;
    if new.post_id is not null then
      select po.user_id into v_author from public.posts po where po.id = new.post_id;
      if v_author is null then
        raise exception 'invalid report';
      end if;
      if v_auto then
        -- System flag: only the author flagging their own post (client
        -- heuristic). Spoofing an auto-flag onto someone else is rejected.
        if v_author <> auth.uid() then
          raise exception 'invalid auto-flag';
        end if;
      elsif v_author = auth.uid()
         or not public.can_view_post(new.post_id, auth.uid()) then
        raise exception 'invalid report';
      end if;
      if new.reported_user_id is not null and new.reported_user_id <> v_author then
        raise exception 'report target mismatch';
      end if;
    end if;
    if char_length(btrim(coalesce(new.reason, ''))) < 1
       or char_length(new.reason) > 100 then
      raise exception 'invalid report reason';
    end if;
    perform pg_advisory_xact_lock(hashtext('reports:' || auth.uid()::text));
    if exists (select 1 from public.reports r
               where r.reporter_id = auth.uid() and r.status = 'open'
                 and ((new.post_id is not null and r.post_id = new.post_id)
                      or (new.post_id is null and r.post_id is null
                          and r.reported_user_id = new.reported_user_id))) then
      raise exception 'already reported';
    end if;
    new.id := gen_random_uuid();
    new.status := 'open';
    new.created_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists reports_guard_trg on public.reports;
create trigger reports_guard_trg
  before insert on public.reports
  for each row execute function public.reports_guard();

-- Verify (separate query):
-- select proname, prosecdef,
--        md5(prosrc) as prosrc_md5,
--        prosrc like '%Auto-flag%' as has_auto_flag
--   from pg_proc where proname = 'reports_guard';
-- select tgname from pg_trigger where not tgisinternal
--   and tgrelid = 'public.reports'::regclass order by tgname;
