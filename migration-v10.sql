-- ============================================================================
-- DigitalSheba Social — migration v10
-- গ্রুপ থেকে অ্যাডমিনের সদস্য অপসারণ (Remove member): গ্রুপের অ্যাডমিন যেন
-- অন্য সদস্যকে group_members থেকে delete করতে পারে। এখনকার পলিসি
-- "group_members_delete_own" শুধু নিজের (auth.uid() = user_id) delete-ই
-- অনুমোদন করে, তাই অ্যাডমিনের remove ব্যর্থ হতো (RLS violation)।
-- পরিবর্তন: পলিসি প্রতিস্থাপন — নিজের delete অথবা সেই গ্রুপের অ্যাডমিনের delete।
-- কোনো ডেটা বদলায় না, কোনো টেবিল/কলাম drop/rename হয় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

drop policy if exists "group_members_delete_own" on public.group_members;

create policy "group_members_delete_own_or_admin" on public.group_members
  for delete using (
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
--   where tablename = 'group_members' and policyname = 'group_members_delete_own_or_admin';
