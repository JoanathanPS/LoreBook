-- Migration 0031: hour-based exam plan.
--
-- study_availability: one row per student, how many hours they can study and
--   when (weekday vs weekend), blocked days, session length, time zone, and a
--   private token for the calendar feed (.ics subscribe URL).
-- courses.exam_time: the exam's start time, next to exam_date.
-- plan_sessions: each study session the student finished or skipped, with
--   mastery before/after, so the plan can rebalance and show "what improved".
-- exam_results: marks entered after the exam.
-- Safe to re-run.

create table if not exists public.study_availability (
  user_id uuid primary key references auth.users (id) on delete cascade,
  weekday_minutes int not null default 120 check (weekday_minutes between 0 and 960),
  weekend_minutes int not null default 240 check (weekend_minutes between 0 and 960),
  weekday_start time not null default '18:00',
  weekend_start time not null default '10:00',
  session_minutes int not null default 45 check (session_minutes between 15 and 120),
  break_minutes int not null default 10 check (break_minutes between 0 and 60),
  blocked_dates date[] not null default '{}',
  time_zone text not null default 'Asia/Kolkata',
  calendar_token uuid not null default gen_random_uuid() unique,
  updated_at timestamptz not null default now()
);

alter table public.study_availability enable row level security;
drop policy if exists "study_availability_owner_all" on public.study_availability;
create policy "study_availability_owner_all" on public.study_availability
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table public.courses add column if not exists exam_time time;

create table if not exists public.plan_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  concept_id uuid references public.concepts (id) on delete set null,
  label text not null,
  day date not null,
  minutes int not null default 0 check (minutes between 0 and 600),
  outcome text not null check (outcome in ('good', 'ok', 'hard', 'skipped')),
  mastery_before numeric,
  mastery_after numeric,
  created_at timestamptz not null default now()
);

create index if not exists plan_sessions_user_day_idx on public.plan_sessions (user_id, day desc);

alter table public.plan_sessions enable row level security;
drop policy if exists "plan_sessions_owner_all" on public.plan_sessions;
create policy "plan_sessions_owner_all" on public.plan_sessions
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id and public.is_course_participant(course_id, auth.uid()));

create table if not exists public.exam_results (
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  exam_date date not null,
  marks numeric check (marks >= 0),
  out_of numeric check (out_of > 0),
  felt text check (felt in ('easy', 'ok', 'hard')),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  primary key (user_id, course_id, exam_date)
);

alter table public.exam_results enable row level security;
drop policy if exists "exam_results_owner_all" on public.exam_results;
create policy "exam_results_owner_all" on public.exam_results
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id and public.is_course_participant(course_id, auth.uid()));

notify pgrst, 'reload schema';
