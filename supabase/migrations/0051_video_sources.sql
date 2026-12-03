-- Video and audio sources: YouTube links, long uploads cut into parts in the
-- browser, direct media URLs and lecture recordings.
--
-- source_kind        where the media came from (null = an ordinary uploaded file)
-- source_url         the link, for youtube/url sources (they have no storage_path)
-- duration_s         media length, checked against the per-source cap
-- media_parts        [{ "path": storage path, "offset": seconds }] for parted media
-- transcribe_cursor  next part (or 10-minute window, for url) to transcribe

alter table public.documents
  add column if not exists source_kind text
    check (source_kind in ('youtube', 'upload', 'url', 'recording')),
  add column if not exists source_url text check (char_length(source_url) <= 2000),
  add column if not exists duration_s integer check (duration_s >= 0),
  add column if not exists media_parts jsonb,
  add column if not exists transcribe_cursor integer not null default 0;

-- The routes register the row as the user (RLS checks course membership) and
-- then fill these columns with the service role; the worker owns the cursor.
create or replace function public.guard_document_media_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.source_kind := null;
    new.source_url := null;
    new.duration_s := null;
    new.media_parts := null;
    new.transcribe_cursor := 0;
    return new;
  end if;

  if new.source_kind is distinct from old.source_kind
    or new.source_url is distinct from old.source_url
    or new.duration_s is distinct from old.duration_s
    or new.media_parts is distinct from old.media_parts
    or new.transcribe_cursor is distinct from old.transcribe_cursor then
    raise exception 'Media source columns are set by the server only' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists documents_guard_media_columns on public.documents;
create trigger documents_guard_media_columns
  before insert or update on public.documents
  for each row execute function public.guard_document_media_columns();
