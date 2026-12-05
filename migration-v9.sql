-- ============================================================================
-- DigitalSheba Social — migration v9
-- গ্রুপে অ্যাডমিনের বন্ধু যোগ করা (Add members): গ্রুপের অ্যাডমিন যেন অন্য
-- ব্যবহারকারীকে group_members-এ insert করতে পারে। এখনকার পলিসি
-- "group_members_insert_own" শুধু নিজের (auth.uid() = user_id) insert-ই
-- অনুমোদন করে, তাই অ্যাডমিনের add ব্যর্থ হতো (RLS violation)।
-- পরিবর্তন: পলিসি প্রতিস্থাপন — নিজের insert অথবা সেই গ্রুপের অ্যাডমিনের insert।
-- কোনো ডেটা বদলায় না, কোনো টেবিল/কলাম drop/rename হয় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

drop policy if exists "group_members_insert_own" on public.group_members;

create policy "group_members_insert_own_or_admin" on public.group_members
  for insert with check (
    auth.uid() = user_id
    or exists (
      select 1 from public.group_members gm
      where gm.group_id = group_members.group_id
        and gm.user_id = auth.uid()
        and gm.role = 'admin'
    )
  );

-- যাচাই (আলাদা query হিসেবে চালান):
-- select policyname, cmd from pg_policies
--   where tablename = 'group_members' and policyname = 'group_members_insert_own_or_admin';
