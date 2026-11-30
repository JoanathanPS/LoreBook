-- Migration 0026: columns the Line map stores on concepts.
--
-- 0016 (concept mind map) added these but never ran on production, so the
-- map had nowhere to save. Level 1 = station, level 2 = stop;
-- underlying_data.kind marks map topics apart from ingestion tags.
-- Safe to re-run.

alter table public.concepts
  add column if not exists parent_id uuid references public.concepts (id) on delete cascade,
  add column if not exists description text,
  add column if not exists level int not null default 1,
  add column if not exists underlying_data jsonb;

create index if not exists concepts_course_user_idx on public.concepts (course_id, user_id);
create index if not exists concepts_parent_idx on public.concepts (parent_id);

notify pgrst, 'reload schema';
