-- Migration 0029: a guest who already has a LoreBook account keeps their score.
--
-- "Sign up to keep your score" fails when the email is already registered.
-- Instead the guest (anonymous user) asks for a one-time claim token, signs
-- in to their real account, and redeems it there: their live_players rows
-- move to the real account. Nothing is deleted; the empty anonymous user
-- is left behind.
--
-- Safe to re-run.

create table if not exists public.live_claims (
  token text primary key,
  anon_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.live_claims enable row level security;
-- No policies: only the functions below touch it.

-- Called by the guest, before signing in.
create or replace function public.create_live_claim()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if auth.uid() is null or not public.is_anonymous_user() then
    raise exception 'Only guest players can do this.';
  end if;
  delete from live_claims where anon_user_id = auth.uid() or created_at < now() - interval '1 day';
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into live_claims (token, anon_user_id) values (v_token, auth.uid());
  return v_token;
end;
$$;

-- Called by the real account after signing in. Returns how many games moved.
create or replace function public.claim_live_guest(p_token text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_anon uuid;
  v_moved int;
begin
  if auth.uid() is null or public.is_anonymous_user() then
    raise exception 'Sign in to your account first.';
  end if;
  delete from live_claims
  where token = p_token and created_at > now() - interval '1 day'
  returning anon_user_id into v_anon;
  if v_anon is null then
    return 0;
  end if;
  if v_anon = auth.uid() then
    return 0;
  end if;
  -- A game this account already played in keeps its own row.
  update live_players p set user_id = auth.uid()
  where p.user_id = v_anon
    and not exists (select 1 from live_players o where o.game_id = p.game_id and o.user_id = auth.uid());
  get diagnostics v_moved = row_count;
  return v_moved;
end;
$$;

revoke execute on function public.create_live_claim() from public, anon;
revoke execute on function public.claim_live_guest(text) from public, anon;
grant execute on function public.create_live_claim() to authenticated;
grant execute on function public.claim_live_guest(text) to authenticated;

notify pgrst, 'reload schema';
