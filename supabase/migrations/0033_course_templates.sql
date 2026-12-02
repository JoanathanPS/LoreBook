-- Migration 0033: syllabus-first courses (docs/LORE_ROADMAP.md §8).
--
-- A course template is the official syllabus for one course code under one
-- university regulation, e.g. "Anna University · R2021 · CS3491". It holds
-- the units and topics, hours per unit, textbooks and the exam pattern
-- (Part A 10 x 2, Part B 5 x 13, ...). Built once, shared by every student on
-- that code, so a course works before anyone uploads a PDF.
--
-- Where templates come from
--   * the admin imports an official syllabus PDF (status 'approved'), or
--   * a student uploads their syllabus: it becomes a 'draft' for that code,
--     linked to their own course straight away, and shared with everyone
--     once the admin approves it.
-- Writes go through the server (service role) only: no client write policy.
--
-- courses gain template_id (which syllabus) and college (for The Lore,
-- later: same code + same college share a feed).
--
-- Run once in the Supabase SQL editor after 0001-0032. Safe to re-run.

create table if not exists public.course_templates (
  id uuid primary key default gen_random_uuid(),
  university text not null,
  regulation text not null default '',
  code text not null,
  title text not null,
  department text,
  semester int,
  credits numeric,
  -- [{ "no": 1, "title": "...", "hours": 9, "topics": ["...", "..."] }]
  units jsonb not null default '[]'::jsonb,
  -- { "durationHours": 3, "totalMarks": 100,
  --   "parts": [{ "name": "Part A", "questions": 10, "marks": 2, "choice": "all" }, ...] }
  exam_pattern jsonb,
  -- ["Author, Title, Publisher, Year", ...]
  textbooks jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  origin text not null default 'student' check (origin in ('official', 'student')),
  created_by uuid references auth.users (id) on delete set null,
  source_document_id uuid references public.documents (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One approved template per university + regulation + code. Drafts can pile
-- up (several students may upload the same syllabus) until one is approved.
create unique index if not exists course_templates_approved_key
  on public.course_templates (lower(university), lower(regulation), upper(code))
  where status = 'approved';

create index if not exists course_templates_code_idx
  on public.course_templates (upper(code));

alter table public.course_templates enable row level security;

-- Approved templates are readable by any signed-in user; a draft only by the
-- student who made it. No insert/update/delete policies: server only.
drop policy if exists "course_templates_read" on public.course_templates;
create policy "course_templates_read" on public.course_templates
  for select
  to authenticated
  using (status = 'approved' or created_by = auth.uid());

revoke insert, update, delete on public.course_templates from anon, authenticated;

alter table public.courses
  add column if not exists template_id uuid references public.course_templates (id) on delete set null,
  add column if not exists college text;

create index if not exists courses_template_id_idx
  on public.courses (template_id)
  where template_id is not null;
