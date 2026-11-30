-- Migration 0021: shared course lore (docs/REVIVAL_PLAN.md, Phase 5).
--
-- A course's documents are shared with its group: the course owner plus the
-- members who joined through an invite (accept_course_invite, 0020). Never
-- public. Everyone in the group can read every document, its chunks and its
-- stored file; only the uploader can change or delete a document.
--
-- What this changes
--   * documents: the old FOR ALL owner policy is split into per-command
--     policies. Insert requires being in the course and storing the file in
--     your own storage folder. Update/delete stay uploader-only.
--   * document_chunks: read-only for clients. Chunks are written only by the
--     ingest worker (service role), so nobody can plant text in a document
--     that classmates will retrieve.
--   * documents.content_sha256 and status='ready' can only be set by the
--     worker (trigger). Course-wide dedupe copies chunks between members'
--     documents by hash, so the hash has to be trustworthy.
--   * storage: group members can read the file behind a course document
--     (signed URLs on /document/[id]).
--   * match_document_chunks: retrieval spans every document in the course
--     the caller can access, returns uploader_id, and folds identical copies
--     of the same file into one hit.
--   * get_my_course_contributors(): display names of fellow group members,
--     for "added by" labels. Never returns emails.
--
-- Run once in the Supabase SQL editor after 0001-0020. Safe to re-run.

-- ------------------------------------------------------------- helpers
-- is_course_owner / is_course_member (0009) and is_course_participant (0010)
-- are SECURITY DEFINER, so policies that call them never re-enter RLS on
-- courses or course_members. That is what fixed the 42P17 recursion in 0009,
-- and every policy below keeps to the same pattern.

-- Defined in 0010, but some databases never ran 0010, so (re)create it here.
-- Owner or member of the course; SECURITY DEFINER so policies using it never
-- re-enter RLS on courses/course_members.
create or replace function public.is_course_participant(cid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_course_owner(cid, uid) or public.is_course_member(cid, uid);
$$;

-- Can the caller read this storage object as a course document?
-- The object must sit in the uploader's own folder ("<uploader>/<doc>/<file>"),
-- so a document row can't be pointed at somebody else's file to unlock it.
create or replace function public.can_read_course_document_object(object_name text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.documents d
     where d.storage_path = object_name
       and split_part(object_name, '/', 1) = d.user_id::text
       and public.is_course_participant(d.course_id, auth.uid())
  );
$$;

revoke all on function public.can_read_course_document_object(text) from public, anon;
grant execute on function public.can_read_course_document_object(text) to authenticated;

-- ------------------------------------------------------------- indexes
-- Storage policy lookup by object name.
create index if not exists documents_storage_path_idx
  on public.documents (storage_path)
  where storage_path is not null;

-- Course-wide dedupe: "is there a ready copy of this file in this course?"
create index if not exists documents_course_sha256_ready_idx
  on public.documents (course_id, content_sha256)
  where content_sha256 is not null and status = 'ready';

-- Membership lookups by user (get_my_course_contributors, "my courses").
create index if not exists course_members_user_id_idx
  on public.course_members (user_id);

-- ----------------------------------------------------------- documents
drop policy if exists "documents_owner_all" on public.documents;

-- The uploader always sees their own rows, even after leaving the course.
drop policy if exists "documents_uploader_select" on public.documents;
create policy "documents_uploader_select" on public.documents
  for select
  using (auth.uid() = user_id);

-- Owner + members see every document in the course.
drop policy if exists "documents_member_select" on public.documents;
create policy "documents_member_select" on public.documents
  for select
  using (public.is_course_participant(documents.course_id, auth.uid()));

-- Upload only into a course you belong to, as yourself, with the file in
-- your own storage folder. Before this, anyone could insert a row into any
-- course id, which would now put it in front of that course's members.
drop policy if exists "documents_uploader_insert" on public.documents;
create policy "documents_uploader_insert" on public.documents
  for insert
  with check (
    auth.uid() = user_id
    and public.is_course_participant(course_id, auth.uid())
    and (storage_path is null or split_part(storage_path, '/', 1) = auth.uid()::text)
  );

drop policy if exists "documents_uploader_update" on public.documents;
create policy "documents_uploader_update" on public.documents
  for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and public.is_course_participant(course_id, auth.uid())
    and (storage_path is null or split_part(storage_path, '/', 1) = auth.uid()::text)
  );

drop policy if exists "documents_uploader_delete" on public.documents;
create policy "documents_uploader_delete" on public.documents
  for delete
  using (auth.uid() = user_id);

-- Worker-owned columns. Clients (anon/authenticated JWTs) cannot set the
-- content hash or mark a document ready; the service-role worker and the SQL
-- editor can. enqueue_ingest_job (0018) runs as the user but only moves a
-- document to 'processing', which stays allowed.
create or replace function public.guard_document_worker_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.content_sha256 := null;
    new.status := 'uploaded';
    return new;
  end if;

  if new.content_sha256 is distinct from old.content_sha256 then
    raise exception 'content_sha256 is set by the ingest worker only' using errcode = '42501';
  end if;
  if new.status = 'ready' and old.status is distinct from 'ready' then
    raise exception 'Only the ingest worker can mark a document ready' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists documents_guard_worker_columns on public.documents;
create trigger documents_guard_worker_columns
  before insert or update on public.documents
  for each row execute function public.guard_document_worker_columns();

-- ------------------------------------------------------ document_chunks
-- Reads only. The worker writes with the service role, which bypasses RLS;
-- deleting a document still removes its chunks through the FK cascade.
drop policy if exists "document_chunks_owner_all" on public.document_chunks;

drop policy if exists "document_chunks_uploader_select" on public.document_chunks;
create policy "document_chunks_uploader_select" on public.document_chunks
  for select
  using (auth.uid() = user_id);

drop policy if exists "document_chunks_member_select" on public.document_chunks;
create policy "document_chunks_member_select" on public.document_chunks
  for select
  using (
    exists (
      select 1 from public.documents d
      where d.id = document_chunks.document_id
        and public.is_course_participant(d.course_id, auth.uid())
    )
  );

-- -------------------------------------------------------------- storage
-- Adds read access; the owner-folder policy from 0001 still governs writes,
-- so members can open a classmate's file but never replace or delete it.
drop policy if exists "documents_bucket_course_select" on storage.objects;
create policy "documents_bucket_course_select" on storage.objects
  for select
  using (bucket_id = 'documents' and public.can_read_course_document_object(name));

-- ------------------------------------------------------------ retrieval
-- The return type gains uploader_id, so the function is dropped and
-- recreated (CREATE OR REPLACE can't change a return type). Parameter names
-- are unchanged. vector(768) and vector(1024) are the same type in a
-- signature, so this also removes any leftover 1024-dim definition.
--
-- SECURITY DEFINER with an explicit access check instead of per-row RLS:
-- the caller's access to the course is checked once, and the HNSW index is
-- not slowed by a policy function on every candidate row. Access rule:
-- group members see every document in the course; a former member still
-- sees the documents they uploaded themselves; anyone else gets nothing.
--
-- Identical files uploaded by several members (same content_sha256) carry
-- identical chunks, so each passage is returned once, preferring the
-- caller's own copy, then the oldest.
drop function if exists public.match_document_chunks(vector, uuid, int);

create function public.match_document_chunks(
  query_embedding vector(768),
  match_course_id uuid,
  match_count int default 8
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
    select auth.uid() as uid,
           public.is_course_participant(match_course_id, auth.uid()) as in_course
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

revoke all on function public.match_document_chunks(vector, uuid, int) from public, anon;
grant execute on function public.match_document_chunks(vector, uuid, int) to authenticated, service_role;

-- -------------------------------------------------------- contributors
-- (course_id, user_id, display_name) for every course the caller is in:
-- the owner and each member. Display name comes from the auth profile
-- (full_name / name metadata), else the part of the email before '@'.
-- Emails themselves are never returned, and nothing comes back for courses
-- the caller isn't part of.
create or replace function public.get_my_course_contributors()
returns table (course_id uuid, user_id uuid, display_name text)
language sql
security definer
set search_path = public
stable
as $$
  with my_courses as (
    select c.id from public.courses c where c.user_id = auth.uid()
    union
    select m.course_id from public.course_members m where m.user_id = auth.uid()
  ),
  people as (
    select c.id as course_id, c.user_id
      from public.courses c
      join my_courses mc on mc.id = c.id
    union
    select m.course_id, m.user_id
      from public.course_members m
      join my_courses mc on mc.id = m.course_id
  )
  select
    p.course_id,
    p.user_id,
    left(
      coalesce(
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(u.email, '@', 1), ''),
        'A classmate'
      ),
      60
    ) as display_name
  from people p
  join auth.users u on u.id = p.user_id;
$$;

revoke all on function public.get_my_course_contributors() from public, anon;
grant execute on function public.get_my_course_contributors() to authenticated;

-- PostgREST caches function signatures; pick up the new return type.
notify pgrst, 'reload schema';

-- ------------------------------------------------------- access matrix
-- Expected results, for checking in the SQL editor. Impersonate a user with:
--
--   begin;
--   set local role authenticated;
--   set local request.jwt.claims = '{"sub":"<user uuid>","role":"authenticated"}';
--   ... queries ...
--   rollback;
--
-- Setup: course C owned by O; M joined C through an invite; X is in neither.
-- dO is O's PDF in C, dM is M's PDF in C (same bytes as dO).
--
--   query                                                  O      M      X
--   select ... from documents where course_id = C          dO,dM  dO,dM  none
--   select count(*) from document_chunks of dM             >0     >0     0
--   update documents set title = 't' where id = dM         0 rows 1 row  0 rows
--   delete from documents where id = dO                    1 row  0 rows 0 rows
--   insert documents (course_id = C, user_id = self,
--     storage_path = '<self>/...')                         ok     ok     RLS error
--   insert documents (... storage_path = '<O>/...') as M   -      RLS error
--   insert into document_chunks (...)                      RLS error for everyone
--   update documents set content_sha256 = 'x' (own doc)    42501  42501  -
--   update documents set status = 'ready' (own doc)        42501  42501  -
--   storage createSignedUrl('<M>/dM/file.pdf')             ok     ok     denied
--   storage remove('<M>/dM/file.pdf')                      denied ok     denied
--   rpc match_document_chunks(q, C, 8)                     dO+dM passages, each
--                                                          passage once      none
--   rpc get_my_course_contributors()                       rows for C (O, M) for
--                                                          O and M; nothing for X
--
-- If M leaves C (deletes their course_members row): M still sees dM and its
-- chunks (uploader policies), match_document_chunks(q, C) returns only dM's
-- passages for M, and M can no longer read dO or its file.
