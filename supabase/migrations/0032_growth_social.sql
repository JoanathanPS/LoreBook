-- 0032_growth_social.sql
-- Profiles (username, college, visibility), friends, referrals, and a
-- referral quota bonus (+50% on consume_quota while active). Safe to re-run
-- (re-run once after 2026-12-02: claim_referral now accepts a pending request).
--
-- Profiles are readable only by their owner. Other people see a profile only
-- through the RPCs below, which respect `visibility`:
--   private  -> friends see username only, no streak / studying
--   friends  -> accepted friends see streak + what you're studying
--   public   -> same as friends for now (public profile page comes later)

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create or replace function public.gen_referral_code()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  v_alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_code text;
  i int;
begin
  loop
    v_code := '';
    for i in 1..7 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where referral_code = v_code);
  end loop;
  return v_code;
end;
$$;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text unique
    check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text check (char_length(display_name) <= 40),
  college text check (char_length(college) between 2 and 80),
  visibility text not null default 'friends'
    check (visibility in ('private', 'friends', 'public')),
  referral_code text not null unique,
  quota_bonus_until timestamptz,
  badges text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists profiles_college_idx on public.profiles (lower(college));

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Users may only edit these columns; badges, bonus and code are server-set.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (username, display_name, college, visibility) on public.profiles to authenticated;

-- Creates the caller's profile if missing and returns it.
create or replace function public.ensure_profile()
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.profiles;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select * into v_row from public.profiles where user_id = v_uid;
  if found then
    return v_row;
  end if;
  insert into public.profiles (user_id, referral_code)
  values (v_uid, public.gen_referral_code())
  on conflict (user_id) do nothing;
  select * into v_row from public.profiles where user_id = v_uid;
  return v_row;
end;
$$;

-- College names others already typed, for autocomplete.
create or replace function public.college_suggestions(p_query text)
returns table (college text, members int)
language sql
stable
security definer
set search_path = public
as $$
  select min(p.college) as college, count(*)::int as members
    from public.profiles p
   where p.college is not null
     and char_length(coalesce(p_query, '')) between 1 and 80
     and p.college ilike '%' || replace(replace(p_query, '%', ''), '_', '\_') || '%'
   group by lower(p.college)
   order by count(*) desc, min(p.college)
   limit 8;
$$;

-- Public bits of a profile, for the /f/<username> add-friend page.
create or replace function public.profile_card(p_username text)
returns table (username text, display_name text, college text)
language sql
stable
security definer
set search_path = public
as $$
  select p.username, p.display_name,
         case when p.visibility = 'private' then null else p.college end
    from public.profiles p
   where p.username = lower(trim(p_username));
$$;

-- ---------------------------------------------------------------------------
-- friendships
-- ---------------------------------------------------------------------------

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references auth.users (id) on delete cascade,
  addressee uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester <> addressee)
);

create unique index if not exists friendships_pair_uidx
  on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index if not exists friendships_addressee_idx on public.friendships (addressee);

alter table public.friendships enable row level security;

drop policy if exists "friendships_select_own" on public.friendships;
create policy "friendships_select_own" on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (requester, addressee));

revoke insert, update, delete on public.friendships from anon, authenticated;

-- Send a request by username. If they already asked you, this accepts it.
-- Returns 'requested' | 'accepted' | 'already_friends' | 'already_requested'.
create or replace function public.friend_request(p_username text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
  v_row public.friendships;
  v_pending int;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select user_id into v_target from public.profiles where username = lower(trim(p_username));
  if v_target is null then
    raise exception 'No one has that username.' using errcode = 'P0002';
  end if;
  if v_target = v_uid then
    raise exception 'That''s you.' using errcode = '22023';
  end if;

  select * into v_row from public.friendships
   where least(requester, addressee) = least(v_uid, v_target)
     and greatest(requester, addressee) = greatest(v_uid, v_target);

  if found then
    if v_row.status = 'accepted' then
      return 'already_friends';
    elsif v_row.requester = v_uid then
      return 'already_requested';
    else
      update public.friendships set status = 'accepted', responded_at = now() where id = v_row.id;
      return 'accepted';
    end if;
  end if;

  select count(*) into v_pending from public.friendships
   where requester = v_uid and status = 'pending';
  if v_pending >= 50 then
    raise exception 'Too many pending requests. Wait for some to answer.' using errcode = '54000';
  end if;

  insert into public.friendships (requester, addressee) values (v_uid, v_target);
  return 'requested';
end;
$$;

-- Accept or decline an incoming request (decline deletes it).
create or replace function public.friend_respond(p_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_accept then
    update public.friendships set status = 'accepted', responded_at = now()
     where id = p_id and addressee = v_uid and status = 'pending';
  else
    delete from public.friendships
     where id = p_id and addressee = v_uid and status = 'pending';
  end if;
end;
$$;

-- Unfriend, or cancel a request you sent.
create or replace function public.friend_remove(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.friendships
   where id = p_id and auth.uid() in (requester, addressee);
$$;

-- Everything the Friends card needs in one call.
-- kind: 'friend' | 'incoming' | 'outgoing'. Streak and studying are null
-- unless it's an accepted friend whose visibility isn't 'private'.
create or replace function public.friends_overview()
returns table (
  id uuid,
  kind text,
  other_id uuid,
  username text,
  display_name text,
  college text,
  current_streak int,
  studying text,
  since timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select f.*,
           case when f.requester = auth.uid() then f.addressee else f.requester end as other
      from public.friendships f
     where auth.uid() in (f.requester, f.addressee)
  )
  select m.id,
         case when m.status = 'accepted' then 'friend'
              when m.addressee = auth.uid() then 'incoming'
              else 'outgoing' end,
         m.other,
         p.username,
         p.display_name,
         case when coalesce(p.visibility, 'friends') = 'private' then null else p.college end,
         case when m.status = 'accepted' and coalesce(p.visibility, 'friends') <> 'private'
              then coalesce(s.current_streak, 0) end,
         case when m.status = 'accepted' and coalesce(p.visibility, 'friends') <> 'private'
              then (select c.name
                      from public.chat_threads t
                      join public.courses c on c.id = t.course_id
                     where t.user_id = m.other
                       and t.updated_at > now() - interval '7 days'
                     order by t.updated_at desc
                     limit 1) end,
         coalesce(m.responded_at, m.created_at)
    from mine m
    left join public.profiles p on p.user_id = m.other
    left join public.streaks s on s.user_id = m.other
   order by (m.status = 'accepted'), coalesce(m.responded_at, m.created_at) desc;
$$;

-- ---------------------------------------------------------------------------
-- referrals
-- ---------------------------------------------------------------------------

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer uuid not null references auth.users (id) on delete cascade,
  referee uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (referrer <> referee)
);

create index if not exists referrals_referrer_idx on public.referrals (referrer);

alter table public.referrals enable row level security;

drop policy if exists "referrals_select_own" on public.referrals;
create policy "referrals_select_own" on public.referrals
  for select to authenticated
  using ((select auth.uid()) in (referrer, referee));

revoke insert, update, delete on public.referrals from anon, authenticated;

-- Claim an invite code. Only for accounts under 7 days old, once per account.
-- Both people get +30 days of bonus quota (capped at 180 days ahead) and a
-- badge; the two of them also become friends.
-- Returns 'claimed' | 'already_claimed' | 'too_old' | 'invalid'.
create or replace function public.claim_referral(p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_created timestamptz;
  v_referrer uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  perform public.ensure_profile();

  if exists (select 1 from public.referrals where referee = v_uid) then
    return 'already_claimed';
  end if;

  select created_at into v_created from auth.users where id = v_uid;
  if v_created < now() - interval '7 days' then
    return 'too_old';
  end if;

  select user_id into v_referrer from public.profiles
   where referral_code = lower(trim(p_code));
  if v_referrer is null or v_referrer = v_uid then
    return 'invalid';
  end if;

  insert into public.referrals (referrer, referee, rewarded_at)
  values (v_referrer, v_uid, now())
  on conflict (referee) do nothing;
  if not found then
    return 'already_claimed';
  end if;

  update public.profiles
     set quota_bonus_until = least(
           greatest(coalesce(quota_bonus_until, now()), now()) + interval '30 days',
           now() + interval '180 days'),
         badges = case
           when user_id = v_referrer and not ('inviter' = any(badges)) then array_append(badges, 'inviter')
           when user_id = v_uid and not ('invited' = any(badges)) then array_append(badges, 'invited')
           else badges end
   where user_id in (v_referrer, v_uid);

  insert into public.friendships (requester, addressee, status, responded_at)
  values (v_referrer, v_uid, 'accepted', now())
  on conflict (least(requester, addressee), greatest(requester, addressee))
  do update set status = 'accepted', responded_at = coalesce(public.friendships.responded_at, now());

  return 'claimed';
end;
$$;

-- ---------------------------------------------------------------------------
-- consume_quota: +50% while the caller's referral bonus is active.
-- Same signature and behaviour as 0023 otherwise.
-- ---------------------------------------------------------------------------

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
  v_limit int := p_limit;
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

  if exists (select 1 from public.profiles
              where user_id = v_uid and quota_bonus_until > now()) then
    v_limit := ceil(p_limit * 1.5)::int;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_kind, 0));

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

  if v_count >= v_limit then
    select created_at + p_window
      into v_frees_at
      from public.usage_events
     where user_id = v_uid
       and kind = p_kind
       and created_at > now() - p_window
     order by created_at asc
     offset (v_count - v_limit)
     limit 1;
    return query select false, 0, coalesce(v_frees_at, now() + p_window);
    return;
  end if;

  insert into public.usage_events (user_id, kind) values (v_uid, p_kind);

  return query select true, v_limit - v_count - 1, coalesce(v_oldest, now()) + p_window;
end;
$$;

-- ---------------------------------------------------------------------------
-- grants
-- ---------------------------------------------------------------------------

revoke all on function public.gen_referral_code() from public, anon, authenticated;
revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.college_suggestions(text) from public, anon;
revoke all on function public.profile_card(text) from public;
revoke all on function public.friend_request(text) from public, anon;
revoke all on function public.friend_respond(uuid, boolean) from public, anon;
revoke all on function public.friend_remove(uuid) from public, anon;
revoke all on function public.friends_overview() from public, anon;
revoke all on function public.claim_referral(text) from public, anon;
revoke all on function public.consume_quota(text, int, interval) from public, anon;

grant execute on function public.ensure_profile() to authenticated;
grant execute on function public.college_suggestions(text) to authenticated;
grant execute on function public.profile_card(text) to anon, authenticated;
grant execute on function public.friend_request(text) to authenticated;
grant execute on function public.friend_respond(uuid, boolean) to authenticated;
grant execute on function public.friend_remove(uuid) to authenticated;
grant execute on function public.friends_overview() to authenticated;
grant execute on function public.claim_referral(text) to authenticated;
grant execute on function public.consume_quota(text, int, interval) to authenticated;
