-- 0023_usage_quotas.sql
-- Per-user rate limits for the routes that spend shared AI quota
-- (chat, generations, uploads, grading). Safe to re-run.
--
-- usage_events holds one row per counted action. Users can read their own
-- rows; nothing else is writable directly. The only way to add a row is
-- consume_quota(), which counts and inserts under a per-user, per-kind lock
-- so two parallel requests can't both slip in under the limit.

create table if not exists public.usage_events (
  id bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (char_length(kind) between 1 and 40),
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_kind_created_idx
  on public.usage_events (user_id, kind, created_at desc);

alter table public.usage_events enable row level security;

drop policy if exists "usage_events_select_own" on public.usage_events;
create policy "usage_events_select_own" on public.usage_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- No insert/update/delete policies on purpose: writes go through consume_quota.
revoke insert, update, delete on public.usage_events from anon, authenticated;

create or replace function public.consume_quota(
  p_kind text,
  p_limit int,
  p_window interval
)
returns table (allowed boolean, remaining int, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count int;
  v_oldest timestamptz;
  v_frees_at timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_kind is null or char_length(p_kind) not between 1 and 40
     or p_limit is null or p_limit < 1
     or p_window is null or p_window <= interval '0'
     or p_window > interval '31 days' then
    raise exception 'invalid quota arguments' using errcode = '22023';
  end if;

  -- Serialize concurrent calls for this user and kind until commit.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_kind, 0));

  -- Housekeeping: drop this user's rows of this kind that no window can need.
  delete from public.usage_events
   where user_id = v_uid
     and kind = p_kind
     and created_at < now() - greatest(p_window, interval '1 day') * 2;

  select count(*), min(created_at)
    into v_count, v_oldest
    from public.usage_events
   where user_id = v_uid
     and kind = p_kind
     and created_at > now() - p_window;

  if v_count >= p_limit then
    -- A slot frees when the event that pushes the count to the limit ages out.
    select created_at + p_window
      into v_frees_at
      from public.usage_events
     where user_id = v_uid
       and kind = p_kind
       and created_at > now() - p_window
     order by created_at asc
     offset (v_count - p_limit)
     limit 1;
    return query select false, 0, coalesce(v_frees_at, now() + p_window);
    return;
  end if;

  insert into public.usage_events (user_id, kind) values (v_uid, p_kind);

  return query select true, p_limit - v_count - 1, coalesce(v_oldest, now()) + p_window;
end;
$$;

revoke all on function public.consume_quota(text, int, interval) from public, anon;
grant execute on function public.consume_quota(text, int, interval) to authenticated;
