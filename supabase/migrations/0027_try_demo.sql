-- Migration 0027: the signed-out "Try it" demo.
--
-- One sample course (owned by a dedicated demo account) that visitors can
-- explore without signing in, with 2 live questions per visitor per day and
-- a site-wide daily cap. Everything here is reachable only by the service
-- role (the app's server), never directly by browsers.
-- Safe to re-run.

create table if not exists public.demo_settings (
  id boolean primary key default true check (id),
  course_id uuid references public.courses (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  samples jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.demo_usage (
  id bigint generated always as identity primary key,
  visitor text not null,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists demo_usage_visitor_idx on public.demo_usage (visitor, created_at desc);
create index if not exists demo_usage_ip_idx on public.demo_usage (ip_hash, created_at desc);
create index if not exists demo_usage_created_idx on public.demo_usage (created_at desc);

-- RLS on with no policies: browsers (anon/authenticated) can't touch these.
alter table public.demo_settings enable row level security;
alter table public.demo_usage enable row level security;

/**
 * Atomically spends one demo question. Returns the questions left for this
 * visitor today (0 or more), -1 when the visitor is out, -2 when the site-wide
 * daily cap is reached. A visitor is matched by cookie OR hashed IP, so
 * clearing cookies doesn't reset the limit.
 */
create or replace function public.consume_demo_question(
  p_visitor text,
  p_ip_hash text,
  p_per_visitor int default 2,
  p_daily_cap int default 300
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  used int;
  total int;
begin
  perform pg_advisory_xact_lock(hashtext('demo_usage'));

  select count(*) into total
  from public.demo_usage
  where created_at > now() - interval '1 day';
  if total >= p_daily_cap then
    return -2;
  end if;

  select count(*) into used
  from public.demo_usage
  where created_at > now() - interval '1 day'
    and (visitor = p_visitor or ip_hash = p_ip_hash);
  if used >= p_per_visitor then
    return -1;
  end if;

  insert into public.demo_usage (visitor, ip_hash) values (p_visitor, p_ip_hash);
  return p_per_visitor - used - 1;
end;
$$;

/** How many demo questions this visitor has left today, without spending one. */
create or replace function public.demo_questions_left(
  p_visitor text,
  p_ip_hash text,
  p_per_visitor int default 2
)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, p_per_visitor - count(*))::int
  from public.demo_usage
  where created_at > now() - interval '1 day'
    and (visitor = p_visitor or ip_hash = p_ip_hash);
$$;

/** Vector search over the demo course only (the normal search needs a signed-in member). */
create or replace function public.match_demo_chunks(
  query_embedding vector(768),
  match_count int default 8
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  page_ref int,
  timestamp_ref numeric,
  document_title text,
  similarity float
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.document_id, c.content, c.page_ref, c.timestamp_ref, d.title,
         1 - (c.embedding <=> query_embedding) as similarity
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where d.course_id = (select course_id from public.demo_settings where id)
    and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit greatest(least(match_count, 12), 1);
$$;

revoke execute on function public.consume_demo_question(text, text, int, int) from public, anon, authenticated;
revoke execute on function public.demo_questions_left(text, text, int) from public, anon, authenticated;
revoke execute on function public.match_demo_chunks(vector, int) from public, anon, authenticated;
grant execute on function public.consume_demo_question(text, text, int, int) to service_role;
grant execute on function public.demo_questions_left(text, text, int) to service_role;
grant execute on function public.match_demo_chunks(vector, int) to service_role;

notify pgrst, 'reload schema';
