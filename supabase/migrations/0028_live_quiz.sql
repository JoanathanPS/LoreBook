-- Migration 0028: Live quiz (docs/LIVE_QUIZ_PLAN.md). Replaces the 1v1 battle.
--
-- A signed-in host makes a game of questions, opens it with a 6-digit PIN,
-- and players join with PIN + nickname (Supabase anonymous sign-ins, so
-- every player has a real auth.uid() and RLS applies).
--
-- Players never read live_questions: prompts reach them through
-- get_live_state, which leaves out the correct answer and the explanation
-- until the question is revealed. Answers are scored in submit_live_answer
-- from the server clock, so a client can't fake speed or correctness.
--
-- battle_sessions stays as it is (read-only history).
-- Safe to re-run.

-- ---------------------------------------------------------------- tables

create table if not exists public.live_games (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  course_id uuid references public.courses (id) on delete set null,
  title text not null default 'Live quiz' check (char_length(title) between 1 and 120),
  mode text not null default 'live' check (mode in ('live', 'self')),
  status text not null default 'draft'
    check (status in ('draft', 'lobby', 'question', 'reveal', 'finished')),
  pin text check (pin ~ '^[0-9]{6}$'),
  current_index int not null default -1,
  question_started_at timestamptz,
  paused_at timestamptz,
  opens_until timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

-- A PIN is unique only while its game is open.
create unique index if not exists live_games_open_pin_idx
  on public.live_games (pin) where status in ('lobby', 'question', 'reveal');
create index if not exists live_games_host_idx on public.live_games (host_id, created_at desc);

create table if not exists public.live_questions (
  game_id uuid not null references public.live_games (id) on delete cascade,
  idx int not null check (idx >= 0),
  prompt text not null check (char_length(prompt) between 1 and 1000),
  choices jsonb not null
    check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) between 2 and 4),
  correct int not null,
  explanation text not null default '',
  citation jsonb,
  time_limit int not null default 20 check (time_limit between 5 and 120),
  primary key (game_id, idx),
  check (correct >= 0 and correct < jsonb_array_length(choices))
);

create table if not exists public.live_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.live_games (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  score int not null default 0,
  streak int not null default 0,
  correct_count int not null default 0,
  answered_count int not null default 0,
  -- Self-paced: the question this player is on and when it was served.
  self_index int not null default 0,
  self_served_at timestamptz,
  kicked boolean not null default false,
  joined_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (game_id, user_id)
);
create unique index if not exists live_players_nickname_idx
  on public.live_players (game_id, lower(nickname));
create index if not exists live_players_user_idx on public.live_players (user_id);

create table if not exists public.live_answers (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.live_games (id) on delete cascade,
  player_id uuid not null references public.live_players (id) on delete cascade,
  idx int not null,
  choice int, -- null: ran out of time
  correct boolean not null,
  elapsed_ms int not null,
  points int not null,
  created_at timestamptz not null default now(),
  unique (player_id, idx)
);
create index if not exists live_answers_game_idx on public.live_answers (game_id, idx);

-- PIN-guess throttle for join_live_game. Written only by that function.
create table if not exists public.live_join_attempts (
  user_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists live_join_attempts_user_idx on public.live_join_attempts (user_id, at desc);

alter table public.live_games enable row level security;
alter table public.live_questions enable row level security;
alter table public.live_players enable row level security;
alter table public.live_answers enable row level security;
alter table public.live_join_attempts enable row level security;

-- ---------------------------------------------------------------- helpers
-- Security definer so policies can ask without recursing through RLS.

create or replace function public.is_live_host(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from live_games where id = p_game_id and host_id = auth.uid());
$$;

create or replace function public.is_live_player(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from live_players
    where game_id = p_game_id and user_id = auth.uid() and not kicked
  );
$$;

create or replace function public.is_anonymous_user()
returns boolean
language sql
stable
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

-- ---------------------------------------------------------------- policies

drop policy if exists "live_games_select" on public.live_games;
create policy "live_games_select" on public.live_games
  for select using (host_id = auth.uid() or public.is_live_player(id));

drop policy if exists "live_games_insert" on public.live_games;
create policy "live_games_insert" on public.live_games
  for insert with check (host_id = auth.uid() and not public.is_anonymous_user());

drop policy if exists "live_games_update" on public.live_games;
create policy "live_games_update" on public.live_games
  for update using (host_id = auth.uid()) with check (host_id = auth.uid());

drop policy if exists "live_games_delete" on public.live_games;
create policy "live_games_delete" on public.live_games
  for delete using (host_id = auth.uid());

drop policy if exists "live_questions_host" on public.live_questions;
create policy "live_questions_host" on public.live_questions
  for all using (public.is_live_host(game_id)) with check (public.is_live_host(game_id));

drop policy if exists "live_players_select" on public.live_players;
create policy "live_players_select" on public.live_players
  for select using (user_id = auth.uid() or public.is_live_host(game_id));

-- The host kicks a player by setting kicked = true.
drop policy if exists "live_players_host_update" on public.live_players;
create policy "live_players_host_update" on public.live_players
  for update using (public.is_live_host(game_id)) with check (public.is_live_host(game_id));

drop policy if exists "live_answers_select" on public.live_answers;
create policy "live_answers_select" on public.live_answers
  for select using (
    public.is_live_host(game_id)
    or player_id in (select id from public.live_players where user_id = auth.uid())
  );

-- ---------------------------------------------------------------- nickname filter

create or replace function public.live_nickname_blocked(p_nick text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_flat text;
  v_tokens text[];
  w text;
begin
  -- Fold common letter swaps (sh1t, @ss) before matching.
  v_flat := translate(lower(p_nick), '0134578@$!|', 'oieastbasii');
  v_tokens := regexp_split_to_array(regexp_replace(v_flat, '[^a-z]+', ' ', 'g'), ' ');
  v_flat := regexp_replace(v_flat, '[^a-z]', '', 'g');
  foreach w in array array[
    'fuck', 'shit', 'cunt', 'nigg', 'fag', 'bitch', 'dick', 'cock', 'pussy', 'whore',
    'slut', 'rape', 'nazi', 'hitler', 'porn', 'penis', 'vagina', 'wank', 'twat',
    'bastard', 'retard', 'boob', 'nude', 'horny', 'chutiya', 'bhosd', 'madarc', 'behenc', 'gand'
  ] loop
    if position(w in v_flat) > 0 then return true; end if;
  end loop;
  foreach w in array array['ass', 'arse', 'cum', 'tit', 'tits', 'sex', 'hoe', 'kys', 'kkk'] loop
    if w = any (v_tokens) then return true; end if;
  end loop;
  return false;
end;
$$;

-- ---------------------------------------------------------------- host RPCs

-- Replace a draft game's questions (and title) in one go.
create or replace function public.save_live_questions(p_game_id uuid, p_title text, p_questions jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  n int;
begin
  select * into g from live_games where id = p_game_id for update;
  if g.id is null or g.host_id is distinct from auth.uid() then
    raise exception 'Game not found.' using errcode = '42501';
  end if;
  if g.status <> 'draft' then
    raise exception 'This game has been opened, so its questions are locked. Duplicate it to change them.';
  end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'Add at least one question.';
  end if;
  n := jsonb_array_length(p_questions);
  if n > 50 then
    raise exception 'A game can have at most 50 questions.';
  end if;

  delete from live_questions where game_id = p_game_id;
  insert into live_questions (game_id, idx, prompt, choices, correct, explanation, citation, time_limit)
  select
    p_game_id,
    (q.ord - 1)::int,
    btrim(q.v ->> 'prompt'),
    q.v -> 'choices',
    (q.v ->> 'correct')::int,
    coalesce(btrim(q.v ->> 'explanation'), ''),
    case when jsonb_typeof(q.v -> 'citation') = 'object' then q.v -> 'citation' end,
    coalesce((q.v ->> 'time_limit')::int, 20)
  from jsonb_array_elements(p_questions) with ordinality as q (v, ord);

  if p_title is not null and btrim(p_title) <> '' then
    update live_games set title = left(btrim(p_title), 120) where id = p_game_id;
  end if;
  return n;
end;
$$;

-- Give a draft game a PIN and open it: a lobby (live) or straight to open (self-paced).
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
      started_at = case when p_mode = 'self' then now() end
  where id = p_game_id
  returning * into g;

  return to_jsonb(g) || jsonb_build_object('server_now', now());
end;
$$;

-- Copy a game's questions into a new draft (run the same quiz again).
create or replace function public.duplicate_live_game(p_game_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  g live_games;
  v_id uuid;
begin
  select * into g from live_games where id = p_game_id;
  if g.id is null or g.host_id is distinct from auth.uid() then
    raise exception 'Game not found.' using errcode = '42501';
  end if;
  insert into live_games (host_id, course_id, title)
  values (g.host_id, g.course_id, g.title)
  returning id into v_id;
  insert into live_questions (game_id, idx, prompt, choices, correct, explanation, citation, time_limit)
  select v_id, idx, prompt, choices, correct, explanation, citation, time_limit
  from live_questions where game_id = p_game_id;
  return v_id;
end;
$$;

-- Host controls: start, reveal, next, skip, pause, resume, end.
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
    -- No answer breaks a streak.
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

-- ---------------------------------------------------------------- player RPCs

create or replace function public.join_live_game(p_pin text, p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_nick text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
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
  if g.id is null then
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

  if char_length(v_nick) < 1 or char_length(v_nick) > 20 then
    raise exception 'Pick a nickname of 1 to 20 characters.';
  end if;
  if public.live_nickname_blocked(v_nick) then
    raise exception 'Pick a different nickname.';
  end if;
  if (select count(*) from live_players where game_id = g.id) >= 200 then
    raise exception 'This game is full.';
  end if;

  begin
    insert into live_players (game_id, user_id, nickname)
    values (g.id, v_uid, v_nick)
    returning * into p;
  exception when unique_violation then
    raise exception 'Someone already has that nickname. Pick another.';
  end;

  return jsonb_build_object('game_id', g.id, 'player_id', p.id, 'mode', g.mode, 'nickname', p.nickname);
end;
$$;

-- Everything a player's screen needs, in one call. Never includes the
-- correct answer for a question that hasn't been revealed to this player.
-- Self-paced: serving a question starts that player's timer (once).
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
  v_rank int;
  v_players int;
  v_closed boolean;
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
    or (g.mode = 'self' and g.opens_until + interval '5 minutes' < now());

  if g.mode = 'live' and g.status in ('question', 'reveal') then
    v_idx := g.current_index;
  elsif g.mode = 'self' and not v_closed and p.self_index < v_count then
    v_idx := p.self_index;
    if p.self_served_at is null then
      update live_players set self_served_at = now() where id = p.id returning * into p;
    end if;
  end if;

  if v_idx is not null then
    select * into q from live_questions where game_id = p_game_id and idx = v_idx;
    select * into a from live_answers where player_id = p.id and idx = v_idx;
    v_question := jsonb_build_object(
      'idx', q.idx,
      'prompt', q.prompt,
      'choices', q.choices,
      'time_limit', q.time_limit,
      'started_at', case when g.mode = 'live' then g.question_started_at else p.self_served_at end,
      'my_choice', a.choice,
      'answered', a.id is not null
    );
    if g.mode = 'live' and g.status = 'reveal' then
      v_reveal := jsonb_build_object(
        'correct_index', q.correct,
        'explanation', q.explanation,
        'citation', q.citation,
        'my_choice', a.choice,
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
  v_choice int := p_choice;
begin
  select * into p from live_players where game_id = p_game_id and user_id = auth.uid() for update;
  if not found or p.kicked then
    raise exception 'You are not in this game.' using errcode = '42501';
  end if;
  select * into g from live_games where id = p_game_id;
  select count(*) into v_count from live_questions where game_id = p_game_id;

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
    v_idx := p.self_index;
    if v_idx >= v_count then
      raise exception 'You have answered every question.';
    end if;
    if p.self_served_at is null then
      raise exception 'Load the question first.';
    end if;
    v_elapsed := floor(extract(epoch from (now() - p.self_served_at)) * 1000)::int;
  end if;
  v_elapsed := greatest(v_elapsed, 0);

  select * into q from live_questions where game_id = p_game_id and idx = v_idx;
  if exists (select 1 from live_answers where player_id = p.id and idx = v_idx) then
    raise exception 'You already answered this one.';
  end if;
  if v_choice is not null and (v_choice < 0 or v_choice >= jsonb_array_length(q.choices)) then
    raise exception 'That is not one of the choices.';
  end if;

  v_limit_ms := q.time_limit * 1000;
  -- Two seconds of grace for the network; later than that counts as no answer.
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
    'late', v_late,
    'choice', v_choice,
    'correct', v_correct,
    'correct_index', q.correct,
    'explanation', q.explanation,
    'citation', q.citation,
    'points', v_points,
    'streak', v_streak
  );
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function public.save_live_questions(uuid, text, jsonb) from public, anon;
revoke execute on function public.open_live_game(uuid, text, timestamptz) from public, anon;
revoke execute on function public.duplicate_live_game(uuid) from public, anon;
revoke execute on function public.advance_live_game(uuid, text) from public, anon;
revoke execute on function public.join_live_game(text, text) from public, anon;
revoke execute on function public.get_live_state(uuid) from public, anon;
revoke execute on function public.submit_live_answer(uuid, int) from public, anon;

grant execute on function public.save_live_questions(uuid, text, jsonb) to authenticated;
grant execute on function public.open_live_game(uuid, text, timestamptz) to authenticated;
grant execute on function public.duplicate_live_game(uuid) to authenticated;
grant execute on function public.advance_live_game(uuid, text) to authenticated;
grant execute on function public.join_live_game(text, text) to authenticated;
grant execute on function public.get_live_state(uuid) to authenticated;
grant execute on function public.submit_live_answer(uuid, int) to authenticated;

-- ---------------------------------------------------------------- realtime

do $$
declare
  t text;
begin
  foreach t in array array['live_games', 'live_players', 'live_answers'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
