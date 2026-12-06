-- ============================================================================
-- DigitalSheba Social — migration v13
-- @মেনশন নোটিফিকেশন (batch-2 item 3, v7.5): notifications টেবিলের type
-- চেকে 'mention' যোগ করি, যাতে পোস্ট/কমেন্টে @username থাকলে প্রাপককে
-- type='mention' নোটিফিকেশন দেওয়া যায় (detail: 'post' / 'comment')।
-- শুধু যোগ-ধর্মী (additive): পুরনো চেক ফেলে একই তালিকা + 'mention' বসাই;
-- কোনো পুরনো type/ডেটা বদলায় না। প্যাটার্ন schema.sql-এর মতোই।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

do $$
declare c text;
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.notifications'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) not ilike '%mention%'
  ) then
    for c in select conname
             from pg_constraint
             where conrelid = 'public.notifications'::regclass
               and contype = 'c'
               and pg_get_constraintdef(oid) ilike '%type%' loop
      execute format('alter table public.notifications drop constraint %I', c);
    end loop;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'share', 'call', 'tag', 'mention'));
  end if;
end $$;

-- যাচাই (আলাদা query হিসেবে চালান):
-- select pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.notifications'::regclass and conname = 'notifications_type_check';
-- প্রত্যাশা: check (type in (..., 'mention')) — তালিকায় 'mention' থাকবে।
