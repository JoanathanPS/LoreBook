-- 0060: Teacher view (session F, docs/LORE_ROADMAP.md §7).
--
-- A class is a course the teacher owns with class mode on. Students join by
-- a short code (link / QR), optionally picking their name from a class list,
-- and become ordinary course members: they see the teacher's sources.
--
--   * classes: one row per class course; the join code.
--   * class_roster: the class list (name, roll number) and who claimed which name.
--   * class_assignments: a quiz, viva or flashcards with a due date.
--   * grading_attempts: + source ('photo' | 'mock'), teacher override columns.
--   * viva_turns: + teacher note / time (teacher_score already exists, 0042).
--   * flashcard_reviews: who reviewed which card when ("reviewed N cards since assigned").
--
-- The dashboard reads classmates' rows with the service role on the server,
-- after checking the caller owns the class. Teachers see class work only:
-- scores, mastery, activity and graded answers in the class course. Never chat
-- text, never other courses. Safe to re-run.

-- ------------------------------------------------------------------ classes
create table if not exists public.classes (
  course_id uuid primary key references public.courses (id) on delete cascade,
  teacher_id uuid not null references auth.users (id) on delete cascade,
  join_code text not null unique check (join_code ~ '^[A-Z2-9]{6}$'),
  roster_required boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists classes_teacher_idx on public.classes (teacher_id);

create table if not exists public.class_roster (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.classes (course_id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  roll_no text check (char_length(roll_no) <= 30),
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists class_roster_name_idx on public.class_roster (course_id, lower(name));
create unique index if not exists class_roster_user_idx on public.class_roster (course_id, user_id) where user_id is not null;

create table if not exists public.class_assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.classes (course_id) on delete cascade,
  teacher_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('quiz', 'viva', 'flashcards')),
  title text not null check (char_length(title) between 1 and 120),
  artifact_id uuid references public.study_artifacts (id) on delete set null,
  focus text check (char_length(focus) <= 200),
  min_cards int not null default 10 check (min_cards between 1 and 200),
  due_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists class_assignments_course_idx on public.class_assignments (course_id, created_at desc);

alter table public.classes enable row level security;
alter table public.class_roster enable row level security;
alter table public.class_assignments enable row level security;

-- Participants (teacher + members) can see the class row and its assignments.
drop policy if exists "classes: participants read" on public.classes;
create policy "classes: participants read" on public.classes
  for select to authenticated using (public.is_course_participant(course_id, (select auth.uid())));

drop policy if exists "class_assignments: participants read" on public.class_assignments;
create policy "class_assignments: participants read" on public.class_assignments
  for select to authenticated using (public.is_course_participant(course_id, (select auth.uid())));

-- The class list is the teacher's; a student sees only their own entry.
drop policy if exists "class_roster: teacher or self read" on public.class_roster;
create policy "class_roster: teacher or self read" on public.class_roster
  for select to authenticated using (
    user_id = (select auth.uid()) or public.is_course_owner(course_id, (select auth.uid()))
  );

-- All writes go through the server (service role) after ownership checks.
revoke insert, update, delete on public.classes, public.class_roster, public.class_assignments from anon, authenticated;

-- ------------------------------------------------------------ overrides
alter table public.grading_attempts
  add column if not exists source text not null default 'photo' check (source in ('photo', 'mock')),
  add column if not exists teacher_marks numeric check (teacher_marks >= 0),
  add column if not exists teacher_id uuid references auth.users (id) on delete set null,
  add column if not exists teacher_note text check (char_length(teacher_note) <= 500),
  add column if not exists teacher_at timestamptz;

alter table public.viva_turns
  add column if not exists teacher_note text check (char_length(teacher_note) <= 500),
  add column if not exists teacher_at timestamptz;

-- Per-student review log. Cards in a shared deck are one row for everyone,
-- so the card itself can't say who reviewed it.
create table if not exists public.flashcard_reviews (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  card_id uuid not null references public.flashcards (id) on delete cascade,
  deck_id uuid not null references public.study_artifacts (id) on delete cascade,
  grade int, -- 0 again, 1 hard, 2 good, 3 easy
  reviewed_at timestamptz not null default now()
);
create index if not exists flashcard_reviews_user_idx on public.flashcard_reviews (user_id, deck_id, reviewed_at desc);
alter table public.flashcard_reviews enable row level security;
drop policy if exists "flashcard_reviews: own read" on public.flashcard_reviews;
create policy "flashcard_reviews: own read" on public.flashcard_reviews
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "flashcard_reviews: own insert" on public.flashcard_reviews;
create policy "flashcard_reviews: own insert" on public.flashcard_reviews
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ join
-- What a join code opens, for someone who is not in the class yet.
create or replace function public.class_preview(p_code text)
returns table (course_id uuid, course_name text, teacher_name text, status text, roster jsonb)
language sql
security definer
set search_path = public
stable
as $$
  select
    c.course_id,
    co.name,
    coalesce(p.display_name, 'Your teacher'),
    case
      when c.teacher_id = auth.uid() then 'owner'
      when public.is_course_member(c.course_id, auth.uid()) then 'member'
      else 'ok'
    end,
    case when c.roster_required then coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
      from public.class_roster r where r.course_id = c.course_id and r.user_id is null
    ), '[]'::jsonb) else null end
  from public.classes c
  join public.courses co on co.id = c.course_id
  left join public.profiles p on p.user_id = c.teacher_id
  where c.join_code = upper(trim(p_code));
$$;

create or replace function public.join_class(p_code text, p_roster_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cls public.classes%rowtype;
  claimed int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into cls from public.classes where join_code = upper(trim(p_code));
  if not found then
    raise exception 'That class code is not valid. Check it with your teacher.' using errcode = 'P0002';
  end if;
  if cls.teacher_id = uid or public.is_course_member(cls.course_id, uid) then
    return cls.course_id;
  end if;

  if cls.roster_required then
    if p_roster_id is null then
      raise exception 'Pick your name from the class list.' using errcode = '22023';
    end if;
    update public.class_roster set user_id = uid
      where id = p_roster_id and course_id = cls.course_id and user_id is null;
    get diagnostics claimed = row_count;
    if claimed = 0 then
      raise exception 'Someone has already joined with that name. Tell your teacher.' using errcode = '22023';
    end if;
  end if;

  insert into public.course_members (course_id, user_id)
  values (cls.course_id, uid)
  on conflict (course_id, user_id) do nothing;
  return cls.course_id;
end;
$$;

revoke all on function public.class_preview(text) from public;
revoke all on function public.join_class(text, uuid) from public;
grant execute on function public.class_preview(text) to authenticated;
grant execute on function public.join_class(text, uuid) to authenticated;

notify pgrst, 'reload schema';
