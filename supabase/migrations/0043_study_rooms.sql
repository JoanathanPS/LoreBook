-- 0043: Study rooms (session C).
--
-- A course is the "server": its owner and members (course_members) can join.
-- room_channels are the voice channels inside it. Calls run on LiveKit, one
-- LiveKit room per channel (`room-<channel id>`); who is talking right now
-- comes from LiveKit, not the database.
--
--   kind 'talk'  : open mics, screen share allowed (presenter mode)
--   kind 'focus' : silent co-study; mics start off, no screen share
--
-- Writes go through the server (service role) after an owner check.
-- Owners and members can read the channels. Safe to re-run.

create table if not exists public.room_channels (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null default 'talk' check (kind in ('talk', 'focus')),
  position int not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists room_channels_course_idx on public.room_channels (course_id, position);

alter table public.room_channels enable row level security;

drop policy if exists "room_channels: read in course" on public.room_channels;
create policy "room_channels: read in course" on public.room_channels
  for select to authenticated using (
    public.is_course_owner(course_id, auth.uid()) or public.is_course_member(course_id, auth.uid())
  );
