-- Device management: which devices are signed in, and signing one out.
--
-- Supabase keeps a session per sign-in, but its user_agent is often our
-- server's (sign-in runs in a server action), so the app records the
-- browser's own here, once per session.

create table if not exists public.user_devices (
  session_id uuid primary key references auth.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  user_agent text not null default '',
  last_seen timestamptz not null default now()
);
create index if not exists user_devices_user_idx on public.user_devices (user_id);

-- Only the functions below touch it.
alter table public.user_devices enable row level security;
revoke all on public.user_devices from anon, authenticated;

-- Notes that this device was used. False when this session was signed out
-- from another device: its access token still verifies until it expires.
create or replace function public.touch_device(p_user_agent text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if uid is null or sid is null then
    return true;
  end if;
  if not exists (
    select 1 from auth.sessions s
    where s.id = sid and s.user_id = uid and (s.not_after is null or s.not_after > now())
  ) then
    return false;
  end if;
  insert into public.user_devices as d (session_id, user_id, user_agent)
  values (sid, uid, left(coalesce(p_user_agent, ''), 400))
  on conflict (session_id) do update
    set user_agent = excluded.user_agent, last_seen = now()
    where d.last_seen < now() - interval '10 minutes' or d.user_agent <> excluded.user_agent;
  return true;
end;
$$;

create or replace function public.list_devices()
returns table (id uuid, user_agent text, signed_in timestamptz, last_seen timestamptz, is_current boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id,
    coalesce(nullif(d.user_agent, ''), s.user_agent, ''),
    s.created_at,
    greatest(d.last_seen, s.refreshed_at at time zone 'utc', s.created_at),
    s.id::text = coalesce(auth.jwt() ->> 'session_id', '')
  from auth.sessions s
  left join public.user_devices d on d.session_id = s.id
  where s.user_id = auth.uid()
    and (s.not_after is null or s.not_after > now())
  order by 5 desc, 4 desc
  limit 50;
$$;

-- Ends one of your own sessions by setting its end time, so its next token
-- refresh is refused.
create or replace function public.end_device(p_session uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ended int;
begin
  update auth.sessions
    set not_after = now()
    where id = p_session and user_id = auth.uid() and (not_after is null or not_after > now());
  get diagnostics ended = row_count;
  return ended > 0;
end;
$$;

revoke all on function public.touch_device(text) from public, anon;
revoke all on function public.list_devices() from public, anon;
revoke all on function public.end_device(uuid) from public, anon;
grant execute on function public.touch_device(text) to authenticated;
grant execute on function public.list_devices() to authenticated;
grant execute on function public.end_device(uuid) to authenticated;

notify pgrst, 'reload schema';
