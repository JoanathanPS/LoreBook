-- 0040_social_batch2.sql
-- Karma, leaderboards (friends / your college / colleges), public profiles,
-- live quiz podium for share cards, and Study Wrapped stats. Needs 0032.
-- Read-only functions only; no new tables. Safe to re-run.
--
-- Karma = study XP + 25 per day of longest streak + 100 per friend invited.
-- (Verified doubt answers and viva scores join later.)

create or replace function public.karma_of(p_user uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.xp + 25 * s.longest_streak from public.streaks s where s.user_id = p_user), 0)
       + 100 * (select count(*)::int from public.referrals r where r.referrer = p_user);
$$;

revoke all on function public.karma_of(uuid) from public, anon, authenticated;

-- True when the caller and p_other are accepted friends.
create or replace function public.is_friend(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.friendships f
     where f.status = 'accepted'
       and least(f.requester, f.addressee) = least(auth.uid(), p_other)
       and greatest(f.requester, f.addressee) = greatest(auth.uid(), p_other)
  );
$$;

revoke all on function public.is_friend(uuid) from public, anon;
grant execute on function public.is_friend(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Leaderboard. p_scope: 'friends' (you + accepted friends) or 'college'
-- (people who typed the same college, visibility not private, plus you).
-- Only people with a username are listed. Top 50 by karma.
-- ---------------------------------------------------------------------------
create or replace function public.leaderboard(p_scope text)
returns table (
  rank int,
  user_id uuid,
  username text,
  display_name text,
  college text,
  karma int,
  current_streak int,
  is_me boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select p.user_id, lower(p.college) as college from public.profiles p where p.user_id = auth.uid()
  ),
  people as (
    select p.* from public.profiles p, me
     where p.username is not null
       and (
         p.user_id = me.user_id
         or (p_scope = 'friends' and public.is_friend(p.user_id))
         or (p_scope = 'college' and me.college is not null
             and lower(p.college) = me.college and p.visibility <> 'private')
       )
  ),
  scored as (
    select pe.user_id, pe.username, pe.display_name, pe.college, pe.visibility,
           public.karma_of(pe.user_id) as karma,
           coalesce(s.current_streak, 0) as streak
      from people pe
      left join public.streaks s on s.user_id = pe.user_id
  )
  select (row_number() over (order by sc.karma desc, sc.streak desc, sc.username))::int,
         sc.user_id,
         sc.username,
         sc.display_name,
         case when sc.visibility = 'private' and sc.user_id <> auth.uid() then null else sc.college end,
         sc.karma,
         case when sc.visibility = 'private' and sc.user_id <> auth.uid() then null else sc.streak end,
         sc.user_id = auth.uid()
    from scored sc
   order by 1
   limit 50;
$$;

-- Colleges ranked by total karma of their (non-private) members, with invites.
create or replace function public.college_leaderboard()
returns table (rank int, college text, members int, karma int, invites int, is_mine boolean)
language sql
stable
security definer
set search_path = public
as $$
  with members as (
    select lower(p.college) as key, p.college, p.user_id
      from public.profiles p
     where p.college is not null and p.visibility <> 'private'
  ),
  agg as (
    select m.key,
           mode() within group (order by m.college) as college,
           count(*)::int as members,
           sum(public.karma_of(m.user_id))::int as karma,
           (select count(*)::int from public.referrals r
             where r.referrer in (select m2.user_id from members m2 where m2.key = m.key)) as invites
      from members m
     group by m.key
  )
  select (row_number() over (order by a.karma desc, a.members desc))::int,
         a.college, a.members, a.karma, a.invites,
         a.key = (select lower(p.college) from public.profiles p where p.user_id = auth.uid())
    from agg a
   order by 1
   limit 20;
$$;

-- ---------------------------------------------------------------------------
-- Public profile for /u/<username>. Visible when: it's you, you're friends
-- (and they're not private), or their visibility is 'public'.
-- ---------------------------------------------------------------------------
create or replace function public.public_profile(p_username text)
returns table (
  username text,
  display_name text,
  college text,
  current_streak int,
  longest_streak int,
  karma int,
  badges text[],
  invited int,
  member_since timestamptz,
  relation text
)
language sql
stable
security definer
set search_path = public
as $$
  with p as (
    select pr.*,
           case
             when pr.user_id = auth.uid() then 'self'
             when auth.uid() is not null and pr.visibility <> 'private' and public.is_friend(pr.user_id) then 'friend'
             when pr.visibility = 'public' then 'public'
           end as rel
      from public.profiles pr
     where pr.username = lower(trim(p_username))
  )
  select p.username, p.display_name, p.college,
         coalesce(s.current_streak, 0), coalesce(s.longest_streak, 0),
         public.karma_of(p.user_id), p.badges,
         (select count(*)::int from public.referrals r where r.referrer = p.user_id),
         p.created_at, p.rel
    from p
    left join public.streaks s on s.user_id = p.user_id
   where p.rel is not null;
$$;

-- ---------------------------------------------------------------------------
-- Live quiz podium for the share card: host or a player of the game only.
-- ---------------------------------------------------------------------------
create or replace function public.live_podium(p_game uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_game public.live_games;
  v_me record;
begin
  select * into v_game from public.live_games where id = p_game;
  if not found then
    return null;
  end if;
  if v_uid is distinct from v_game.host_id
     and not exists (select 1 from public.live_players where game_id = p_game and user_id = v_uid) then
    return null;
  end if;

  select r.nickname, r.score, r.rnk into v_me
    from (
      select lp.user_id, lp.nickname, lp.score,
             rank() over (order by lp.score desc)::int as rnk
        from public.live_players lp
       where lp.game_id = p_game and not lp.kicked
    ) r
   where r.user_id = v_uid;

  return jsonb_build_object(
    'title', v_game.title,
    'finished', v_game.status = 'finished',
    'is_host', v_uid = v_game.host_id,
    'players', (select count(*) from public.live_players where game_id = p_game and not kicked),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object('nickname', t.nickname, 'score', t.score) order by t.score desc)
        from (
          select nickname, score from public.live_players
           where game_id = p_game and not kicked
           order by score desc, joined_at
           limit 3
        ) t), '[]'::jsonb),
    'me', case when v_me.nickname is null then null
               else jsonb_build_object('nickname', v_me.nickname, 'score', v_me.score, 'rank', v_me.rnk) end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Study Wrapped: the caller's numbers between p_from and p_to.
-- ---------------------------------------------------------------------------
create or replace function public.my_wrapped(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with u as (select auth.uid() as id),
  days as (
    select created_at::date as d from public.chat_messages, u
     where user_id = u.id and role = 'user' and created_at between p_from and p_to
    union
    select taken_at::date from public.quiz_attempts, u
     where user_id = u.id and taken_at between p_from and p_to
    union
    select created_at::date from public.documents, u
     where user_id = u.id and created_at between p_from and p_to
    union
    select created_at::date from public.grading_attempts, u
     where user_id = u.id and created_at between p_from and p_to
    union
    select joined_at::date from public.live_players, u
     where user_id = u.id and joined_at between p_from and p_to
  ),
  course_activity as (
    select c.name, count(*) as n
      from (
        select course_id from public.chat_messages, u
         where user_id = u.id and role = 'user' and created_at between p_from and p_to
        union all
        select a.course_id from public.quiz_attempts q
          join public.study_artifacts a on a.id = q.quiz_id, u
         where q.user_id = u.id and q.taken_at between p_from and p_to
        union all
        select course_id from public.grading_attempts, u
         where user_id = u.id and created_at between p_from and p_to
      ) x
      join public.courses c on c.id = x.course_id
     group by c.name
     order by n desc
     limit 1
  )
  select jsonb_build_object(
    'active_days', (select count(*) from days),
    'questions_asked', (select count(*) from public.chat_messages, u
                         where user_id = u.id and role = 'user' and created_at between p_from and p_to),
    'quizzes', (select count(*) from public.quiz_attempts, u
                 where user_id = u.id and taken_at between p_from and p_to),
    'quiz_avg', (select round(avg(score) * 100) from public.quiz_attempts, u
                  where user_id = u.id and taken_at between p_from and p_to),
    'uploads', (select count(*) from public.documents, u
                 where user_id = u.id and created_at between p_from and p_to),
    'answers_graded', (select count(*) from public.grading_attempts, u
                        where user_id = u.id and created_at between p_from and p_to),
    'live_games', (select count(*) from public.live_players, u
                    where user_id = u.id and joined_at between p_from and p_to),
    'flashcards', (select count(*) from public.flashcards, u
                    where user_id = u.id and created_at between p_from and p_to),
    'top_course', (select name from course_activity),
    'longest_streak', (select coalesce(longest_streak, 0) from public.streaks, u where user_id = u.id),
    'karma', (select public.karma_of(u.id) from u),
    'friends', (select count(*) from public.friendships, u
                 where status = 'accepted' and u.id in (requester, addressee))
  );
$$;

revoke all on function public.leaderboard(text) from public, anon;
revoke all on function public.college_leaderboard() from public, anon;
revoke all on function public.public_profile(text) from public;
revoke all on function public.live_podium(uuid) from public, anon;
revoke all on function public.my_wrapped(timestamptz, timestamptz) from public, anon;

grant execute on function public.leaderboard(text) to authenticated;
grant execute on function public.college_leaderboard() to authenticated;
grant execute on function public.public_profile(text) to anon, authenticated;
grant execute on function public.live_podium(uuid) to authenticated;
grant execute on function public.my_wrapped(timestamptz, timestamptz) to authenticated;
