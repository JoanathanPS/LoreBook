-- Migration 0025: separate chat threads per course.
--
-- Until now every course had one endless chat per user. A thread groups
-- messages so a student can keep several conversations per course, like
-- chat history in ChatGPT or Gemini. Threads are private to their owner.
--
-- Existing history moves into one "Earlier chat" thread per (course, user).
-- Safe to re-run.

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title text not null default 'New chat',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_threads_user_recent_idx
  on public.chat_threads (user_id, updated_at desc);
create index if not exists chat_threads_course_user_idx
  on public.chat_threads (course_id, user_id, updated_at desc);

alter table public.chat_threads enable row level security;

drop policy if exists "chat_threads_owner_select" on public.chat_threads;
create policy "chat_threads_owner_select" on public.chat_threads
  for select using ((select auth.uid()) = user_id);

-- A thread can only be opened on a course the user can read.
drop policy if exists "chat_threads_owner_insert" on public.chat_threads;
create policy "chat_threads_owner_insert" on public.chat_threads
  for insert with check (
    (select auth.uid()) = user_id
    and public.is_course_participant(course_id, (select auth.uid()))
  );

drop policy if exists "chat_threads_owner_update" on public.chat_threads;
create policy "chat_threads_owner_update" on public.chat_threads
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "chat_threads_owner_delete" on public.chat_threads;
create policy "chat_threads_owner_delete" on public.chat_threads
  for delete using ((select auth.uid()) = user_id);

alter table public.chat_messages
  add column if not exists thread_id uuid references public.chat_threads (id) on delete cascade;

create index if not exists chat_messages_thread_idx
  on public.chat_messages (thread_id, created_at);

-- Backfill: one "Earlier chat" thread per (course, user) with loose messages.
with owners as (
  select course_id, user_id, min(created_at) as first_at, max(created_at) as last_at
  from public.chat_messages
  where thread_id is null
  group by course_id, user_id
),
made as (
  insert into public.chat_threads (course_id, user_id, title, created_at, updated_at)
  select course_id, user_id, 'Earlier chat', first_at, last_at from owners
  returning id, course_id, user_id
)
update public.chat_messages m
set thread_id = made.id
from made
where m.thread_id is null
  and m.course_id = made.course_id
  and m.user_id = made.user_id;

-- Bump a thread to the top of the history whenever a message lands in it.
create or replace function public.touch_chat_thread()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.thread_id is not null then
    update public.chat_threads set updated_at = now() where id = new.thread_id;
  end if;
  return new;
end;
$$;

drop trigger if exists chat_messages_touch_thread on public.chat_messages;
create trigger chat_messages_touch_thread
  after insert on public.chat_messages
  for each row execute function public.touch_chat_thread();

revoke execute on function public.touch_chat_thread() from public, anon, authenticated;

notify pgrst, 'reload schema';
