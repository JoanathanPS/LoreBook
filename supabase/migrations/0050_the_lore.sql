-- Migration 0050: The Lore tab (docs/LORE_ROADMAP.md, "The Lore").
--
-- A lore group is one course code at one college: everyone whose course is
-- linked to the CS3491 syllabus (0033) and whose profile says the same
-- college (0032, compared lower-case). Groups are computed by the server;
-- every table here is server-only (RLS on, no client policies), and pages
-- read through the service role after checking the caller's groups.
--
--   lore_shares        seniors' lore: a document someone shared with their
--                      group (past papers by default, notes when they opt in)
--   lore_votes         one upvote per person per share
--   lore_doubts        a question posted to the group; the AI answers first
--   lore_doubt_replies classmates verify the AI answer, correct it, or answer
--   lore_drops         one daily question per course code (shared by colleges)
--   lore_drop_answers  who answered which day's drop (the drop streak)
--
-- Karma (karma_of, 0040) gains: +15 per doubt reply that verifies or
-- corrects an answer, +5 per upvote on your shares.
--
-- Run once in the Supabase SQL editor after 0001-0041. Safe to re-run.

create table if not exists public.lore_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  college_key text not null,
  document_id uuid not null references public.documents (id) on delete cascade,
  kind text not null check (kind in ('past_paper', 'notes')),
  title text not null,
  created_at timestamptz not null default now(),
  unique (document_id, college_key)
);
create index if not exists lore_shares_group_idx on public.lore_shares (code, college_key, created_at desc);

create table if not exists public.lore_votes (
  share_id uuid not null references public.lore_shares (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (share_id, user_id)
);

create table if not exists public.lore_doubts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  college_key text not null,
  question text not null check (char_length(question) between 5 and 1000),
  ai_answer text,
  status text not null default 'open' check (status in ('open', 'verified', 'corrected')),
  created_at timestamptz not null default now()
);
create index if not exists lore_doubts_group_idx on public.lore_doubts (code, college_key, created_at desc);

create table if not exists public.lore_doubt_replies (
  id uuid primary key default gen_random_uuid(),
  doubt_id uuid not null references public.lore_doubts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('verify', 'correct', 'answer')),
  body text check (char_length(body) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists lore_doubt_replies_doubt_idx on public.lore_doubt_replies (doubt_id, created_at);
-- One "verified" per person per doubt.
create unique index if not exists lore_doubt_replies_one_verify
  on public.lore_doubt_replies (doubt_id, user_id) where kind = 'verify';

create table if not exists public.lore_drops (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  day date not null,
  topic text not null,
  question text not null,
  options jsonb not null,
  answer_index int not null,
  explanation text not null default '',
  created_at timestamptz not null default now(),
  unique (code, day)
);

create table if not exists public.lore_drop_answers (
  drop_id uuid not null references public.lore_drops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  choice int not null,
  correct boolean not null,
  created_at timestamptz not null default now(),
  primary key (drop_id, user_id)
);
create index if not exists lore_drop_answers_user_idx on public.lore_drop_answers (user_id, day desc);

alter table public.lore_shares enable row level security;
alter table public.lore_votes enable row level security;
alter table public.lore_doubts enable row level security;
alter table public.lore_doubt_replies enable row level security;
alter table public.lore_drops enable row level security;
alter table public.lore_drop_answers enable row level security;

revoke all on public.lore_shares, public.lore_votes, public.lore_doubts, public.lore_doubt_replies,
  public.lore_drops, public.lore_drop_answers from anon, authenticated;

-- Karma: 0040's terms plus lore contributions.
create or replace function public.karma_of(p_user uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.xp + 25 * s.longest_streak from public.streaks s where s.user_id = p_user), 0)
       + 100 * (select count(*)::int from public.referrals r where r.referrer = p_user)
       + 15 * (select count(*)::int from public.lore_doubt_replies d
                where d.user_id = p_user and d.kind in ('verify', 'correct'))
       + 5 * (select count(*)::int from public.lore_votes v
                join public.lore_shares s on s.id = v.share_id
               where s.user_id = p_user and v.user_id <> p_user);
$$;

revoke all on function public.karma_of(uuid) from public, anon, authenticated;
