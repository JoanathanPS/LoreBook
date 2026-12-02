-- Migration 0034: examiner profile ("professor model") + answer-writing coach.
--
-- One row per course: what LoreBook learned about the examiner from the
-- course's past papers (repeated units, question styles, mark split, marking
-- habits). Shared by everyone in the course, like the course's sources.
-- paper_ids records which papers it was built from, so a new paper makes it
-- stale and it rebuilds.
-- Safe to re-run.

create table if not exists public.examiner_profiles (
  course_id uuid primary key references public.courses (id) on delete cascade,
  profile jsonb not null,
  paper_ids uuid[] not null default '{}',
  built_by uuid references auth.users (id) on delete set null,
  built_at timestamptz not null default now()
);

alter table public.examiner_profiles enable row level security;

drop policy if exists "examiner_profiles_participant_select" on public.examiner_profiles;
create policy "examiner_profiles_participant_select" on public.examiner_profiles
  for select using (public.is_course_participant(course_id, auth.uid()));

drop policy if exists "examiner_profiles_participant_insert" on public.examiner_profiles;
create policy "examiner_profiles_participant_insert" on public.examiner_profiles
  for insert with check (public.is_course_participant(course_id, auth.uid()) and built_by = auth.uid());

drop policy if exists "examiner_profiles_participant_update" on public.examiner_profiles;
create policy "examiner_profiles_participant_update" on public.examiner_profiles
  for update using (public.is_course_participant(course_id, auth.uid()))
  with check (public.is_course_participant(course_id, auth.uid()) and built_by = auth.uid());

-- Answer-writing coach: how the photo-graded answer was laid out
-- (definition, diagram, points, example, conclusion) against the shape a
-- 2/5/10-mark answer should have.
alter table public.grading_attempts add column if not exists structure jsonb;

notify pgrst, 'reload schema';
