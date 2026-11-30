-- Phase 5: answer-photo grading + exam-week mode.
-- Run after 0001-0021. Safe to re-run.

-- ------------------------------------------------------------ exam-week mode
alter table public.courses
  add column if not exists exam_date date;

-- --------------------------------------------------------- answer grading
-- One row per graded handwritten answer. The photo itself is not stored:
-- only the transcript and the marking that came back.
create table if not exists public.grading_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  source_document_id uuid references public.documents (id) on delete set null,
  question text not null,
  answer_transcript text not null,
  awarded_marks numeric not null check (awarded_marks >= 0),
  max_marks numeric not null check (max_marks > 0),
  summary text not null default '',
  -- [{ step, verdict, marksAwarded, marksAvailable, explanation,
  --    citation: { chunkId, documentId, documentTitle, pageRef, timestampRef } | null }]
  feedback jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists grading_attempts_user_course_idx
  on public.grading_attempts (user_id, course_id, created_at desc);

alter table public.grading_attempts enable row level security;

drop policy if exists "grading_attempts_owner_all" on public.grading_attempts;
create policy "grading_attempts_owner_all" on public.grading_attempts
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
