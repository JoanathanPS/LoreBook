-- 0041: voice tutor (session C).
--
--   * voice_sessions: one row per voice call, for the per-user daily limit
--     and for linking the saved transcript (a chat thread).
--   * match_document_chunks_for_user: the same course retrieval as
--     match_document_chunks (0021), but for a given user instead of
--     auth.uid(). The voice agent runs outside the browser, so it searches
--     through a Vercel route that has already verified a signed session key.
--     Only service_role may call it.
--
-- Safe to re-run.

create table if not exists public.voice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  mode text not null default 'tutor',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  seconds int,
  thread_id uuid references public.chat_threads (id) on delete set null
);

create index if not exists voice_sessions_user_started_idx
  on public.voice_sessions (user_id, started_at desc);

alter table public.voice_sessions enable row level security;

drop policy if exists "voice_sessions: read own" on public.voice_sessions;
create policy "voice_sessions: read own" on public.voice_sessions
  for select to authenticated using (user_id = auth.uid());
-- No insert/update policies: rows are written by the server (service role).

drop function if exists public.match_document_chunks_for_user(vector, uuid, uuid, int);

create function public.match_document_chunks_for_user(
  query_embedding vector(768),
  match_course_id uuid,
  match_user_id uuid,
  match_count int default 6
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  page_ref int,
  timestamp_ref numeric,
  document_title text,
  uploader_id uuid,
  similarity float
)
language sql
stable
security definer
set search_path = public
as $$
  with caller as (
    select match_user_id as uid,
           public.is_course_participant(match_course_id, match_user_id) as in_course
  ),
  candidates as (
    select
      c.id,
      c.document_id,
      c.content,
      c.page_ref,
      c.timestamp_ref,
      d.title as document_title,
      d.user_id as uploader_id,
      c.chunk_index,
      coalesce(d.content_sha256, d.id::text) as file_key,
      (d.user_id = caller.uid) as is_mine,
      d.created_at as document_created_at,
      c.embedding <=> query_embedding as distance
    from public.document_chunks c
    join public.documents d on d.id = c.document_id
    cross join caller
    where caller.uid is not null
      and d.course_id = match_course_id
      and c.embedding is not null
      and (caller.in_course or d.user_id = caller.uid)
    order by c.embedding <=> query_embedding
    limit greatest(match_count, 1) * 4
  ),
  unique_passages as (
    select distinct on (file_key, chunk_index) *
    from candidates
    order by file_key, chunk_index, is_mine desc, document_created_at asc
  )
  select
    id,
    document_id,
    content,
    page_ref,
    timestamp_ref,
    document_title,
    uploader_id,
    1 - distance as similarity
  from unique_passages
  order by distance
  limit match_count;
$$;

revoke all on function public.match_document_chunks_for_user(vector, uuid, uuid, int)
  from public, anon, authenticated;
grant execute on function public.match_document_chunks_for_user(vector, uuid, uuid, int)
  to service_role;
