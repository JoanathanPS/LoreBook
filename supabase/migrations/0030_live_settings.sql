-- Migration 0030: Live quiz game settings and time limits.
--
-- - Who can join: anyone with the PIN (guests), only LoreBook accounts, or
--   a class list of names the host pastes in.
-- - The host can lock joining.
-- - Shuffle: each phone gets the answers in its own order (and, self-paced,
--   the questions in its own order), so a neighbour's screen doesn't give
--   the answer away. Choices are translated back on the server.
-- - Auto-next: seconds the host screen waits on a reveal before moving on.
-- - AI explanation saved per question (host asks for it on the reveal).
-- - Every open game expires: live 3 hours after opening, self-paced at its
--   closing time (14 days at most). A cron job finishes expired games so
--   PINs free up and phones stop listening. Needs pg_cron (already on).
--
-- Run after 0028 and 0029. Safe to re-run.

alter table public.live_games
  add column if not exists join_policy text not null default 'anyone',
  add column if not exists roster text[],
  add column if not exists join_locked boolean not null default false,
  add column if not exists shuffle boolean not null default false,
  add column if not exists auto_advance int,
  add column if not exists expires_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'live_games_join_policy_check') then
    alter table public.live_games
      add constraint live_games_join_policy_check check (join_policy in ('anyone', 'accounts', 'roster'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_games_auto_advance_check') then
    alter table public.live_games
      add constraint live_games_auto_advance_check check (auto_advance is null or auto_advance between 3 and 60);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'live_games_roster_size_check') then
    alter table public.live_games
      add constraint live_games_roster_size_check check (roster is null or cardinality(roster) <= 300);
  end if;
end $$;

alter table public.live_questions add column if not exists ai_explanation text;

-- Games opened before this migration get an expiry too.
update public.live_games
set expires_at = case when mode = 'self' then opens_until + interval '5 minutes' else created_at + interval '3 hours' end
where expires_at is null and status in ('lobby', 'question', 'reveal');

-- A fixed shuffle of 0..n-1 for a seed (same seed, same order).
create or replace function public.live_perm(p_seed text, p_n int)
returns int[]
language sql
immutable
as $$
  select coalesce(array_agg(k order by md5(p_seed || ':' || k)), '{}')
  from generate_series(0, greatest(p_n, 0) - 1) k;
$$;

-- ---------------------------------------------------------------- open

create or replace function public.open_live_game(p_game_id uuid, p_mode text, p_opens_until timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  v_pin text;
  v_tries int := 0;
begin
  select * into g from live_games where id = p_game_id for update;
  if g.id is null or g.host_id is distinct from auth.uid() then
    raise exception 'Game not found.' using errcode = '42501';
  end if;
  if g.status <> 'draft' then
    raise exception 'This game is already open.';
  end if;
  if p_mode not in ('live', 'self') then
    raise exception 'Unknown mode.';
  end if;
  if not exists (select 1 from live_questions where game_id = p_game_id) then
    raise exception 'Add at least one question first.';
  end if;
  if p_mode = 'self' and (p_opens_until is null or p_opens_until <= now() + interval '1 minute') then
    raise exception 'Pick a closing time in the future.';
  end if;
  if p_mode = 'self' and p_opens_until > now() + interval '14 days' then
    raise exception 'A self-paced quiz can stay open for 14 days at most.';
  end if;
  if g.join_policy = 'roster' and coalesce(cardinality(g.roster), 0) = 0 then
    raise exception 'Add the names on your class list first.';
  end if;

  loop
    v_pin := (100000 + floor(random() * 900000))::int::text;
    exit when not exists (
      select 1 from live_games where pin = v_pin and status in ('lobby', 'question', 'reveal')
    );
    v_tries := v_tries + 1;
    if v_tries > 50 then
      raise exception 'Could not find a free PIN. Try again.';
    end if;
  end loop;

  update live_games
  set mode = p_mode,
      pin = v_pin,
      status = case when p_mode = 'self' then 'question' else 'lobby' end,
      opens_until = case when p_mode = 'self' then p_opens_until end,
      started_at = case when p_mode = 'self' then now() end,
      expires_at = case when p_mode = 'self' then p_opens_until + interval '5 minutes' else now() + interval '3 hours' end
  where id = p_game_id
  returning * into g;

  return to_jsonb(g) || jsonb_build_object('server_now', now());
end;
$$;

-- ---------------------------------------------------------------- host controls

create or replace function public.advance_live_game(p_game_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  v_count int;
begin
  select * into g from live_games where id = p_game_id for update;
  if g.id is null or g.host_id is distinct from auth.uid() then
    raise exception 'Game not found.' using errcode = '42501';
  end if;
  select count(*) into v_count from live_questions where game_id = p_game_id;

  if p_action <> 'end' and g.expires_at is not null and g.expires_at < now() then
    raise exception 'This game has expired. Duplicate it to play again.';
  end if;

  if p_action = 'start' then
    if g.mode <> 'live' or g.status <> 'lobby' then
      raise exception 'The game has already started.';
    end if;
    update live_games
    set status = 'question', current_index = 0, question_started_at = now(),
        paused_at = null, started_at = now()
    where id = p_game_id returning * into g;

  elsif p_action = 'reveal' then
    if g.status <> 'question' or g.mode <> 'live' then
      raise exception 'There is no question to reveal.';
    end if;
    update live_players p set streak = 0
    where p.game_id = p_game_id
      and not exists (select 1 from live_answers a where a.player_id = p.id and a.idx = g.current_index);
    update live_games set status = 'reveal', paused_at = null
    where id = p_game_id returning * into g;

  elsif p_action in ('next', 'skip') then
    if g.status not in ('question', 'reveal') or g.mode <> 'live' then
      raise exception 'The game is not running.';
    end if;
    if g.status = 'question' then
      update live_players p set streak = 0
      where p.game_id = p_game_id
        and not exists (select 1 from live_answers a where a.player_id = p.id and a.idx = g.current_index);
    end if;
    if g.current_index + 1 >= v_count then
      update live_games set status = 'finished', finished_at = now(), paused_at = null
      where id = p_game_id returning * into g;
    else
      update live_games
      set status = 'question', current_index = g.current_index + 1,
          question_started_at = now(), paused_at = null
      where id = p_game_id returning * into g;
    end if;

  elsif p_action = 'pause' then
    if g.status <> 'question' or g.paused_at is not null then
      raise exception 'Nothing to pause.';
    end if;
    update live_games set paused_at = now() where id = p_game_id returning * into g;

  elsif p_action = 'resume' then
    if g.paused_at is null then
      raise exception 'The game is not paused.';
    end if;
    update live_games
    set question_started_at = question_started_at + (now() - paused_at), paused_at = null
    where id = p_game_id returning * into g;

  elsif p_action = 'end' then
    if g.status = 'draft' then
      raise exception 'This game has not been opened.';
    end if;
    if g.status <> 'finished' then
      update live_games set status = 'finished', finished_at = now(), paused_at = null
      where id = p_game_id returning * into g;
    end if;

  else
    raise exception 'Unknown action %.', p_action;
  end if;

  return to_jsonb(g) || jsonb_build_object('server_now', now(), 'question_count', v_count);
end;
$$;

-- ---------------------------------------------------------------- join

create or replace function public.join_live_game(p_pin text, p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_nick text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
  v_listed text;
  g live_games;
  p live_players;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if (select count(*) from live_join_attempts
      where user_id = v_uid and at > now() - interval '1 minute') >= 10 then
    raise exception 'Too many tries. Wait a minute and try again.';
  end if;
  insert into live_join_attempts (user_id) values (v_uid);
  delete from live_join_attempts where user_id = v_uid and at < now() - interval '1 hour';

  select * into g from live_games
  where pin = btrim(coalesce(p_pin, '')) and status in ('lobby', 'question', 'reveal')
  limit 1;
  if g.id is null or (g.expires_at is not null and g.expires_at < now()) then
    raise exception 'No open game has that PIN. Check the number on the screen.';
  end if;
  if g.mode = 'self' and g.opens_until <= now() then
    raise exception 'This quiz has closed.';
  end if;

  select * into p from live_players where game_id = g.id and user_id = v_uid;
  if found then
    if p.kicked then
      raise exception 'The host removed you from this game.';
    end if;
    return jsonb_build_object('game_id', g.id, 'player_id', p.id, 'mode', g.mode, 'nickname', p.nickname);
  end if;

  if g.join_locked then
    raise exception 'The host has closed joining for this game.';
  end if;
  if g.join_policy = 'accounts' and public.is_anonymous_user() then
    raise exception 'This game is for LoreBook accounts only. Sign in, then join again.';
  end if;

  if g.join_policy = 'roster' then
    select r into v_listed from unnest(g.roster) r where lower(btrim(r)) = lower(v_nick) limit 1;
    if v_listed is null then
      raise exception 'That name is not on the class list. Type it as your teacher wrote it.';
    end if;
    v_nick := left(btrim(v_listed), 20);
  else
    if char_length(v_nick) < 1 or char_length(v_nick) > 20 then
      raise exception 'Pick a nickname of 1 to 20 characters.';
    end if;
    if public.live_nickname_blocked(v_nick) then
      raise exception 'Pick a different nickname.';
    end if;
  end if;

  if (select count(*) from live_players where game_id = g.id) >= 200 then
    raise exception 'This game is full.';
  end if;

  begin
    insert into live_players (game_id, user_id, nickname)
    values (g.id, v_uid, v_nick)
    returning * into p;
  exception when unique_violation then
    if g.join_policy = 'roster' then
      raise exception 'Someone has already joined as %. Tell your teacher.', v_nick;
    end if;
    raise exception 'Someone already has that nickname. Pick another.';
  end;

  return jsonb_build_object('game_id', g.id, 'player_id', p.id, 'mode', g.mode, 'nickname', p.nickname);
end;
$$;

-- ---------------------------------------------------------------- player state

create or replace function public.get_live_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  p live_players;
  q live_questions;
  a live_answers;
  v_count int;
  v_idx int;
  v_pos int;
  v_rank int;
  v_players int;
  v_closed boolean;
  v_perm int[];
  v_choices jsonb;
  v_question jsonb;
  v_reveal jsonb;
  v_top jsonb;
begin
  select * into p from live_players where game_id = p_game_id and user_id = auth.uid();
  if not found then
    raise exception 'You are not in this game.' using errcode = '42501';
  end if;
  if p.kicked then
    return jsonb_build_object('kicked', true);
  end if;
  select * into g from live_games where id = p_game_id;
  select count(*) into v_count from live_questions where game_id = p_game_id;

  v_closed := g.status = 'finished'
    or (g.expires_at is not null and g.expires_at < now())
    or (g.mode = 'self' and g.opens_until + interval '5 minutes' < now());

  if g.mode = 'live' and g.status in ('question', 'reveal') and not v_closed then
    v_idx := g.current_index;
    v_pos := g.current_index;
  elsif g.mode = 'self' and not v_closed and p.self_index < v_count then
    v_pos := p.self_index;
    v_idx := case when g.shuffle then (public.live_perm(p.id::text || ':q', v_count))[p.self_index + 1] else p.self_index end;
    if p.self_served_at is null then
      update live_players set self_served_at = now() where id = p.id returning * into p;
    end if;
  end if;

  if v_idx is not null then
    select * into q from live_questions where game_id = p_game_id and idx = v_idx;
    select * into a from live_answers where player_id = p.id and idx = v_idx;
    if g.shuffle then
      v_perm := public.live_perm(p.id::text || ':c:' || q.idx, jsonb_array_length(q.choices));
    else
      select array_agg(k order by k) into v_perm from generate_series(0, jsonb_array_length(q.choices) - 1) k;
    end if;
    select jsonb_agg(q.choices -> v_perm[i] order by i) into v_choices from generate_subscripts(v_perm, 1) i;

    v_question := jsonb_build_object(
      'idx', q.idx,
      'position', v_pos,
      'prompt', q.prompt,
      'choices', v_choices,
      'time_limit', q.time_limit,
      'started_at', case when g.mode = 'live' then g.question_started_at else p.self_served_at end,
      'my_choice', case when a.choice is null then null else array_position(v_perm, a.choice) - 1 end,
      'answered', a.id is not null,
      'shuffled', g.shuffle
    );
    if g.mode = 'live' and g.status = 'reveal' then
      v_reveal := jsonb_build_object(
        'correct_index', array_position(v_perm, q.correct) - 1,
        'explanation', q.explanation,
        'ai_explanation', q.ai_explanation,
        'citation', q.citation,
        'my_choice', case when a.choice is null then null else array_position(v_perm, a.choice) - 1 end,
        'my_correct', coalesce(a.correct, false),
        'my_points', coalesce(a.points, 0)
      );
    end if;
  end if;

  select count(*) into v_players from live_players where game_id = p_game_id and not kicked;
  select 1 + count(*) into v_rank from live_players
  where game_id = p_game_id and not kicked and score > p.score;

  if g.status in ('reveal', 'finished') or v_closed or (g.mode = 'self' and p.self_index >= v_count) then
    select coalesce(jsonb_agg(t order by t.score desc, t.nickname), '[]'::jsonb) into v_top
    from (
      select nickname, score, correct_count from live_players
      where game_id = p_game_id and not kicked
      order by score desc, nickname
      limit 5
    ) t;
  end if;

  return jsonb_build_object(
    'server_now', now(),
    'game', jsonb_build_object(
      'id', g.id, 'title', g.title, 'mode', g.mode, 'status', g.status,
      'current_index', g.current_index, 'paused', g.paused_at is not null,
      'opens_until', g.opens_until, 'question_count', v_count, 'closed', v_closed
    ),
    'me', jsonb_build_object(
      'nickname', p.nickname, 'score', p.score, 'streak', p.streak,
      'correct_count', p.correct_count, 'answered_count', p.answered_count,
      'self_index', p.self_index, 'rank', v_rank, 'players', v_players
    ),
    'question', v_question,
    'reveal', v_reveal,
    'top', v_top
  );
end;
$$;

-- ---------------------------------------------------------------- answer
-- p_choice is the position the player tapped on their own screen.

create or replace function public.submit_live_answer(p_game_id uuid, p_choice int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  p live_players;
  q live_questions;
  v_idx int;
  v_count int;
  v_elapsed int;
  v_limit_ms int;
  v_late boolean;
  v_correct boolean;
  v_points int := 0;
  v_streak int;
  v_perm int[];
  v_choice int;
begin
  select * into p from live_players where game_id = p_game_id and user_id = auth.uid() for update;
  if not found or p.kicked then
    raise exception 'You are not in this game.' using errcode = '42501';
  end if;
  select * into g from live_games where id = p_game_id;
  select count(*) into v_count from live_questions where game_id = p_game_id;

  if g.expires_at is not null and g.expires_at < now() then
    raise exception 'This game has expired.';
  end if;

  if g.mode = 'live' then
    if g.status <> 'question' then
      raise exception 'Answers are closed for this question.';
    end if;
    if g.paused_at is not null then
      raise exception 'The game is paused.';
    end if;
    v_idx := g.current_index;
    v_elapsed := floor(extract(epoch from (now() - g.question_started_at)) * 1000)::int;
  else
    if g.status <> 'question' or g.opens_until + interval '5 minutes' < now() then
      raise exception 'This quiz is closed.';
    end if;
    if p.self_index >= v_count then
      raise exception 'You have answered every question.';
    end if;
    if p.self_served_at is null then
      raise exception 'Load the question first.';
    end if;
    v_idx := case when g.shuffle then (public.live_perm(p.id::text || ':q', v_count))[p.self_index + 1] else p.self_index end;
    v_elapsed := floor(extract(epoch from (now() - p.self_served_at)) * 1000)::int;
  end if;
  v_elapsed := greatest(v_elapsed, 0);

  select * into q from live_questions where game_id = p_game_id and idx = v_idx;
  if exists (select 1 from live_answers where player_id = p.id and idx = v_idx) then
    raise exception 'You already answered this one.';
  end if;
  if p_choice is not null and (p_choice < 0 or p_choice >= jsonb_array_length(q.choices)) then
    raise exception 'That is not one of the choices.';
  end if;

  if g.shuffle then
    v_perm := public.live_perm(p.id::text || ':c:' || q.idx, jsonb_array_length(q.choices));
  else
    select array_agg(k order by k) into v_perm from generate_series(0, jsonb_array_length(q.choices) - 1) k;
  end if;
  v_choice := case when p_choice is null then null else v_perm[p_choice + 1] end;

  v_limit_ms := q.time_limit * 1000;
  v_late := v_elapsed > v_limit_ms + 2000;
  if v_late then
    v_choice := null;
  end if;
  v_correct := v_choice is not null and v_choice = q.correct;

  if v_correct then
    v_streak := p.streak + 1;
    v_points := round(1000 * (1 - least(v_elapsed, v_limit_ms)::numeric / v_limit_ms / 2))::int
      + least(100 * (v_streak - 1), 500);
  else
    v_streak := 0;
  end if;

  insert into live_answers (game_id, player_id, idx, choice, correct, elapsed_ms, points)
  values (p_game_id, p.id, v_idx, v_choice, v_correct, least(v_elapsed, 2000000000), v_points);

  update live_players
  set score = score + v_points,
      streak = v_streak,
      correct_count = correct_count + case when v_correct then 1 else 0 end,
      answered_count = answered_count + 1,
      self_index = case when g.mode = 'self' then self_index + 1 else self_index end,
      self_served_at = case when g.mode = 'self' then null else self_served_at end,
      finished_at = case when g.mode = 'self' and self_index + 1 >= v_count then now() else finished_at end
  where id = p.id;

  if g.mode = 'live' then
    return jsonb_build_object('accepted', true, 'idx', v_idx, 'late', v_late);
  end if;
  return jsonb_build_object(
    'accepted', true,
    'idx', v_idx,
    'position', p.self_index,
    'late', v_late,
    'choice', case when v_choice is null then null else array_position(v_perm, v_choice) - 1 end,
    'correct', v_correct,
    'correct_index', array_position(v_perm, q.correct) - 1,
    'explanation', q.explanation,
    'citation', q.citation,
    'points', v_points,
    'streak', v_streak
  );
end;
$$;

revoke execute on function public.open_live_game(uuid, text, timestamptz) from public, anon;
revoke execute on function public.advance_live_game(uuid, text) from public, anon;
revoke execute on function public.join_live_game(text, text) from public, anon;
revoke execute on function public.get_live_state(uuid) from public, anon;
revoke execute on function public.submit_live_answer(uuid, int) from public, anon;
grant execute on function public.open_live_game(uuid, text, timestamptz) to authenticated;
grant execute on function public.advance_live_game(uuid, text) to authenticated;
grant execute on function public.join_live_game(text, text) to authenticated;
grant execute on function public.get_live_state(uuid) to authenticated;
grant execute on function public.submit_live_answer(uuid, int) to authenticated;

-- ---------------------------------------------------------------- cleanup job
-- Every 15 minutes: finish expired games (frees the PIN, phones stop
-- listening) and drop stale join attempts and claim tokens.

create or replace function public.expire_live_games()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  update live_games set status = 'finished', finished_at = now(), paused_at = null
  where status in ('lobby', 'question', 'reveal') and expires_at is not null and expires_at < now();
  get diagnostics n = row_count;
  delete from live_join_attempts where at < now() - interval '1 hour';
  delete from live_claims where created_at < now() - interval '1 day';
  return n;
end;
$$;
revoke execute on function public.expire_live_games() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'expire-live-games';
    perform cron.schedule('expire-live-games', '*/15 * * * *', 'select public.expire_live_games()');
  end if;
end $$;

notify pgrst, 'reload schema';
