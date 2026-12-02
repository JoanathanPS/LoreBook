-- 0042: Viva mode (session C).
--
--   * viva_sessions: one spoken viva. Holds the setup (style, length, focus),
--     the question plan with rubrics drafted before the call, and the report
--     card written after it.
--   * viva_turns: every question the examiner asked (planned, probe or
--     harder follow-up), the student's answer as heard, the rubric grading,
--     and corrections: the student's "this was unfair" score and, later, a
--     teacher's override (the gold label for our own examiner model).
--   * consent_training: the student agreed that these turns may be used to
--     improve LoreBook's examiner. Only consented sessions go into training
--     exports; everything else is just the student's own report.
--
-- Rows are written by the server (service role) after checking ownership;
-- students can read their own. Safe to re-run.

create table if not exists public.viva_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  voice_session_id uuid references public.voice_sessions (id) on delete set null,
  style text not null check (style in ('friendly', 'strict', 'rapid')),
  minutes int not null check (minutes between 1 and 30),
  focus text,
  language text not null default 'auto',
  consent_training boolean not null default false,
  status text not null default 'planned' check (status in ('planned', 'live', 'done')),
  plan jsonb not null default '[]'::jsonb,
  report jsonb,
  score numeric,
  max_score numeric,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists viva_sessions_user_idx on public.viva_sessions (user_id, created_at desc);

create table if not exists public.viva_turns (
  id uuid primary key default gen_random_uuid(),
  viva_id uuid not null references public.viva_sessions (id) on delete cascade,
  seq int not null,
  plan_id text not null,
  kind text not null default 'main' check (kind in ('main', 'probe', 'harder')),
  question text not null,
  rubric jsonb not null default '[]'::jsonb,
  answer text not null default '',
  evaluation jsonb,
  score numeric,
  max_score numeric,
  user_score numeric,
  user_feedback text,
  teacher_score numeric,
  teacher_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists viva_turns_viva_idx on public.viva_turns (viva_id, seq);

alter table public.viva_sessions enable row level security;
alter table public.viva_turns enable row level security;

drop policy if exists "viva_sessions: read own" on public.viva_sessions;
create policy "viva_sessions: read own" on public.viva_sessions
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "viva_turns: read own" on public.viva_turns;
create policy "viva_turns: read own" on public.viva_turns
  for select to authenticated using (
    exists (select 1 from public.viva_sessions v where v.id = viva_id and v.user_id = auth.uid())
  );
