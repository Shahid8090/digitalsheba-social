-- DigitalSheba migration v26 — admin completion (batch-2 item 16, v8.7).
-- Run in the Supabase SQL editor (project digitalsheba-social).
-- (a) Audit log: admin_audit table — every Admin Panel action writes one
--     row (ban/unban, role change, verify, profile edit, content delete,
--     account delete, settings change, post/story/group/page delete,
--     report dismiss). The log is append-only: admins may INSERT, only
--     super_admin may SELECT, and nobody may UPDATE or DELETE rows via
--     the API — an admin cannot erase their own trail.
-- (b) Storage stats: admin_storage_stats() SECURITY DEFINER aggregates
--     storage.objects in the 'media' bucket (total + images/videos/other
--     bytes and file counts) and returns the bucket's file_size_limit.
--     It raises unless the caller is an admin (fail-closed). The app
--     shows the numbers against the 1 GB free quota.
-- (c) No app change for the upload limit itself: the per-file video
--     limit is shown read-only (bucket file_size_limit when set, plus
--     the 50 MB Supabase free-plan platform cap as an honest note).
-- ============================================================================

-- ১) সুপার অ্যাডমিন যাচাই — is_admin (v11)-এর মতো, শুধু super_admin
create or replace function public.is_super_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.role = 'super_admin'
  );
$$;

-- ২) অডিট লগ টেবিল
create table if not exists public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in (
    'user_ban', 'user_unban', 'verify', 'unverify', 'role_change',
    'profile_edit', 'content_delete', 'account_delete', 'settings_change',
    'post_delete', 'story_delete', 'group_delete', 'page_delete',
    'report_dismiss'
  )),
  target_type text,
  target_id uuid,
  detail text,
  created_at timestamptz not null default now()
);

alter table public.admin_audit enable row level security;

-- শুধু সুপার অ্যাডমিন পড়ে (অ্যাডমিন প্যানেলের Audit Log ট্যাবও
-- শুধু সুপার অ্যাডমিনের)
drop policy if exists "admin_audit_select_super_admin" on public.admin_audit;
create policy "admin_audit_select_super_admin" on public.admin_audit
  for select using (public.is_super_admin(auth.uid()));

-- যেকোনো অ্যাডমিন লেখে (অ্যাকশন করার সময় অ্যাপ নিজেই সারি বসায়)
drop policy if exists "admin_audit_insert_admin" on public.admin_audit;
create policy "admin_audit_insert_admin" on public.admin_audit
  for insert with check (public.is_admin(auth.uid()));

-- ইচ্ছাকৃতভাবে কোনো UPDATE/DELETE পলিসি নেই — লগ append-only

create index if not exists admin_audit_created_idx
  on public.admin_audit (created_at desc);

-- ৩) স্টোরেজ পরিসংখ্যান — শুধু অ্যাডমিনের জন্য (না হলে exception)
create or replace function public.admin_storage_stats()
returns table (
  total_bytes bigint,
  file_count bigint,
  image_bytes bigint,
  image_count bigint,
  video_bytes bigint,
  video_count bigint,
  other_bytes bigint,
  other_count bigint,
  bucket_limit bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'admin only';
  end if;
  return query
    select
      coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)::bigint,
      count(*),
      coalesce(sum(case when o.metadata ->> 'mimetype' like 'image/%'
        then coalesce((o.metadata ->> 'size')::bigint, 0) else 0 end), 0)::bigint,
      count(*) filter (where o.metadata ->> 'mimetype' like 'image/%'),
      coalesce(sum(case when o.metadata ->> 'mimetype' like 'video/%'
        then coalesce((o.metadata ->> 'size')::bigint, 0) else 0 end), 0)::bigint,
      count(*) filter (where o.metadata ->> 'mimetype' like 'video/%'),
      coalesce(sum(case when coalesce(o.metadata ->> 'mimetype', '') not like 'image/%'
        and coalesce(o.metadata ->> 'mimetype', '') not like 'video/%'
        then coalesce((o.metadata ->> 'size')::bigint, 0) else 0 end), 0)::bigint,
      count(*) filter (where coalesce(o.metadata ->> 'mimetype', '') not like 'image/%'
        and coalesce(o.metadata ->> 'mimetype', '') not like 'video/%'),
      (select b.file_size_limit from storage.buckets b where b.id = 'media')
    from storage.objects o
    where o.bucket_id = 'media';
-- NOTE (2026-12-07 fix): sum(bigint) returns numeric in Postgres, so each
-- sum MUST be cast ::bigint or the function errors 42804 ("Returned type
-- numeric does not match expected type bigint") when an admin calls it.
end;
$$;

-- ============================================================================
-- যাচাই (আলাদা query হিসেবে চালান):
-- select tablename, count(*) from pg_policies
--   where tablename = 'admin_audit' group by tablename;
--   -- আশা: admin_audit 2 (select super_admin + insert admin)
-- select conname, contype from pg_constraint
--   where conrelid = 'public.admin_audit'::regclass;
--   -- আশা: admin_audit_pkey + admin_audit_actor_id_fkey +
--   --       admin_audit_action_check
-- select proname from pg_proc
--   where proname in ('is_super_admin', 'admin_storage_stats');
--   -- আশা: is_super_admin + admin_storage_stats (2 rows)
-- select public.is_super_admin('00000000-0000-0000-0000-000000000000');
--   -- আশা: false
-- -- স্টোরেজ ফাংশনটি শুধু অ্যাডমিন প্রসঙ্গে চলে — SQL এডিটরে
-- -- set_config transaction-local: SQL এডিটর প্রতিটি Run আলাদা transaction-এ
-- -- চালায়, তাই set_config + function call একই Run-এ একসাথে চালাতে হবে
-- -- (আলাদা Run-এ চালালে 'admin only' exception আসবেই — এটা ফাংশনের দোষ নয়)।
-- -- select id from public.profiles where username = 'shahid_official';
-- -- select set_config('request.jwt.claims',
-- --   json_build_object('sub', '<ওই id>')::text, true);
-- -- select * from public.admin_storage_stats();
-- --   -- উপরের তিনটি লাইন একই Run-এ একসাথে চালান — আশা: 1 row
-- --   -- (total_bytes, file_count, image/video/other ভাগ, bucket_limit);
-- --   -- set_config ছাড়া ডাকলে 'admin only' exception
-- ============================================================================
