-- ============================================================================
-- DigitalSheba Social — migration v41
-- বেনামে প্রশ্ন (NGL-ধাঁচে; batch-3 item 17, v8.24): যে কেউ — লগইন ছাড়াও —
-- #ask/<username> পেজে গিয়ে কারো কাছে বেনামে প্রশ্ন পাঠাতে পারে।
-- মালিক নিজের ইনবক্সে প্রশ্ন দেখে উত্তর দিলে সেটি Q&A কার্ড পোস্ট হয়ে
-- তার প্রোফাইল/ফিডে প্রকাশ পায়; প্রশ্ন মুছতেও পারে। Settings-এ বন্ধ
-- করা যায় (profiles.ask_enabled)।
-- anon_questions টেবিলে প্রশ্নকারী কে, তা কোথাও থাকে না — পুরোপুরি বেনামে।
-- নতুন কিছু: profiles.ask_enabled + anon_questions টেবিল + posts-এ
-- anon_question_id + SECURITY DEFINER answer_anon_question ফাংশন।
-- উত্তর শুধু ফাংশনেই হয় (ক্লায়েন্ট সরাসরি anon_questions আপডেট করতে
-- পারে না — কোনো update পলিসি নেই), তাই প্রশ্নের লেখা কেউ বদলাতে পারে
-- না, আর উত্তর দেওয়ার সঙ্গে পোস্ট তৈরি একই লেনদেনে হয়।
-- anon INSERT পলিসিই ask_enabled + দৈর্ঘ্য (১–৫০০ অক্ষর) সার্ভারে বাঁধে।
-- রান: Supabase SQL editor (project digitalsheba-social) → Run।
-- ============================================================================

-- ১) Settings টগলের ফ্ল্যাগ — ডিফল্ট চালু (NGL-ধাঁচে)
alter table public.profiles
  add column if not exists ask_enabled boolean not null default true;

-- ২) anon_questions টেবিল
create table if not exists public.anon_questions (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.profiles (id) on delete cascade,
  question text not null
    check (char_length(btrim(question)) between 1 and 500),
  answer text,
  answered_at timestamptz,
  post_id uuid references public.posts (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_anon_questions_target
  on public.anon_questions (target_id, created_at desc);

alter table public.anon_questions enable row level security;

-- ৩) RLS: পড়া — শুধু মালিক (যার কাছে প্রশ্ন) বা অ্যাডমিন
drop policy if exists anon_questions_select_owner on public.anon_questions;
create policy anon_questions_select_owner on public.anon_questions
  for select using (
    target_id = auth.uid()
    or public.is_admin(auth.uid())
  );

-- ৪) RLS: পাঠানো — যে কেউ (anon + লগইন-করা), তবে সার্ভার-যাচাইসহ:
--    মালিকের ask_enabled চালু থাকতে হবে, প্রশ্ন ১–৫০০ অক্ষর, আর
--    answer/answered_at/post_id খালি থাকতে হবে (উত্তরসহ পাঠানো যাবে না)।
drop policy if exists anon_questions_insert_anyone on public.anon_questions;
create policy anon_questions_insert_anyone on public.anon_questions
  for insert with check (
    exists (
      select 1 from public.profiles p
      where p.id = target_id and p.ask_enabled
    )
    and char_length(btrim(question)) between 1 and 500
    and answer is null
    and answered_at is null
    and post_id is null
  );

-- ৫) RLS: মোছা — শুধু মালিক বা অ্যাডমিন (উত্তর দেওয়া প্রশ্ন মুছলেও
--    পোস্ট থাকে — posts.anon_question_id-র FK set null নয়, উল্টো:
--    anon_questions.post_id on delete set null, তাই পোস্ট মুছলে প্রশ্নের
--    post_id খালি হয়; প্রশ্ন মুছলে পোস্টটি সাধারণ পোস্ট হয়েই থাকে)।
drop policy if exists anon_questions_delete_owner on public.anon_questions;
create policy anon_questions_delete_owner on public.anon_questions
  for delete using (
    target_id = auth.uid()
    or public.is_admin(auth.uid())
  );
-- ইচ্ছে করেই কোনো update পলিসি নেই — উত্তর শুধু নিচের RPC-তেই হয়।

-- ৬) posts-এ Q&A লিংক — উত্তর পোস্টটি কোন প্রশ্নের, তা কার্ডে দেখাতে
alter table public.posts
  add column if not exists anon_question_id uuid
    references public.anon_questions (id) on delete set null;
create index if not exists idx_posts_anon_question
  on public.posts (anon_question_id);

-- ৭) answer_anon_question(p_question_id, p_answer): মালিকের উত্তর।
--    ফেরত: {ok: true, post_id} বা {ok: false, error: '...'}।
--    উত্তর ১–১০০০ অক্ষর; একই প্রশ্নে দুবার উত্তর হয় না; পোস্ট তৈরি +
--    প্রশ্নে উত্তর বসানো একই লেনদেনে হয়।
create or replace function public.answer_anon_question(p_question_id uuid, p_answer text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_q public.anon_questions%rowtype;
  v_answer text;
  v_post_id uuid;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  v_answer := btrim(coalesce(p_answer, ''));
  if char_length(v_answer) < 1 or char_length(v_answer) > 1000 then
    return jsonb_build_object('ok', false, 'error', 'answer_length');
  end if;
  select * into v_q from public.anon_questions where id = p_question_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'question_not_found');
  end if;
  if v_q.target_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  if v_q.answer is not null then
    return jsonb_build_object('ok', false, 'error', 'already_answered');
  end if;
  insert into public.posts (user_id, content, visibility, anon_question_id)
    values (auth.uid(), v_answer, 'public', p_question_id)
    returning id into v_post_id;
  update public.anon_questions
    set answer = v_answer, answered_at = now(), post_id = v_post_id
    where id = p_question_id;
  return jsonb_build_object('ok', true, 'post_id', v_post_id);
end;
$$;
revoke all on function public.answer_anon_question(uuid, text) from public;
grant execute on function public.answer_anon_question(uuid, text) to authenticated;

-- ============================================================================
-- যাচাই (SQL editor-এ আলাদা করে চালাতে হবে; এখানে শুধু রেকর্ড):
--   select column_name, data_type from information_schema.columns
--     where table_schema='public' and table_name='profiles'
--       and column_name='ask_enabled';
--     -- প্রত্যাশা: ১ সারি, boolean
--   select column_name, data_type from information_schema.columns
--     where table_schema='public' and table_name='anon_questions';
--     -- প্রত্যাশা: id, target_id, question, answer, answered_at,
--     --   post_id, created_at (৭টি)
--   select policyname from pg_policies
--     where schemaname='public' and tablename='anon_questions';
--     -- প্রত্যাশা: anon_questions_select_owner,
--     --   anon_questions_insert_anyone, anon_questions_delete_owner (৩টি)
--   select proname, prosecdef from pg_proc
--     where proname = 'answer_anon_question';
--     -- প্রত্যাশা: ১টি, prosecdef true
--   select has_function_privilege('authenticated',
--     'public.answer_anon_question(uuid, text)', 'execute');
--     -- প্রত্যাশা: true
--   select column_name from information_schema.columns
--     where table_schema='public' and table_name='posts'
--       and column_name='anon_question_id';
--     -- প্রত্যাশা: ১ সারি
-- ============================================================================
