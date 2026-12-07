-- ============================================================================
-- DigitalSheba Social — migration v31
-- গ্রুপ চ্যাট অ্যাডমিন নিয়ন্ত্রণ (batch-3 item 6, v8.13): নাম বদলানো +
-- অ্যাডমিন করা/সরানো। আগের অবস্থা (v17): গ্রুপ তৈরি, সদস্য যোগ/সরানো,
-- সদস্য তালিকা দেখা ও গ্রুপ ছাড়া ছিল — কিন্তু নাম বদলানোর কোনো উপায়
-- ছিল না (conversations_update_creator শুধু নির্মাতাকে update দিত) এবং
-- দ্বিতীয় অ্যাডমিন বানানোর উপায় ছিল না।
-- ১) conversations_update_admin: অ্যাডমিন সদস্যও গ্রুপের নাম বদলাতে পারে।
-- ২) conversation_members_update_creator_admin: নির্মাতা/অ্যাডমিন অন্য
--    সদস্যের ভূমিকা (role) বদলাতে পারে — অ্যাডমিন করা/সরানো।
-- ৩) conversation_members_role_guard ট্রিগার: update_own পলিসি দিয়ে
--    নিজের সারি বদলানো যায় বলে কেউ নিজেকে অ্যাডমিন করতে পারত — এখন
--    ভূমিকা বদলাতে পারে শুধু নির্মাতা বা অ্যাডমিন; নির্মাতার নিজের
--    অ্যাডমিন ভূমিকা কখনো বদলানো যায় না (নির্মাতা চিরকাল অ্যাডমিন)।
-- শুধু যোগ-ধর্মী (additive): কোনো পুরনো পলিসি/টেবিল/ডেটা বদলায় না —
-- দুটো নতুন পলিসি + একটা ট্রিগার। last_read_at আপডেটে ভূমিকা বদলায়
-- না, তাই ট্রিগার সেখানে বাধা দেয় না।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) অ্যাডমিনরাও গ্রুপের নাম বদলাতে পারে
create policy "conversations_update_admin" on public.conversations for update
  using (exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = conversations.id
      and cm.user_id = auth.uid() and cm.role = 'admin'
  ))
  with check (exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = conversations.id
      and cm.user_id = auth.uid() and cm.role = 'admin'
  ));

-- ২) নির্মাতা/অ্যাডমিন সদস্যের ভূমিকা বদলাতে পারে
create policy "conversation_members_update_creator_admin" on public.conversation_members for update
  using (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or exists (select 1 from public.conversation_members cm
               where cm.conversation_id = conversation_members.conversation_id
                 and cm.user_id = auth.uid() and cm.role = 'admin')
  )
  with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or exists (select 1 from public.conversation_members cm
               where cm.conversation_id = conversation_members.conversation_id
                 and cm.user_id = auth.uid() and cm.role = 'admin')
  );

-- ৩) ভূমিকা-রক্ষী: নিজেকে অ্যাডমিন করা বা নির্মাতার ভূমিকা বদলানো আটকায়
create or replace function public.conversation_members_role_guard()
returns trigger language plpgsql security definer as $$
begin
  if new.role is distinct from old.role then
    if old.user_id = (select c.created_by from public.conversations c
                      where c.id = old.conversation_id) then
      raise exception 'the group creator always stays admin';
    end if;
    if exists (select 1 from public.conversations c
               where c.id = old.conversation_id and c.created_by = auth.uid())
       or exists (select 1 from public.conversation_members cm
                  where cm.conversation_id = old.conversation_id
                    and cm.user_id = auth.uid() and cm.role = 'admin') then
      return new;
    end if;
    raise exception 'only the group creator or an admin can change member roles';
  end if;
  return new;
end;
$$;
drop trigger if exists conversation_members_role_guard_trg on public.conversation_members;
create trigger conversation_members_role_guard_trg
  before update of role on public.conversation_members
  for each row execute function public.conversation_members_role_guard();

-- যাচাই (আলাদা query হিসেবে চালান — pg_policies-এর কলাম policyname):
-- select tablename, count(*) from pg_policies where tablename in ('conversations', 'conversation_members') group by tablename;
-- প্রত্যাশা: conversations 6 (select/insert/update_creator/update_admin/delete_creator/delete_admin), conversation_members 5 (select/insert/update_own/update_creator_admin/delete_self_creator_admin)।
-- select policyname from pg_policies where tablename in ('conversations', 'conversation_members') and policyname like '%update%';
-- প্রত্যাশা: conversations_update_creator, conversations_update_admin, conversation_members_update_own, conversation_members_update_creator_admin।
-- select proname, prosecdef from pg_proc where proname = 'conversation_members_role_guard';
-- প্রত্যাশা: ১ সারি, prosecdef true।
-- select tgname from pg_trigger where tgname = 'conversation_members_role_guard_trg';
-- প্রত্যাশা: ১ সারি।
