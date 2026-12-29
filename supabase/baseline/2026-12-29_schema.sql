-- Baseline: the live LoreBook schema on 2026-12-29, before keepalive_ping.
-- Recorded as applied on the live project. Do not run it there.


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";

CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";

CREATE SCHEMA IF NOT EXISTS "ops";

ALTER SCHEMA "ops" OWNER TO "postgres";

COMMENT ON SCHEMA "public" IS 'standard public schema';

CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";

CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";

CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "public";

CREATE OR REPLACE FUNCTION "public"."accept_course_invite"("p_invite_id" "uuid", "p_course_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  inv public.course_invites%rowtype;
  inserted int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select * into inv from public.course_invites where id = p_invite_id for update;
  if not found then
    raise exception 'This invite link is not valid' using errcode = 'P0002';
  end if;
  if inv.course_id <> p_course_id then
    raise exception 'This invite is for a different course' using errcode = '22023';
  end if;

  if public.is_course_owner(inv.course_id, uid) or public.is_course_member(inv.course_id, uid) then
    return inv.course_id; -- nothing to do
  end if;

  if inv.expires_at <= now() then
    raise exception 'This invite has expired — ask for a new link' using errcode = '22023';
  end if;
  if inv.max_uses is not null and inv.use_count >= inv.max_uses then
    raise exception 'This invite has already been used — ask for a new link' using errcode = '22023';
  end if;

  insert into public.course_members (course_id, user_id)
  values (inv.course_id, uid)
  on conflict (course_id, user_id) do nothing;
  get diagnostics inserted = row_count;

  if inserted > 0 then
    update public.course_invites set use_count = use_count + 1 where id = inv.id;
  end if;

  return inv.course_id;
end;
$$;

ALTER FUNCTION "public"."accept_course_invite"("p_invite_id" "uuid", "p_course_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."advance_live_game"("p_game_id" "uuid", "p_action" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."advance_live_game"("p_game_id" "uuid", "p_action" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."can_read_course_document_object"("object_name" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
      from public.documents d
     where d.storage_path = object_name
       and split_part(object_name, '/', 1) = d.user_id::text
       and public.is_course_participant(d.course_id, auth.uid())
  );
$$;

ALTER FUNCTION "public"."can_read_course_document_object"("object_name" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";

CREATE TABLE IF NOT EXISTS "public"."ingest_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "document_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "locked_at" timestamp with time zone,
    "run_after" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_error" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ingest_jobs_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'running'::"text", 'done'::"text", 'error'::"text"])))
);

ALTER TABLE "public"."ingest_jobs" OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."claim_ingest_job"("p_document_id" "uuid" DEFAULT NULL::"uuid") RETURNS SETOF "public"."ingest_jobs"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  return query
  update public.ingest_jobs j
     set status = 'running',
         locked_at = now(),
         attempts = j.attempts + 1,
         updated_at = now()
   where j.id = (
     select q.id
       from public.ingest_jobs q
      where (p_document_id is null or q.document_id = p_document_id)
        and (
          (q.status = 'queued' and q.run_after <= now())
          or (q.status = 'running' and q.locked_at < now() - interval '10 minutes')
        )
      order by q.run_after
      limit 1
      for update skip locked
   )
  returning j.*;
end;
$$;

ALTER FUNCTION "public"."claim_ingest_job"("p_document_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."claim_live_guest"("p_token" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."claim_live_guest"("p_token" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."claim_referral"("p_code" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."claim_referral"("p_code" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."class_preview"("p_code" "text") RETURNS TABLE("course_id" "uuid", "course_name" "text", "teacher_name" "text", "status" "text", "roster" "jsonb")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    c.course_id,
    co.name,
    coalesce(p.display_name, 'Your teacher'),
    case
      when c.teacher_id = auth.uid() then 'owner'
      when public.is_course_member(c.course_id, auth.uid()) then 'member'
      else 'ok'
    end,
    case when c.roster_required then coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
      from public.class_roster r where r.course_id = c.course_id and r.user_id is null
    ), '[]'::jsonb) else null end
  from public.classes c
  join public.courses co on co.id = c.course_id
  left join public.profiles p on p.user_id = c.teacher_id
  where c.join_code = upper(trim(p_code));
$$;

ALTER FUNCTION "public"."class_preview"("p_code" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."college_leaderboard"() RETURNS TABLE("rank" integer, "college" "text", "members" integer, "karma" integer, "invites" integer, "is_mine" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."college_leaderboard"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."college_suggestions"("p_query" "text") RETURNS TABLE("college" "text", "members" integer)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select min(p.college) as college, count(*)::int as members
    from public.profiles p
   where p.college is not null
     and char_length(coalesce(p_query, '')) between 1 and 80
     and p.college ilike '%' || replace(replace(p_query, '%', ''), '_', '\_') || '%'
   group by lower(p.college)
   order by count(*) desc, min(p.college)
   limit 8;
$$;

ALTER FUNCTION "public"."college_suggestions"("p_query" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."consume_demo_question"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer DEFAULT 2, "p_daily_cap" integer DEFAULT 300) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  used int;
  total int;
begin
  perform pg_advisory_xact_lock(hashtext('demo_usage'));

  select count(*) into total
  from public.demo_usage
  where created_at > now() - interval '1 day';
  if total >= p_daily_cap then
    return -2;
  end if;

  select count(*) into used
  from public.demo_usage
  where created_at > now() - interval '1 day'
    and (visitor = p_visitor or ip_hash = p_ip_hash);
  if used >= p_per_visitor then
    return -1;
  end if;

  insert into public.demo_usage (visitor, ip_hash) values (p_visitor, p_ip_hash);
  return p_per_visitor - used - 1;
end;
$$;

ALTER FUNCTION "public"."consume_demo_question"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer, "p_daily_cap" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."consume_quota"("p_kind" "text", "p_limit" integer, "p_window" interval) RETURNS TABLE("allowed" boolean, "remaining" integer, "reset_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."consume_quota"("p_kind" "text", "p_limit" integer, "p_window" interval) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."copy_document_chunks"("p_source" "uuid", "p_target" "uuid") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_count int;
begin
  delete from public.document_chunks where document_id = p_target;

  insert into public.document_chunks
    (document_id, user_id, chunk_index, content, embedding, embedding_model, page_ref, timestamp_ref)
  select p_target, t.user_id, s.chunk_index, s.content, s.embedding, s.embedding_model, s.page_ref, s.timestamp_ref
    from public.document_chunks s
    cross join (select user_id from public.documents where id = p_target) t
   where s.document_id = p_source;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

ALTER FUNCTION "public"."copy_document_chunks"("p_source" "uuid", "p_target" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."create_live_claim"() RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."create_live_claim"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."delete_user_account"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare
  current_user_id uuid;
begin
  current_user_id := auth.uid();
  if current_user_id is null then
    raise exception 'Not authenticated';
  end if;

  delete from auth.users where id = current_user_id;
end;
$$;

ALTER FUNCTION "public"."delete_user_account"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."demo_questions_left"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer DEFAULT 2) RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select greatest(0, p_per_visitor - count(*))::int
  from public.demo_usage
  where created_at > now() - interval '1 day'
    and (visitor = p_visitor or ip_hash = p_ip_hash);
$$;

ALTER FUNCTION "public"."demo_questions_left"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."duplicate_live_game"("p_game_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."duplicate_live_game"("p_game_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."enqueue_ingest_job"("p_document_id" "uuid") RETURNS "public"."ingest_jobs"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_owner uuid;
  v_job public.ingest_jobs;
begin
  select user_id into v_owner from public.documents where id = p_document_id;
  if v_owner is null then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' and auth.uid() is distinct from v_owner then
    raise exception 'Not allowed to process this document' using errcode = '42501';
  end if;

  update public.documents
     set status = 'processing',
         stage = 'queued',
         progress = 0,
         error_message = null,
         processing_started_at = now()
   where id = p_document_id;

  insert into public.ingest_jobs (document_id, user_id)
  values (p_document_id, v_owner)
  on conflict (document_id) do update
     set status = 'queued',
         attempts = 0,
         locked_at = null,
         run_after = now(),
         last_error = null,
         updated_at = now()
  returning * into v_job;

  return v_job;
end;
$$;

ALTER FUNCTION "public"."enqueue_ingest_job"("p_document_id" "uuid") OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "user_id" "uuid" NOT NULL,
    "username" "text",
    "display_name" "text",
    "college" "text",
    "visibility" "text" DEFAULT 'friends'::"text" NOT NULL,
    "referral_code" "text" NOT NULL,
    "quota_bonus_until" timestamp with time zone,
    "badges" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "profiles_college_check" CHECK ((("char_length"("college") >= 2) AND ("char_length"("college") <= 80))),
    CONSTRAINT "profiles_display_name_check" CHECK (("char_length"("display_name") <= 40)),
    CONSTRAINT "profiles_username_check" CHECK (("username" ~ '^[a-z0-9_]{3,20}$'::"text")),
    CONSTRAINT "profiles_visibility_check" CHECK (("visibility" = ANY (ARRAY['private'::"text", 'friends'::"text", 'public'::"text"])))
);

ALTER TABLE "public"."profiles" OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."ensure_profile"() RETURNS "public"."profiles"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."ensure_profile"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."expire_live_games"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."expire_live_games"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."friend_remove"("p_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  delete from public.friendships
   where id = p_id and auth.uid() in (requester, addressee);
$$;

ALTER FUNCTION "public"."friend_remove"("p_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."friend_request"("p_username" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."friend_request"("p_username" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."friend_respond"("p_id" "uuid", "p_accept" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."friend_respond"("p_id" "uuid", "p_accept" boolean) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."friends_overview"() RETURNS TABLE("id" "uuid", "kind" "text", "other_id" "uuid", "username" "text", "display_name" "text", "college" "text", "current_streak" integer, "studying" "text", "since" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."friends_overview"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."gen_referral_code"() RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."gen_referral_code"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_battle_questions"("p_battle_id" "uuid") RETURNS TABLE("title" "text", "questions" "jsonb")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  b public.battle_sessions%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select * into b from public.battle_sessions where id = p_battle_id;
  if not found then
    raise exception 'Battle not found' using errcode = 'P0002';
  end if;
  if uid <> b.host_id and uid is distinct from b.guest_id then
    raise exception 'Join the battle to see its questions' using errcode = '42501';
  end if;

  return query
    select
      a.title,
      coalesce(
        (
          select jsonb_agg(
                   jsonb_build_object('prompt', q.value -> 'prompt', 'choices', q.value -> 'choices')
                   order by q.ord
                 )
          from jsonb_array_elements(coalesce(a.content -> 'questions', '[]'::jsonb))
               with ordinality as q(value, ord)
        ),
        '[]'::jsonb
      )
    from public.study_artifacts a
    where a.id = b.quiz_id;
end;
$$;

ALTER FUNCTION "public"."get_battle_questions"("p_battle_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_dashboard_summary"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_user_id uuid := auth.uid();
  v_streak record;
  v_attempts jsonb;
  v_mastery jsonb;
  v_due_count bigint := 0;
  v_doc_count bigint := 0;
  v_artifact_count bigint := 0;
begin
  if v_user_id is null then
    return null;
  end if;

  -- Streaks
  select current_streak, longest_streak, xp into v_streak
  from public.streaks
  where user_id = v_user_id
  limit 1;

  -- Quiz attempts (recent 20)
  select coalesce(jsonb_agg(sub), '[]'::jsonb) into v_attempts
  from (
    select score, taken_at
    from public.quiz_attempts
    where user_id = v_user_id
    order by taken_at desc
    limit 20
  ) sub;

  -- Mastery scores with concepts (recent 12)
  select coalesce(jsonb_agg(sub), '[]'::jsonb) into v_mastery
  from (
    select m.score, c.name as concept_name
    from public.mastery_scores m
    left join public.concepts c on c.id = m.concept_id
    where m.user_id = v_user_id
    order by m.updated_at desc
    limit 12
  ) sub;

  -- Flashcards due
  select count(*) into v_due_count
  from public.flashcards
  where user_id = v_user_id and due_at <= now();

  -- Documents count
  select count(*) into v_doc_count
  from public.documents
  where user_id = v_user_id;

  -- Artifacts count
  select count(*) into v_artifact_count
  from public.study_artifacts
  where user_id = v_user_id;

  return jsonb_build_object(
    'streak', jsonb_build_object(
      'current_streak', coalesce(v_streak.current_streak, 0),
      'longest_streak', coalesce(v_streak.longest_streak, 0),
      'xp', coalesce(v_streak.xp, 0)
    ),
    'attempts', v_attempts,
    'mastery', v_mastery,
    'due_count', v_due_count,
    'document_count', v_doc_count,
    'artifact_count', v_artifact_count
  );
end;
$$;

ALTER FUNCTION "public"."get_dashboard_summary"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_invite_preview"("p_invite_id" "uuid") RETURNS TABLE("course_id" "uuid", "course_name" "text", "status" "text", "expires_at" timestamp with time zone)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  return query
    select
      i.course_id,
      c.name,
      case
        when c.user_id = uid then 'owner'
        when public.is_course_member(i.course_id, uid) then 'member'
        when i.expires_at <= now() then 'expired'
        when i.max_uses is not null and i.use_count >= i.max_uses then 'used_up'
        else 'ok'
      end,
      i.expires_at
    from public.course_invites i
    join public.courses c on c.id = i.course_id
    where i.id = p_invite_id;
end;
$$;

ALTER FUNCTION "public"."get_invite_preview"("p_invite_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_live_state"("p_game_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."get_live_state"("p_game_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_my_course_contributors"() RETURNS TABLE("course_id" "uuid", "user_id" "uuid", "display_name" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."get_my_course_contributors"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."guard_document_media_columns"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."guard_document_media_columns"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."guard_document_worker_columns"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."guard_document_worker_columns"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_anonymous_user"() RETURNS boolean
    LANGUAGE "sql" STABLE
    AS $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

ALTER FUNCTION "public"."is_anonymous_user"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (select 1 from public.course_members m where m.course_id = cid and m.user_id = uid);
$$;

ALTER FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (select 1 from public.courses c where c.id = cid and c.user_id = uid);
$$;

ALTER FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_course_participant"("cid" "uuid", "uid" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select public.is_course_owner(cid, uid) or public.is_course_member(cid, uid);
$$;

ALTER FUNCTION "public"."is_course_participant"("cid" "uuid", "uid" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_friend"("p_other" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from public.friendships f
     where f.status = 'accepted'
       and least(f.requester, f.addressee) = least(auth.uid(), p_other)
       and greatest(f.requester, f.addressee) = greatest(auth.uid(), p_other)
  );
$$;

ALTER FUNCTION "public"."is_friend"("p_other" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_live_host"("p_game_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (select 1 from live_games where id = p_game_id and host_id = auth.uid());
$$;

ALTER FUNCTION "public"."is_live_host"("p_game_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."is_live_player"("p_game_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from live_players
    where game_id = p_game_id and user_id = auth.uid() and not kicked
  );
$$;

ALTER FUNCTION "public"."is_live_player"("p_game_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."join_battle"("p_battle_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  b public.battle_sessions%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select * into b from public.battle_sessions where id = p_battle_id for update;
  if not found then
    raise exception 'Battle not found' using errcode = 'P0002';
  end if;
  if b.guest_id = uid then
    return; -- already joined
  end if;
  if b.host_id = uid then
    raise exception 'You can''t join your own battle — send the link to a friend' using errcode = '22023';
  end if;
  if b.guest_id is not null or b.status <> 'waiting' then
    raise exception 'This battle already has two players' using errcode = '22023';
  end if;

  update public.battle_sessions
     set guest_id = uid, status = 'active'
   where id = p_battle_id;
end;
$$;

ALTER FUNCTION "public"."join_battle"("p_battle_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  cls public.classes%rowtype;
  claimed int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into cls from public.classes where join_code = upper(trim(p_code));
  if not found then
    raise exception 'That class code is not valid. Check it with your teacher.' using errcode = 'P0002';
  end if;
  if cls.teacher_id = uid or public.is_course_member(cls.course_id, uid) then
    return cls.course_id;
  end if;

  if cls.roster_required then
    if p_roster_id is null then
      raise exception 'Pick your name from the class list.' using errcode = '22023';
    end if;
    update public.class_roster set user_id = uid
      where id = p_roster_id and course_id = cls.course_id and user_id is null;
    get diagnostics claimed = row_count;
    if claimed = 0 then
      raise exception 'Someone has already joined with that name. Tell your teacher.' using errcode = '22023';
    end if;
  end if;

  insert into public.course_members (course_id, user_id)
  values (cls.course_id, uid)
  on conflict (course_id, user_id) do nothing;
  return cls.course_id;
end;
$$;

ALTER FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."join_live_game"("p_pin" "text", "p_nickname" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."join_live_game"("p_pin" "text", "p_nickname" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."karma_of"("p_user" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce((select s.xp + 25 * s.longest_streak from public.streaks s where s.user_id = p_user), 0)
       + 100 * (select count(*)::int from public.referrals r where r.referrer = p_user)
       + 15 * (select count(*)::int from public.lore_doubt_replies d
                where d.user_id = p_user and d.kind in ('verify', 'correct'))
       + 5 * (select count(*)::int from public.lore_votes v
                join public.lore_shares s on s.id = v.share_id
               where s.user_id = p_user and v.user_id <> p_user);
$$;

ALTER FUNCTION "public"."karma_of"("p_user" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."leaderboard"("p_scope" "text") RETURNS TABLE("rank" integer, "user_id" "uuid", "username" "text", "display_name" "text", "college" "text", "karma" integer, "current_streak" integer, "is_me" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."leaderboard"("p_scope" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."live_nickname_blocked"("p_nick" "text") RETURNS boolean
    LANGUAGE "plpgsql" IMMUTABLE
    AS $_$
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
$_$;

ALTER FUNCTION "public"."live_nickname_blocked"("p_nick" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."live_perm"("p_seed" "text", "p_n" integer) RETURNS integer[]
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select coalesce(array_agg(k order by md5(p_seed || ':' || k)), '{}')
  from generate_series(0, greatest(p_n, 0) - 1) k;
$$;

ALTER FUNCTION "public"."live_perm"("p_seed" "text", "p_n" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."live_podium"("p_game" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."live_podium"("p_game" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."match_demo_chunks"("query_embedding" "public"."vector", "match_count" integer DEFAULT 8) RETURNS TABLE("id" "uuid", "document_id" "uuid", "content" "text", "page_ref" integer, "timestamp_ref" numeric, "document_title" "text", "similarity" double precision)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select c.id, c.document_id, c.content, c.page_ref, c.timestamp_ref, d.title,
         1 - (c.embedding <=> query_embedding) as similarity
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where d.course_id = (select course_id from public.demo_settings where id)
    and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit greatest(least(match_count, 12), 1);
$$;

ALTER FUNCTION "public"."match_demo_chunks"("query_embedding" "public"."vector", "match_count" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."match_document_chunks"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_count" integer DEFAULT 8) RETURNS TABLE("id" "uuid", "document_id" "uuid", "content" "text", "page_ref" integer, "timestamp_ref" numeric, "document_title" "text", "uploader_id" "uuid", "similarity" double precision)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."match_document_chunks"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_count" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."match_document_chunks_for_user"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_user_id" "uuid", "match_count" integer DEFAULT 6) RETURNS TABLE("id" "uuid", "document_id" "uuid", "content" "text", "page_ref" integer, "timestamp_ref" numeric, "document_title" "text", "uploader_id" "uuid", "similarity" double precision)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with caller as (
    select match_user_id as uid,
           public.is_course_participant(match_course_id, match_user_id) as in_course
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

ALTER FUNCTION "public"."match_document_chunks_for_user"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_user_id" "uuid", "match_count" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."my_wrapped"("p_from" timestamp with time zone, "p_to" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."my_wrapped"("p_from" timestamp with time zone, "p_to" timestamp with time zone) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."open_live_game"("p_game_id" "uuid", "p_mode" "text", "p_opens_until" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."open_live_game"("p_game_id" "uuid", "p_mode" "text", "p_opens_until" timestamp with time zone) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."profile_card"("p_username" "text") RETURNS TABLE("username" "text", "display_name" "text", "college" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select p.username, p.display_name,
         case when p.visibility = 'private' then null else p.college end
    from public.profiles p
   where p.username = lower(trim(p_username));
$$;

ALTER FUNCTION "public"."profile_card"("p_username" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."public_profile"("p_username" "text") RETURNS TABLE("username" "text", "display_name" "text", "college" "text", "current_streak" integer, "longest_streak" integer, "karma" integer, "badges" "text"[], "invited" integer, "member_since" timestamp with time zone, "relation" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."public_profile"("p_username" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."save_live_questions"("p_game_id" "uuid", "p_title" "text", "p_questions" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."save_live_questions"("p_game_id" "uuid", "p_title" "text", "p_questions" "jsonb") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."set_chunk_embeddings"("p_ids" "uuid"[], "p_embeddings" "text"[], "p_model" "text") RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  with updated as (
    update public.document_chunks c
       set embedding = x.e::vector(768),
           embedding_model = p_model
      from unnest(p_ids, p_embeddings) as x(id, e)
     where c.id = x.id
    returning 1
  )
  select count(*)::int from updated;
$$;

ALTER FUNCTION "public"."set_chunk_embeddings"("p_ids" "uuid"[], "p_embeddings" "text"[], "p_model" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."submit_battle_answers"("p_battle_id" "uuid", "p_answers" integer[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  uid uuid := auth.uid();
  b public.battle_sessions%rowtype;
  qs jsonb;
  total int;
  correct int;
  score int;
  new_scores jsonb;
  new_status text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  -- Row lock serialises the two players' submissions, so neither can
  -- overwrite the other's score and "finished" is set exactly once.
  select * into b from public.battle_sessions where id = p_battle_id for update;
  if not found then
    raise exception 'Battle not found' using errcode = 'P0002';
  end if;
  if uid <> b.host_id and uid is distinct from b.guest_id then
    raise exception 'You are not in this battle' using errcode = '42501';
  end if;
  if b.status <> 'active' then
    raise exception 'This battle is not in progress' using errcode = '22023';
  end if;
  if b.scores ? uid::text then
    raise exception 'You already submitted your answers' using errcode = '22023';
  end if;

  select coalesce(a.content -> 'questions', '[]'::jsonb) into qs
    from public.study_artifacts a where a.id = b.quiz_id;
  total := coalesce(jsonb_array_length(qs), 0);
  if total = 0 then
    raise exception 'This quiz has no questions' using errcode = '22023';
  end if;
  if coalesce(array_length(p_answers, 1), 0) <> total then
    raise exception 'Answer all % questions before submitting', total using errcode = '22023';
  end if;

  select count(*) into correct
    from jsonb_array_elements(qs) with ordinality as q(value, ord)
   where (q.value ->> 'correctIndex')::int = p_answers[q.ord];

  score := round(correct * 100.0 / total);
  new_scores := b.scores || jsonb_build_object(uid::text, score);
  new_status := case
    when b.guest_id is not null
     and new_scores ? b.host_id::text
     and new_scores ? b.guest_id::text
    then 'finished' else 'active' end;

  update public.battle_sessions
     set scores = new_scores,
         answers = answers || jsonb_build_object(uid::text, to_jsonb(p_answers)),
         status = new_status
   where id = p_battle_id;

  return jsonb_build_object(
    'score', score,
    'correct', correct,
    'total', total,
    'status', new_status,
    'scores', new_scores
  );
end;
$$;

ALTER FUNCTION "public"."submit_battle_answers"("p_battle_id" "uuid", "p_answers" integer[]) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."submit_live_answer"("p_game_id" "uuid", "p_choice" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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

ALTER FUNCTION "public"."submit_live_answer"("p_game_id" "uuid", "p_choice" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."touch_chat_thread"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if new.thread_id is not null then
    update public.chat_threads set updated_at = now() where id = new.thread_id;
  end if;
  return new;
end;
$$;

ALTER FUNCTION "public"."touch_chat_thread"() OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "ops"."applied_migrations" (
    "name" "text" NOT NULL,
    "applied_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "ops"."applied_migrations" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."battle_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "quiz_id" "uuid" NOT NULL,
    "host_id" "uuid" NOT NULL,
    "guest_id" "uuid",
    "status" "text" DEFAULT 'waiting'::"text" NOT NULL,
    "scores" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "answers" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "battle_sessions_status_check" CHECK (("status" = ANY (ARRAY['waiting'::"text", 'active'::"text", 'finished'::"text"])))
);

ALTER TABLE "public"."battle_sessions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."chat_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "text" NOT NULL,
    "content" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "thread_id" "uuid",
    CONSTRAINT "chat_messages_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'assistant'::"text", 'system'::"text"])))
);

ALTER TABLE "public"."chat_messages" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."chat_threads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "title" "text" DEFAULT 'New chat'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."chat_threads" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."class_assignments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "teacher_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "artifact_id" "uuid",
    "focus" "text",
    "min_cards" integer DEFAULT 10 NOT NULL,
    "due_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "class_assignments_focus_check" CHECK (("char_length"("focus") <= 200)),
    CONSTRAINT "class_assignments_kind_check" CHECK (("kind" = ANY (ARRAY['quiz'::"text", 'viva'::"text", 'flashcards'::"text"]))),
    CONSTRAINT "class_assignments_min_cards_check" CHECK ((("min_cards" >= 1) AND ("min_cards" <= 200))),
    CONSTRAINT "class_assignments_title_check" CHECK ((("char_length"("title") >= 1) AND ("char_length"("title") <= 120)))
);

ALTER TABLE "public"."class_assignments" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."class_roster" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "roll_no" "text",
    "user_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "class_roster_name_check" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 60))),
    CONSTRAINT "class_roster_roll_no_check" CHECK (("char_length"("roll_no") <= 30))
);

ALTER TABLE "public"."class_roster" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."classes" (
    "course_id" "uuid" NOT NULL,
    "teacher_id" "uuid" NOT NULL,
    "join_code" "text" NOT NULL,
    "roster_required" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "classes_join_code_check" CHECK (("join_code" ~ '^[A-Z2-9]{6}$'::"text"))
);

ALTER TABLE "public"."classes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."concept_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "concept_id" "uuid" NOT NULL,
    "artifact_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."concept_links" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."concepts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "parent_id" "uuid",
    "description" "text",
    "level" integer DEFAULT 1 NOT NULL,
    "underlying_data" "jsonb"
);

ALTER TABLE "public"."concepts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."course_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '7 days'::interval) NOT NULL,
    "max_uses" integer,
    "use_count" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "course_invites_max_uses_check" CHECK ((("max_uses" IS NULL) OR ("max_uses" > 0)))
);

ALTER TABLE "public"."course_invites" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."course_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."course_members" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."course_templates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "university" "text" NOT NULL,
    "regulation" "text" DEFAULT ''::"text" NOT NULL,
    "code" "text" NOT NULL,
    "title" "text" NOT NULL,
    "department" "text",
    "semester" integer,
    "credits" numeric,
    "units" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "exam_pattern" "jsonb",
    "textbooks" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "origin" "text" DEFAULT 'student'::"text" NOT NULL,
    "created_by" "uuid",
    "source_document_id" "uuid",
    "reviewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "course_templates_origin_check" CHECK (("origin" = ANY (ARRAY['official'::"text", 'student'::"text"]))),
    CONSTRAINT "course_templates_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'approved'::"text", 'rejected'::"text"])))
);

ALTER TABLE "public"."course_templates" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."courses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "exam_date" "date",
    "exam_time" time without time zone,
    "template_id" "uuid",
    "college" "text"
);

ALTER TABLE "public"."courses" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."demo_settings" (
    "id" boolean DEFAULT true NOT NULL,
    "course_id" "uuid",
    "user_id" "uuid",
    "samples" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "demo_settings_id_check" CHECK ("id")
);

ALTER TABLE "public"."demo_settings" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."demo_usage" (
    "id" bigint NOT NULL,
    "visitor" "text" NOT NULL,
    "ip_hash" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."demo_usage" OWNER TO "postgres";

ALTER TABLE "public"."demo_usage" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."demo_usage_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE IF NOT EXISTS "public"."document_chunks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "document_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "chunk_index" integer NOT NULL,
    "content" "text" NOT NULL,
    "embedding" "public"."vector"(768),
    "page_ref" integer,
    "timestamp_ref" numeric,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "embedding_model" "text"
);

ALTER TABLE "public"."document_chunks" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."document_concepts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "document_id" "uuid" NOT NULL,
    "concept_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."document_concepts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "title" "text" NOT NULL,
    "storage_path" "text",
    "status" "text" DEFAULT 'uploaded'::"text" NOT NULL,
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_exam_paper" boolean DEFAULT false NOT NULL,
    "stage" "text",
    "progress" integer DEFAULT 0 NOT NULL,
    "processing_started_at" timestamp with time zone,
    "content_sha256" "text",
    "source_kind" "text",
    "source_url" "text",
    "duration_s" integer,
    "media_parts" "jsonb",
    "transcribe_cursor" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "documents_duration_s_check" CHECK (("duration_s" >= 0)),
    CONSTRAINT "documents_progress_range" CHECK ((("progress" >= 0) AND ("progress" <= 100))),
    CONSTRAINT "documents_source_kind_check" CHECK (("source_kind" = ANY (ARRAY['youtube'::"text", 'upload'::"text", 'url'::"text", 'recording'::"text"]))),
    CONSTRAINT "documents_source_url_check" CHECK (("char_length"("source_url") <= 2000)),
    CONSTRAINT "documents_status_check" CHECK (("status" = ANY (ARRAY['uploaded'::"text", 'processing'::"text", 'ready'::"text", 'error'::"text"]))),
    CONSTRAINT "documents_type_check" CHECK (("type" = ANY (ARRAY['pdf'::"text", 'docx'::"text", 'pptx'::"text", 'image'::"text", 'audio'::"text", 'video'::"text", 'note'::"text"])))
);

ALTER TABLE "public"."documents" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."exam_results" (
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "exam_date" "date" NOT NULL,
    "marks" numeric,
    "out_of" numeric,
    "felt" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "exam_results_felt_check" CHECK (("felt" = ANY (ARRAY['easy'::"text", 'ok'::"text", 'hard'::"text"]))),
    CONSTRAINT "exam_results_marks_check" CHECK (("marks" >= (0)::numeric)),
    CONSTRAINT "exam_results_notes_check" CHECK (("char_length"("notes") <= 1000)),
    CONSTRAINT "exam_results_out_of_check" CHECK (("out_of" > (0)::numeric))
);

ALTER TABLE "public"."exam_results" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."examiner_profiles" (
    "course_id" "uuid" NOT NULL,
    "profile" "jsonb" NOT NULL,
    "paper_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "built_by" "uuid",
    "built_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."examiner_profiles" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."flashcard_reviews" (
    "id" bigint NOT NULL,
    "user_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "card_id" "uuid" NOT NULL,
    "deck_id" "uuid" NOT NULL,
    "grade" integer,
    "reviewed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."flashcard_reviews" OWNER TO "postgres";

ALTER TABLE "public"."flashcard_reviews" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."flashcard_reviews_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE IF NOT EXISTS "public"."flashcards" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "deck_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "front" "text" NOT NULL,
    "back" "text" NOT NULL,
    "ease" numeric DEFAULT 2.5 NOT NULL,
    "interval_days" numeric DEFAULT 0 NOT NULL,
    "repetitions" integer DEFAULT 0 NOT NULL,
    "due_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "topic" "text" DEFAULT 'General'::"text" NOT NULL
);

ALTER TABLE "public"."flashcards" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."friendships" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "requester" "uuid" NOT NULL,
    "addressee" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "responded_at" timestamp with time zone,
    CONSTRAINT "friendships_check" CHECK (("requester" <> "addressee")),
    CONSTRAINT "friendships_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepted'::"text"])))
);

ALTER TABLE "public"."friendships" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."grading_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "source_document_id" "uuid",
    "question" "text" NOT NULL,
    "answer_transcript" "text" NOT NULL,
    "awarded_marks" numeric NOT NULL,
    "max_marks" numeric NOT NULL,
    "summary" "text" DEFAULT ''::"text" NOT NULL,
    "feedback" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "structure" "jsonb",
    "source" "text" DEFAULT 'photo'::"text" NOT NULL,
    "teacher_marks" numeric,
    "teacher_id" "uuid",
    "teacher_note" "text",
    "teacher_at" timestamp with time zone,
    CONSTRAINT "grading_attempts_awarded_marks_check" CHECK (("awarded_marks" >= (0)::numeric)),
    CONSTRAINT "grading_attempts_max_marks_check" CHECK (("max_marks" > (0)::numeric)),
    CONSTRAINT "grading_attempts_source_check" CHECK (("source" = ANY (ARRAY['photo'::"text", 'mock'::"text"]))),
    CONSTRAINT "grading_attempts_teacher_marks_check" CHECK (("teacher_marks" >= (0)::numeric)),
    CONSTRAINT "grading_attempts_teacher_note_check" CHECK (("char_length"("teacher_note") <= 500))
);

ALTER TABLE "public"."grading_attempts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."keepalive" (
    "id" integer NOT NULL
);

ALTER TABLE "public"."keepalive" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."live_answers" (
    "id" bigint NOT NULL,
    "game_id" "uuid" NOT NULL,
    "player_id" "uuid" NOT NULL,
    "idx" integer NOT NULL,
    "choice" integer,
    "correct" boolean NOT NULL,
    "elapsed_ms" integer NOT NULL,
    "points" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."live_answers" OWNER TO "postgres";

ALTER TABLE "public"."live_answers" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."live_answers_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE IF NOT EXISTS "public"."live_claims" (
    "token" "text" NOT NULL,
    "anon_user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."live_claims" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."live_games" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "host_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "course_id" "uuid",
    "title" "text" DEFAULT 'Live quiz'::"text" NOT NULL,
    "mode" "text" DEFAULT 'live'::"text" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "pin" "text",
    "current_index" integer DEFAULT '-1'::integer NOT NULL,
    "question_started_at" timestamp with time zone,
    "paused_at" timestamp with time zone,
    "opens_until" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "join_policy" "text" DEFAULT 'anyone'::"text" NOT NULL,
    "roster" "text"[],
    "join_locked" boolean DEFAULT false NOT NULL,
    "shuffle" boolean DEFAULT false NOT NULL,
    "auto_advance" integer,
    "expires_at" timestamp with time zone,
    CONSTRAINT "live_games_auto_advance_check" CHECK ((("auto_advance" IS NULL) OR (("auto_advance" >= 3) AND ("auto_advance" <= 60)))),
    CONSTRAINT "live_games_join_policy_check" CHECK (("join_policy" = ANY (ARRAY['anyone'::"text", 'accounts'::"text", 'roster'::"text"]))),
    CONSTRAINT "live_games_mode_check" CHECK (("mode" = ANY (ARRAY['live'::"text", 'self'::"text"]))),
    CONSTRAINT "live_games_pin_check" CHECK (("pin" ~ '^[0-9]{6}$'::"text")),
    CONSTRAINT "live_games_roster_size_check" CHECK ((("roster" IS NULL) OR ("cardinality"("roster") <= 300))),
    CONSTRAINT "live_games_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'lobby'::"text", 'question'::"text", 'reveal'::"text", 'finished'::"text"]))),
    CONSTRAINT "live_games_title_check" CHECK ((("char_length"("title") >= 1) AND ("char_length"("title") <= 120)))
);

ALTER TABLE "public"."live_games" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."live_join_attempts" (
    "user_id" "uuid" NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."live_join_attempts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."live_players" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "game_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "nickname" "text" NOT NULL,
    "score" integer DEFAULT 0 NOT NULL,
    "streak" integer DEFAULT 0 NOT NULL,
    "correct_count" integer DEFAULT 0 NOT NULL,
    "answered_count" integer DEFAULT 0 NOT NULL,
    "self_index" integer DEFAULT 0 NOT NULL,
    "self_served_at" timestamp with time zone,
    "kicked" boolean DEFAULT false NOT NULL,
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finished_at" timestamp with time zone,
    CONSTRAINT "live_players_nickname_check" CHECK ((("char_length"("nickname") >= 1) AND ("char_length"("nickname") <= 20)))
);

ALTER TABLE "public"."live_players" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."live_questions" (
    "game_id" "uuid" NOT NULL,
    "idx" integer NOT NULL,
    "prompt" "text" NOT NULL,
    "choices" "jsonb" NOT NULL,
    "correct" integer NOT NULL,
    "explanation" "text" DEFAULT ''::"text" NOT NULL,
    "citation" "jsonb",
    "time_limit" integer DEFAULT 20 NOT NULL,
    "ai_explanation" "text",
    CONSTRAINT "live_questions_check" CHECK ((("correct" >= 0) AND ("correct" < "jsonb_array_length"("choices")))),
    CONSTRAINT "live_questions_choices_check" CHECK ((("jsonb_typeof"("choices") = 'array'::"text") AND (("jsonb_array_length"("choices") >= 2) AND ("jsonb_array_length"("choices") <= 4)))),
    CONSTRAINT "live_questions_idx_check" CHECK (("idx" >= 0)),
    CONSTRAINT "live_questions_prompt_check" CHECK ((("char_length"("prompt") >= 1) AND ("char_length"("prompt") <= 1000))),
    CONSTRAINT "live_questions_time_limit_check" CHECK ((("time_limit" >= 5) AND ("time_limit" <= 120)))
);

ALTER TABLE "public"."live_questions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_doubt_replies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "doubt_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "body" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lore_doubt_replies_body_check" CHECK (("char_length"("body") <= 2000)),
    CONSTRAINT "lore_doubt_replies_kind_check" CHECK (("kind" = ANY (ARRAY['verify'::"text", 'correct'::"text", 'answer'::"text"])))
);

ALTER TABLE "public"."lore_doubt_replies" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_doubts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "college_key" "text" NOT NULL,
    "question" "text" NOT NULL,
    "ai_answer" "text",
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lore_doubts_question_check" CHECK ((("char_length"("question") >= 5) AND ("char_length"("question") <= 1000))),
    CONSTRAINT "lore_doubts_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'verified'::"text", 'corrected'::"text"])))
);

ALTER TABLE "public"."lore_doubts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_drop_answers" (
    "drop_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "day" "date" NOT NULL,
    "choice" integer NOT NULL,
    "correct" boolean NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."lore_drop_answers" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_drops" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "day" "date" NOT NULL,
    "topic" "text" NOT NULL,
    "question" "text" NOT NULL,
    "options" "jsonb" NOT NULL,
    "answer_index" integer NOT NULL,
    "explanation" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."lore_drops" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_shares" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "college_key" "text" NOT NULL,
    "document_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "lore_shares_kind_check" CHECK (("kind" = ANY (ARRAY['past_paper'::"text", 'notes'::"text"])))
);

ALTER TABLE "public"."lore_shares" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."lore_votes" (
    "share_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."lore_votes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."mastery_scores" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "concept_id" "uuid" NOT NULL,
    "score" numeric DEFAULT 0.5 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "mastery_scores_score_check" CHECK ((("score" >= (0)::numeric) AND ("score" <= (1)::numeric)))
);

ALTER TABLE "public"."mastery_scores" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."plan_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "concept_id" "uuid",
    "label" "text" NOT NULL,
    "day" "date" NOT NULL,
    "minutes" integer DEFAULT 0 NOT NULL,
    "outcome" "text" NOT NULL,
    "mastery_before" numeric,
    "mastery_after" numeric,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "plan_sessions_minutes_check" CHECK ((("minutes" >= 0) AND ("minutes" <= 600))),
    CONSTRAINT "plan_sessions_outcome_check" CHECK (("outcome" = ANY (ARRAY['good'::"text", 'ok'::"text", 'hard'::"text", 'skipped'::"text"])))
);

ALTER TABLE "public"."plan_sessions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."quiz_attempts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "quiz_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "score" numeric NOT NULL,
    "answers" "jsonb" NOT NULL,
    "taken_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."quiz_attempts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."reel_cards" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "reel_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "order_index" integer NOT NULL,
    "hook" "text" NOT NULL,
    "body" "text" NOT NULL,
    "visual_hint" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."reel_cards" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."referrals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "referrer" "uuid" NOT NULL,
    "referee" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "rewarded_at" timestamp with time zone,
    CONSTRAINT "referrals_check" CHECK (("referrer" <> "referee"))
);

ALTER TABLE "public"."referrals" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."room_channels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "kind" "text" DEFAULT 'talk'::"text" NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "room_channels_kind_check" CHECK (("kind" = ANY (ARRAY['talk'::"text", 'focus'::"text"]))),
    CONSTRAINT "room_channels_name_check" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 40)))
);

ALTER TABLE "public"."room_channels" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."streaks" (
    "user_id" "uuid" NOT NULL,
    "current_streak" integer DEFAULT 0 NOT NULL,
    "longest_streak" integer DEFAULT 0 NOT NULL,
    "xp" integer DEFAULT 0 NOT NULL,
    "last_active_at" "date"
);

ALTER TABLE "public"."streaks" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."study_artifacts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "content" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'generating'::"text" NOT NULL,
    "error_message" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "study_artifacts_kind_check" CHECK (("kind" = ANY (ARRAY['summary'::"text", 'flashcard_deck'::"text", 'quiz'::"text", 'formula_sheet'::"text", 'reel'::"text"]))),
    CONSTRAINT "study_artifacts_status_check" CHECK (("status" = ANY (ARRAY['generating'::"text", 'ready'::"text", 'error'::"text"])))
);

ALTER TABLE "public"."study_artifacts" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."study_availability" (
    "user_id" "uuid" NOT NULL,
    "weekday_minutes" integer DEFAULT 120 NOT NULL,
    "weekend_minutes" integer DEFAULT 240 NOT NULL,
    "weekday_start" time without time zone DEFAULT '18:00:00'::time without time zone NOT NULL,
    "weekend_start" time without time zone DEFAULT '10:00:00'::time without time zone NOT NULL,
    "session_minutes" integer DEFAULT 45 NOT NULL,
    "break_minutes" integer DEFAULT 10 NOT NULL,
    "blocked_dates" "date"[] DEFAULT '{}'::"date"[] NOT NULL,
    "time_zone" "text" DEFAULT 'Asia/Kolkata'::"text" NOT NULL,
    "calendar_token" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "study_availability_break_minutes_check" CHECK ((("break_minutes" >= 0) AND ("break_minutes" <= 60))),
    CONSTRAINT "study_availability_session_minutes_check" CHECK ((("session_minutes" >= 15) AND ("session_minutes" <= 120))),
    CONSTRAINT "study_availability_weekday_minutes_check" CHECK ((("weekday_minutes" >= 0) AND ("weekday_minutes" <= 960))),
    CONSTRAINT "study_availability_weekend_minutes_check" CHECK ((("weekend_minutes" >= 0) AND ("weekend_minutes" <= 960)))
);

ALTER TABLE "public"."study_availability" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."usage_events" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "usage_events_kind_check" CHECK ((("char_length"("kind") >= 1) AND ("char_length"("kind") <= 40)))
);

ALTER TABLE "public"."usage_events" OWNER TO "postgres";

CREATE SEQUENCE IF NOT EXISTS "public"."usage_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE "public"."usage_events_id_seq" OWNER TO "postgres";

ALTER SEQUENCE "public"."usage_events_id_seq" OWNED BY "public"."usage_events"."id";

CREATE TABLE IF NOT EXISTS "public"."viva_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "voice_session_id" "uuid",
    "style" "text" NOT NULL,
    "minutes" integer NOT NULL,
    "focus" "text",
    "language" "text" DEFAULT 'auto'::"text" NOT NULL,
    "consent_training" boolean DEFAULT false NOT NULL,
    "status" "text" DEFAULT 'planned'::"text" NOT NULL,
    "plan" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "report" "jsonb",
    "score" numeric,
    "max_score" numeric,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ended_at" timestamp with time zone,
    CONSTRAINT "viva_sessions_minutes_check" CHECK ((("minutes" >= 1) AND ("minutes" <= 30))),
    CONSTRAINT "viva_sessions_status_check" CHECK (("status" = ANY (ARRAY['planned'::"text", 'live'::"text", 'done'::"text"]))),
    CONSTRAINT "viva_sessions_style_check" CHECK (("style" = ANY (ARRAY['friendly'::"text", 'strict'::"text", 'rapid'::"text"])))
);

ALTER TABLE "public"."viva_sessions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."viva_turns" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "viva_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "plan_id" "text" NOT NULL,
    "kind" "text" DEFAULT 'main'::"text" NOT NULL,
    "question" "text" NOT NULL,
    "rubric" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "answer" "text" DEFAULT ''::"text" NOT NULL,
    "evaluation" "jsonb",
    "score" numeric,
    "max_score" numeric,
    "user_score" numeric,
    "user_feedback" "text",
    "teacher_score" numeric,
    "teacher_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "teacher_note" "text",
    "teacher_at" timestamp with time zone,
    CONSTRAINT "viva_turns_kind_check" CHECK (("kind" = ANY (ARRAY['main'::"text", 'probe'::"text", 'harder'::"text"]))),
    CONSTRAINT "viva_turns_teacher_note_check" CHECK (("char_length"("teacher_note") <= 500))
);

ALTER TABLE "public"."viva_turns" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."voice_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "mode" "text" DEFAULT 'tutor'::"text" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ended_at" timestamp with time zone,
    "seconds" integer,
    "thread_id" "uuid"
);

ALTER TABLE "public"."voice_sessions" OWNER TO "postgres";

ALTER TABLE ONLY "public"."usage_events" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."usage_events_id_seq"'::"regclass");

ALTER TABLE ONLY "ops"."applied_migrations"
    ADD CONSTRAINT "applied_migrations_pkey" PRIMARY KEY ("name");

ALTER TABLE ONLY "public"."battle_sessions"
    ADD CONSTRAINT "battle_sessions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."chat_threads"
    ADD CONSTRAINT "chat_threads_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."class_assignments"
    ADD CONSTRAINT "class_assignments_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."class_roster"
    ADD CONSTRAINT "class_roster_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."classes"
    ADD CONSTRAINT "classes_join_code_key" UNIQUE ("join_code");

ALTER TABLE ONLY "public"."classes"
    ADD CONSTRAINT "classes_pkey" PRIMARY KEY ("course_id");

ALTER TABLE ONLY "public"."concept_links"
    ADD CONSTRAINT "concept_links_concept_id_artifact_id_key" UNIQUE ("concept_id", "artifact_id");

ALTER TABLE ONLY "public"."concept_links"
    ADD CONSTRAINT "concept_links_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."concepts"
    ADD CONSTRAINT "concepts_course_id_name_key" UNIQUE ("course_id", "name");

ALTER TABLE ONLY "public"."concepts"
    ADD CONSTRAINT "concepts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."course_invites"
    ADD CONSTRAINT "course_invites_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."course_members"
    ADD CONSTRAINT "course_members_course_id_user_id_key" UNIQUE ("course_id", "user_id");

ALTER TABLE ONLY "public"."course_members"
    ADD CONSTRAINT "course_members_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."course_templates"
    ADD CONSTRAINT "course_templates_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."courses"
    ADD CONSTRAINT "courses_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."demo_settings"
    ADD CONSTRAINT "demo_settings_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."demo_usage"
    ADD CONSTRAINT "demo_usage_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."document_chunks"
    ADD CONSTRAINT "document_chunks_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."document_concepts"
    ADD CONSTRAINT "document_concepts_document_id_concept_id_key" UNIQUE ("document_id", "concept_id");

ALTER TABLE ONLY "public"."document_concepts"
    ADD CONSTRAINT "document_concepts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."exam_results"
    ADD CONSTRAINT "exam_results_pkey" PRIMARY KEY ("user_id", "course_id", "exam_date");

ALTER TABLE ONLY "public"."examiner_profiles"
    ADD CONSTRAINT "examiner_profiles_pkey" PRIMARY KEY ("course_id");

ALTER TABLE ONLY "public"."flashcard_reviews"
    ADD CONSTRAINT "flashcard_reviews_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."flashcards"
    ADD CONSTRAINT "flashcards_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."friendships"
    ADD CONSTRAINT "friendships_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."grading_attempts"
    ADD CONSTRAINT "grading_attempts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."ingest_jobs"
    ADD CONSTRAINT "ingest_jobs_document_id_key" UNIQUE ("document_id");

ALTER TABLE ONLY "public"."ingest_jobs"
    ADD CONSTRAINT "ingest_jobs_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."keepalive"
    ADD CONSTRAINT "keepalive_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."live_answers"
    ADD CONSTRAINT "live_answers_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."live_answers"
    ADD CONSTRAINT "live_answers_player_id_idx_key" UNIQUE ("player_id", "idx");

ALTER TABLE ONLY "public"."live_claims"
    ADD CONSTRAINT "live_claims_pkey" PRIMARY KEY ("token");

ALTER TABLE ONLY "public"."live_games"
    ADD CONSTRAINT "live_games_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."live_players"
    ADD CONSTRAINT "live_players_game_id_user_id_key" UNIQUE ("game_id", "user_id");

ALTER TABLE ONLY "public"."live_players"
    ADD CONSTRAINT "live_players_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."live_questions"
    ADD CONSTRAINT "live_questions_pkey" PRIMARY KEY ("game_id", "idx");

ALTER TABLE ONLY "public"."lore_doubt_replies"
    ADD CONSTRAINT "lore_doubt_replies_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."lore_doubts"
    ADD CONSTRAINT "lore_doubts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."lore_drop_answers"
    ADD CONSTRAINT "lore_drop_answers_pkey" PRIMARY KEY ("drop_id", "user_id");

ALTER TABLE ONLY "public"."lore_drops"
    ADD CONSTRAINT "lore_drops_code_day_key" UNIQUE ("code", "day");

ALTER TABLE ONLY "public"."lore_drops"
    ADD CONSTRAINT "lore_drops_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."lore_shares"
    ADD CONSTRAINT "lore_shares_document_id_college_key_key" UNIQUE ("document_id", "college_key");

ALTER TABLE ONLY "public"."lore_shares"
    ADD CONSTRAINT "lore_shares_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."lore_votes"
    ADD CONSTRAINT "lore_votes_pkey" PRIMARY KEY ("share_id", "user_id");

ALTER TABLE ONLY "public"."mastery_scores"
    ADD CONSTRAINT "mastery_scores_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."mastery_scores"
    ADD CONSTRAINT "mastery_scores_user_id_concept_id_key" UNIQUE ("user_id", "concept_id");

ALTER TABLE ONLY "public"."plan_sessions"
    ADD CONSTRAINT "plan_sessions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id");

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_referral_code_key" UNIQUE ("referral_code");

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_username_key" UNIQUE ("username");

ALTER TABLE ONLY "public"."quiz_attempts"
    ADD CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."reel_cards"
    ADD CONSTRAINT "reel_cards_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referee_key" UNIQUE ("referee");

ALTER TABLE ONLY "public"."room_channels"
    ADD CONSTRAINT "room_channels_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."streaks"
    ADD CONSTRAINT "streaks_pkey" PRIMARY KEY ("user_id");

ALTER TABLE ONLY "public"."study_artifacts"
    ADD CONSTRAINT "study_artifacts_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."study_availability"
    ADD CONSTRAINT "study_availability_calendar_token_key" UNIQUE ("calendar_token");

ALTER TABLE ONLY "public"."study_availability"
    ADD CONSTRAINT "study_availability_pkey" PRIMARY KEY ("user_id");

ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."viva_sessions"
    ADD CONSTRAINT "viva_sessions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."viva_turns"
    ADD CONSTRAINT "viva_turns_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."voice_sessions"
    ADD CONSTRAINT "voice_sessions_pkey" PRIMARY KEY ("id");

CREATE INDEX "battle_sessions_course_id_idx" ON "public"."battle_sessions" USING "btree" ("course_id");

CREATE INDEX "chat_messages_course_created_idx" ON "public"."chat_messages" USING "btree" ("course_id", "created_at");

CREATE INDEX "chat_messages_course_idx" ON "public"."chat_messages" USING "btree" ("course_id", "user_id", "created_at");

CREATE INDEX "chat_messages_thread_idx" ON "public"."chat_messages" USING "btree" ("thread_id", "created_at");

CREATE INDEX "chat_threads_course_user_idx" ON "public"."chat_threads" USING "btree" ("course_id", "user_id", "updated_at" DESC);

CREATE INDEX "chat_threads_user_recent_idx" ON "public"."chat_threads" USING "btree" ("user_id", "updated_at" DESC);

CREATE INDEX "class_assignments_course_idx" ON "public"."class_assignments" USING "btree" ("course_id", "created_at" DESC);

CREATE UNIQUE INDEX "class_roster_name_idx" ON "public"."class_roster" USING "btree" ("course_id", "lower"("name"));

CREATE UNIQUE INDEX "class_roster_user_idx" ON "public"."class_roster" USING "btree" ("course_id", "user_id") WHERE ("user_id" IS NOT NULL);

CREATE INDEX "classes_teacher_idx" ON "public"."classes" USING "btree" ("teacher_id");

CREATE INDEX "concepts_course_id_idx" ON "public"."concepts" USING "btree" ("course_id");

CREATE INDEX "concepts_course_user_idx" ON "public"."concepts" USING "btree" ("course_id", "user_id");

CREATE INDEX "concepts_parent_idx" ON "public"."concepts" USING "btree" ("parent_id");

CREATE INDEX "course_members_user_id_idx" ON "public"."course_members" USING "btree" ("user_id");

CREATE UNIQUE INDEX "course_templates_approved_key" ON "public"."course_templates" USING "btree" ("lower"("university"), "lower"("regulation"), "upper"("code")) WHERE ("status" = 'approved'::"text");

CREATE INDEX "course_templates_code_idx" ON "public"."course_templates" USING "btree" ("upper"("code"));

CREATE INDEX "courses_template_id_idx" ON "public"."courses" USING "btree" ("template_id") WHERE ("template_id" IS NOT NULL);

CREATE INDEX "demo_usage_created_idx" ON "public"."demo_usage" USING "btree" ("created_at" DESC);

CREATE INDEX "demo_usage_ip_idx" ON "public"."demo_usage" USING "btree" ("ip_hash", "created_at" DESC);

CREATE INDEX "demo_usage_visitor_idx" ON "public"."demo_usage" USING "btree" ("visitor", "created_at" DESC);

CREATE INDEX "document_chunks_document_id_idx" ON "public"."document_chunks" USING "btree" ("document_id");

CREATE INDEX "document_chunks_embedding_idx" ON "public"."document_chunks" USING "hnsw" ("embedding" "public"."vector_cosine_ops");

CREATE INDEX "document_chunks_pending_embedding_idx" ON "public"."document_chunks" USING "btree" ("document_id", "chunk_index") WHERE ("embedding" IS NULL);

CREATE INDEX "document_concepts_concept_id_idx" ON "public"."document_concepts" USING "btree" ("concept_id");

CREATE INDEX "document_concepts_document_id_idx" ON "public"."document_concepts" USING "btree" ("document_id");

CREATE INDEX "documents_course_id_idx" ON "public"."documents" USING "btree" ("course_id");

CREATE INDEX "documents_course_sha256_ready_idx" ON "public"."documents" USING "btree" ("course_id", "content_sha256") WHERE (("content_sha256" IS NOT NULL) AND ("status" = 'ready'::"text"));

CREATE INDEX "documents_storage_path_idx" ON "public"."documents" USING "btree" ("storage_path") WHERE ("storage_path" IS NOT NULL);

CREATE INDEX "documents_user_sha256_idx" ON "public"."documents" USING "btree" ("user_id", "content_sha256") WHERE ("content_sha256" IS NOT NULL);

CREATE INDEX "flashcard_reviews_user_idx" ON "public"."flashcard_reviews" USING "btree" ("user_id", "deck_id", "reviewed_at" DESC);

CREATE INDEX "flashcards_deck_id_idx" ON "public"."flashcards" USING "btree" ("deck_id");

CREATE INDEX "flashcards_due_at_idx" ON "public"."flashcards" USING "btree" ("user_id", "due_at");

CREATE INDEX "flashcards_user_due_idx" ON "public"."flashcards" USING "btree" ("user_id", "due_at");

CREATE INDEX "friendships_addressee_idx" ON "public"."friendships" USING "btree" ("addressee");

CREATE UNIQUE INDEX "friendships_pair_uidx" ON "public"."friendships" USING "btree" (LEAST("requester", "addressee"), GREATEST("requester", "addressee"));

CREATE INDEX "grading_attempts_user_course_idx" ON "public"."grading_attempts" USING "btree" ("user_id", "course_id", "created_at" DESC);

CREATE INDEX "ingest_jobs_runnable_idx" ON "public"."ingest_jobs" USING "btree" ("run_after") WHERE ("status" = ANY (ARRAY['queued'::"text", 'running'::"text"]));

CREATE INDEX "live_answers_game_idx" ON "public"."live_answers" USING "btree" ("game_id", "idx");

CREATE INDEX "live_games_host_idx" ON "public"."live_games" USING "btree" ("host_id", "created_at" DESC);

CREATE UNIQUE INDEX "live_games_open_pin_idx" ON "public"."live_games" USING "btree" ("pin") WHERE ("status" = ANY (ARRAY['lobby'::"text", 'question'::"text", 'reveal'::"text"]));

CREATE INDEX "live_join_attempts_user_idx" ON "public"."live_join_attempts" USING "btree" ("user_id", "at" DESC);

CREATE UNIQUE INDEX "live_players_nickname_idx" ON "public"."live_players" USING "btree" ("game_id", "lower"("nickname"));

CREATE INDEX "live_players_user_idx" ON "public"."live_players" USING "btree" ("user_id");

CREATE INDEX "lore_doubt_replies_doubt_idx" ON "public"."lore_doubt_replies" USING "btree" ("doubt_id", "created_at");

CREATE UNIQUE INDEX "lore_doubt_replies_one_verify" ON "public"."lore_doubt_replies" USING "btree" ("doubt_id", "user_id") WHERE ("kind" = 'verify'::"text");

CREATE INDEX "lore_doubts_group_idx" ON "public"."lore_doubts" USING "btree" ("code", "college_key", "created_at" DESC);

CREATE INDEX "lore_drop_answers_user_idx" ON "public"."lore_drop_answers" USING "btree" ("user_id", "day" DESC);

CREATE INDEX "lore_shares_group_idx" ON "public"."lore_shares" USING "btree" ("code", "college_key", "created_at" DESC);

CREATE INDEX "mastery_scores_user_updated_idx" ON "public"."mastery_scores" USING "btree" ("user_id", "updated_at" DESC);

CREATE INDEX "plan_sessions_user_day_idx" ON "public"."plan_sessions" USING "btree" ("user_id", "day" DESC);

CREATE INDEX "profiles_college_idx" ON "public"."profiles" USING "btree" ("lower"("college"));

CREATE INDEX "quiz_attempts_quiz_id_idx" ON "public"."quiz_attempts" USING "btree" ("quiz_id");

CREATE INDEX "quiz_attempts_user_taken_idx" ON "public"."quiz_attempts" USING "btree" ("user_id", "taken_at" DESC);

CREATE INDEX "reel_cards_reel_id_idx" ON "public"."reel_cards" USING "btree" ("reel_id", "order_index");

CREATE INDEX "referrals_referrer_idx" ON "public"."referrals" USING "btree" ("referrer");

CREATE INDEX "room_channels_course_idx" ON "public"."room_channels" USING "btree" ("course_id", "position");

CREATE INDEX "study_artifacts_course_created_idx" ON "public"."study_artifacts" USING "btree" ("course_id", "created_at" DESC);

CREATE INDEX "study_artifacts_course_id_idx" ON "public"."study_artifacts" USING "btree" ("course_id");

CREATE INDEX "usage_events_user_kind_created_idx" ON "public"."usage_events" USING "btree" ("user_id", "kind", "created_at" DESC);

CREATE INDEX "viva_sessions_user_idx" ON "public"."viva_sessions" USING "btree" ("user_id", "created_at" DESC);

CREATE INDEX "viva_turns_viva_idx" ON "public"."viva_turns" USING "btree" ("viva_id", "seq");

CREATE INDEX "voice_sessions_user_started_idx" ON "public"."voice_sessions" USING "btree" ("user_id", "started_at" DESC);

CREATE OR REPLACE TRIGGER "chat_messages_touch_thread" AFTER INSERT ON "public"."chat_messages" FOR EACH ROW EXECUTE FUNCTION "public"."touch_chat_thread"();

CREATE OR REPLACE TRIGGER "documents_guard_media_columns" BEFORE INSERT OR UPDATE ON "public"."documents" FOR EACH ROW EXECUTE FUNCTION "public"."guard_document_media_columns"();

CREATE OR REPLACE TRIGGER "documents_guard_worker_columns" BEFORE INSERT OR UPDATE ON "public"."documents" FOR EACH ROW EXECUTE FUNCTION "public"."guard_document_worker_columns"();

ALTER TABLE ONLY "public"."battle_sessions"
    ADD CONSTRAINT "battle_sessions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."battle_sessions"
    ADD CONSTRAINT "battle_sessions_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."battle_sessions"
    ADD CONSTRAINT "battle_sessions_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."battle_sessions"
    ADD CONSTRAINT "battle_sessions_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."chat_threads"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_threads"
    ADD CONSTRAINT "chat_threads_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."chat_threads"
    ADD CONSTRAINT "chat_threads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."class_assignments"
    ADD CONSTRAINT "class_assignments_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "public"."study_artifacts"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."class_assignments"
    ADD CONSTRAINT "class_assignments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."classes"("course_id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."class_assignments"
    ADD CONSTRAINT "class_assignments_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."class_roster"
    ADD CONSTRAINT "class_roster_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."classes"("course_id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."class_roster"
    ADD CONSTRAINT "class_roster_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."classes"
    ADD CONSTRAINT "classes_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."classes"
    ADD CONSTRAINT "classes_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concept_links"
    ADD CONSTRAINT "concept_links_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concept_links"
    ADD CONSTRAINT "concept_links_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concept_links"
    ADD CONSTRAINT "concept_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concepts"
    ADD CONSTRAINT "concepts_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concepts"
    ADD CONSTRAINT "concepts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."concepts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."concepts"
    ADD CONSTRAINT "concepts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."course_invites"
    ADD CONSTRAINT "course_invites_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."course_invites"
    ADD CONSTRAINT "course_invites_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."course_members"
    ADD CONSTRAINT "course_members_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."course_members"
    ADD CONSTRAINT "course_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."course_templates"
    ADD CONSTRAINT "course_templates_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."course_templates"
    ADD CONSTRAINT "course_templates_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."courses"
    ADD CONSTRAINT "courses_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "public"."course_templates"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."courses"
    ADD CONSTRAINT "courses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."demo_settings"
    ADD CONSTRAINT "demo_settings_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."demo_settings"
    ADD CONSTRAINT "demo_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."document_chunks"
    ADD CONSTRAINT "document_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."document_chunks"
    ADD CONSTRAINT "document_chunks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."document_concepts"
    ADD CONSTRAINT "document_concepts_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."document_concepts"
    ADD CONSTRAINT "document_concepts_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."document_concepts"
    ADD CONSTRAINT "document_concepts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."exam_results"
    ADD CONSTRAINT "exam_results_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."exam_results"
    ADD CONSTRAINT "exam_results_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."examiner_profiles"
    ADD CONSTRAINT "examiner_profiles_built_by_fkey" FOREIGN KEY ("built_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."examiner_profiles"
    ADD CONSTRAINT "examiner_profiles_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."flashcard_reviews"
    ADD CONSTRAINT "flashcard_reviews_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "public"."flashcards"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."flashcard_reviews"
    ADD CONSTRAINT "flashcard_reviews_deck_id_fkey" FOREIGN KEY ("deck_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."flashcard_reviews"
    ADD CONSTRAINT "flashcard_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."flashcards"
    ADD CONSTRAINT "flashcards_deck_id_fkey" FOREIGN KEY ("deck_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."flashcards"
    ADD CONSTRAINT "flashcards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."friendships"
    ADD CONSTRAINT "friendships_addressee_fkey" FOREIGN KEY ("addressee") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."friendships"
    ADD CONSTRAINT "friendships_requester_fkey" FOREIGN KEY ("requester") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."grading_attempts"
    ADD CONSTRAINT "grading_attempts_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."grading_attempts"
    ADD CONSTRAINT "grading_attempts_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."grading_attempts"
    ADD CONSTRAINT "grading_attempts_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."grading_attempts"
    ADD CONSTRAINT "grading_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."ingest_jobs"
    ADD CONSTRAINT "ingest_jobs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."ingest_jobs"
    ADD CONSTRAINT "ingest_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_answers"
    ADD CONSTRAINT "live_answers_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "public"."live_games"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_answers"
    ADD CONSTRAINT "live_answers_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "public"."live_players"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_claims"
    ADD CONSTRAINT "live_claims_anon_user_id_fkey" FOREIGN KEY ("anon_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_games"
    ADD CONSTRAINT "live_games_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."live_games"
    ADD CONSTRAINT "live_games_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_players"
    ADD CONSTRAINT "live_players_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "public"."live_games"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_players"
    ADD CONSTRAINT "live_players_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."live_questions"
    ADD CONSTRAINT "live_questions_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "public"."live_games"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_doubt_replies"
    ADD CONSTRAINT "lore_doubt_replies_doubt_id_fkey" FOREIGN KEY ("doubt_id") REFERENCES "public"."lore_doubts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_doubt_replies"
    ADD CONSTRAINT "lore_doubt_replies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_doubts"
    ADD CONSTRAINT "lore_doubts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_drop_answers"
    ADD CONSTRAINT "lore_drop_answers_drop_id_fkey" FOREIGN KEY ("drop_id") REFERENCES "public"."lore_drops"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_drop_answers"
    ADD CONSTRAINT "lore_drop_answers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_shares"
    ADD CONSTRAINT "lore_shares_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_shares"
    ADD CONSTRAINT "lore_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_votes"
    ADD CONSTRAINT "lore_votes_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "public"."lore_shares"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."lore_votes"
    ADD CONSTRAINT "lore_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."mastery_scores"
    ADD CONSTRAINT "mastery_scores_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."mastery_scores"
    ADD CONSTRAINT "mastery_scores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."plan_sessions"
    ADD CONSTRAINT "plan_sessions_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."plan_sessions"
    ADD CONSTRAINT "plan_sessions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."plan_sessions"
    ADD CONSTRAINT "plan_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."quiz_attempts"
    ADD CONSTRAINT "quiz_attempts_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."quiz_attempts"
    ADD CONSTRAINT "quiz_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."reel_cards"
    ADD CONSTRAINT "reel_cards_reel_id_fkey" FOREIGN KEY ("reel_id") REFERENCES "public"."study_artifacts"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."reel_cards"
    ADD CONSTRAINT "reel_cards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referee_fkey" FOREIGN KEY ("referee") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."referrals"
    ADD CONSTRAINT "referrals_referrer_fkey" FOREIGN KEY ("referrer") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."room_channels"
    ADD CONSTRAINT "room_channels_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."room_channels"
    ADD CONSTRAINT "room_channels_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."streaks"
    ADD CONSTRAINT "streaks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."study_artifacts"
    ADD CONSTRAINT "study_artifacts_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."study_artifacts"
    ADD CONSTRAINT "study_artifacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."study_availability"
    ADD CONSTRAINT "study_availability_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."usage_events"
    ADD CONSTRAINT "usage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."viva_sessions"
    ADD CONSTRAINT "viva_sessions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."viva_sessions"
    ADD CONSTRAINT "viva_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."viva_sessions"
    ADD CONSTRAINT "viva_sessions_voice_session_id_fkey" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."viva_turns"
    ADD CONSTRAINT "viva_turns_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."viva_turns"
    ADD CONSTRAINT "viva_turns_viva_id_fkey" FOREIGN KEY ("viva_id") REFERENCES "public"."viva_sessions"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."voice_sessions"
    ADD CONSTRAINT "voice_sessions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."voice_sessions"
    ADD CONSTRAINT "voice_sessions_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "public"."chat_threads"("id") ON DELETE SET NULL;

ALTER TABLE ONLY "public"."voice_sessions"
    ADD CONSTRAINT "voice_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE "public"."battle_sessions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "battle_sessions_host_insert" ON "public"."battle_sessions" FOR INSERT WITH CHECK ((("auth"."uid"() = "host_id") AND ("guest_id" IS NULL) AND ("status" = 'waiting'::"text") AND ("scores" = '{}'::"jsonb") AND (EXISTS ( SELECT 1
   FROM "public"."study_artifacts" "a"
  WHERE (("a"."id" = "battle_sessions"."quiz_id") AND ("a"."course_id" = "battle_sessions"."course_id") AND ("a"."kind" = 'quiz'::"text") AND ("a"."status" = 'ready'::"text"))))));

CREATE POLICY "battle_sessions_select" ON "public"."battle_sessions" FOR SELECT USING (true);

ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "chat_messages_owner_all" ON "public"."chat_messages" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."chat_threads" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "chat_threads_owner_delete" ON "public"."chat_threads" FOR DELETE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

CREATE POLICY "chat_threads_owner_insert" ON "public"."chat_threads" FOR INSERT WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND "public"."is_course_participant"("course_id", ( SELECT "auth"."uid"() AS "uid"))));

CREATE POLICY "chat_threads_owner_select" ON "public"."chat_threads" FOR SELECT USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

CREATE POLICY "chat_threads_owner_update" ON "public"."chat_threads" FOR UPDATE USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

ALTER TABLE "public"."class_assignments" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "class_assignments: participants read" ON "public"."class_assignments" FOR SELECT TO "authenticated" USING ("public"."is_course_participant"("course_id", ( SELECT "auth"."uid"() AS "uid")));

ALTER TABLE "public"."class_roster" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "class_roster: teacher or self read" ON "public"."class_roster" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_course_owner"("course_id", ( SELECT "auth"."uid"() AS "uid"))));

ALTER TABLE "public"."classes" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "classes: participants read" ON "public"."classes" FOR SELECT TO "authenticated" USING ("public"."is_course_participant"("course_id", ( SELECT "auth"."uid"() AS "uid")));

ALTER TABLE "public"."concept_links" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "concept_links_member_select" ON "public"."concept_links" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."concepts" "c"
  WHERE (("c"."id" = "concept_links"."concept_id") AND "public"."is_course_member"("c"."course_id", "auth"."uid"())))));

CREATE POLICY "concept_links_owner_all" ON "public"."concept_links" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."concepts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "concepts_member_select" ON "public"."concepts" FOR SELECT USING ("public"."is_course_member"("course_id", "auth"."uid"()));

CREATE POLICY "concepts_owner_all" ON "public"."concepts" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."course_invites" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "course_invites_owner_insert" ON "public"."course_invites" FOR INSERT WITH CHECK ((("auth"."uid"() = "created_by") AND "public"."is_course_owner"("course_id", "auth"."uid"())));

CREATE POLICY "course_invites_select" ON "public"."course_invites" FOR SELECT USING ((("auth"."uid"() = "created_by") OR "public"."is_course_owner"("course_id", "auth"."uid"())));

ALTER TABLE "public"."course_members" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "course_members_owner_delete" ON "public"."course_members" FOR DELETE USING ("public"."is_course_owner"("course_id", "auth"."uid"()));

CREATE POLICY "course_members_select" ON "public"."course_members" FOR SELECT USING ((("auth"."uid"() = "user_id") OR "public"."is_course_owner"("course_id", "auth"."uid"())));

CREATE POLICY "course_members_self_delete" ON "public"."course_members" FOR DELETE USING (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."course_templates" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "course_templates_read" ON "public"."course_templates" FOR SELECT TO "authenticated" USING ((("status" = 'approved'::"text") OR ("created_by" = "auth"."uid"())));

ALTER TABLE "public"."courses" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "courses_member_select" ON "public"."courses" FOR SELECT USING ("public"."is_course_member"("id", "auth"."uid"()));

CREATE POLICY "courses_owner_all" ON "public"."courses" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."demo_settings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."demo_usage" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."document_chunks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "document_chunks_member_select" ON "public"."document_chunks" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."documents" "d"
  WHERE (("d"."id" = "document_chunks"."document_id") AND "public"."is_course_participant"("d"."course_id", "auth"."uid"())))));

CREATE POLICY "document_chunks_uploader_select" ON "public"."document_chunks" FOR SELECT USING (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."document_concepts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "document_concepts_owner_all" ON "public"."document_concepts" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."documents" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "documents_member_select" ON "public"."documents" FOR SELECT USING ("public"."is_course_participant"("course_id", "auth"."uid"()));

CREATE POLICY "documents_uploader_delete" ON "public"."documents" FOR DELETE USING (("auth"."uid"() = "user_id"));

CREATE POLICY "documents_uploader_insert" ON "public"."documents" FOR INSERT WITH CHECK ((("auth"."uid"() = "user_id") AND "public"."is_course_participant"("course_id", "auth"."uid"()) AND (("storage_path" IS NULL) OR ("split_part"("storage_path", '/'::"text", 1) = ("auth"."uid"())::"text"))));

CREATE POLICY "documents_uploader_select" ON "public"."documents" FOR SELECT USING (("auth"."uid"() = "user_id"));

CREATE POLICY "documents_uploader_update" ON "public"."documents" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK ((("auth"."uid"() = "user_id") AND "public"."is_course_participant"("course_id", "auth"."uid"()) AND (("storage_path" IS NULL) OR ("split_part"("storage_path", '/'::"text", 1) = ("auth"."uid"())::"text"))));

ALTER TABLE "public"."exam_results" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "exam_results_owner_all" ON "public"."exam_results" USING (("auth"."uid"() = "user_id")) WITH CHECK ((("auth"."uid"() = "user_id") AND "public"."is_course_participant"("course_id", "auth"."uid"())));

ALTER TABLE "public"."examiner_profiles" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "examiner_profiles_participant_insert" ON "public"."examiner_profiles" FOR INSERT WITH CHECK (("public"."is_course_participant"("course_id", "auth"."uid"()) AND ("built_by" = "auth"."uid"())));

CREATE POLICY "examiner_profiles_participant_select" ON "public"."examiner_profiles" FOR SELECT USING ("public"."is_course_participant"("course_id", "auth"."uid"()));

CREATE POLICY "examiner_profiles_participant_update" ON "public"."examiner_profiles" FOR UPDATE USING ("public"."is_course_participant"("course_id", "auth"."uid"())) WITH CHECK (("public"."is_course_participant"("course_id", "auth"."uid"()) AND ("built_by" = "auth"."uid"())));

ALTER TABLE "public"."flashcard_reviews" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "flashcard_reviews: own insert" ON "public"."flashcard_reviews" FOR INSERT TO "authenticated" WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));

CREATE POLICY "flashcard_reviews: own read" ON "public"."flashcard_reviews" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));

ALTER TABLE "public"."flashcards" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "flashcards_member_review" ON "public"."flashcards" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."study_artifacts" "a"
  WHERE (("a"."id" = "flashcards"."deck_id") AND "public"."is_course_member"("a"."course_id", "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."study_artifacts" "a"
  WHERE (("a"."id" = "flashcards"."deck_id") AND "public"."is_course_member"("a"."course_id", "auth"."uid"())))));

CREATE POLICY "flashcards_member_select" ON "public"."flashcards" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."study_artifacts" "a"
  WHERE (("a"."id" = "flashcards"."deck_id") AND "public"."is_course_member"("a"."course_id", "auth"."uid"())))));

CREATE POLICY "flashcards_owner_all" ON "public"."flashcards" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."friendships" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "friendships_select_own" ON "public"."friendships" FOR SELECT TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "requester") OR (( SELECT "auth"."uid"() AS "uid") = "addressee")));

ALTER TABLE "public"."grading_attempts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "grading_attempts_owner_all" ON "public"."grading_attempts" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."ingest_jobs" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "ingest_jobs_owner_select" ON "public"."ingest_jobs" FOR SELECT USING (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."keepalive" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."live_answers" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "live_answers_select" ON "public"."live_answers" FOR SELECT USING (("public"."is_live_host"("game_id") OR ("player_id" IN ( SELECT "live_players"."id"
   FROM "public"."live_players"
  WHERE ("live_players"."user_id" = "auth"."uid"())))));

ALTER TABLE "public"."live_claims" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."live_games" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "live_games_delete" ON "public"."live_games" FOR DELETE USING (("host_id" = "auth"."uid"()));

CREATE POLICY "live_games_insert" ON "public"."live_games" FOR INSERT WITH CHECK ((("host_id" = "auth"."uid"()) AND (NOT "public"."is_anonymous_user"())));

CREATE POLICY "live_games_select" ON "public"."live_games" FOR SELECT USING ((("host_id" = "auth"."uid"()) OR "public"."is_live_player"("id")));

CREATE POLICY "live_games_update" ON "public"."live_games" FOR UPDATE USING (("host_id" = "auth"."uid"())) WITH CHECK (("host_id" = "auth"."uid"()));

ALTER TABLE "public"."live_join_attempts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."live_players" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "live_players_host_update" ON "public"."live_players" FOR UPDATE USING ("public"."is_live_host"("game_id")) WITH CHECK ("public"."is_live_host"("game_id"));

CREATE POLICY "live_players_select" ON "public"."live_players" FOR SELECT USING ((("user_id" = "auth"."uid"()) OR "public"."is_live_host"("game_id")));

ALTER TABLE "public"."live_questions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "live_questions_host" ON "public"."live_questions" USING ("public"."is_live_host"("game_id")) WITH CHECK ("public"."is_live_host"("game_id"));

ALTER TABLE "public"."lore_doubt_replies" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."lore_doubts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."lore_drop_answers" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."lore_drops" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."lore_shares" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."lore_votes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."mastery_scores" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "mastery_scores_owner_all" ON "public"."mastery_scores" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."plan_sessions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "plan_sessions_owner_all" ON "public"."plan_sessions" USING (("auth"."uid"() = "user_id")) WITH CHECK ((("auth"."uid"() = "user_id") AND "public"."is_course_participant"("course_id", "auth"."uid"())));

ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles_select_own" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

CREATE POLICY "profiles_update_own" ON "public"."profiles" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

ALTER TABLE "public"."quiz_attempts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "quiz_attempts_owner_all" ON "public"."quiz_attempts" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

CREATE POLICY "read keepalive" ON "public"."keepalive" FOR SELECT USING (true);

ALTER TABLE "public"."reel_cards" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "reel_cards_member_select" ON "public"."reel_cards" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."study_artifacts" "a"
  WHERE (("a"."id" = "reel_cards"."reel_id") AND "public"."is_course_member"("a"."course_id", "auth"."uid"())))));

CREATE POLICY "reel_cards_owner_all" ON "public"."reel_cards" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."referrals" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "referrals_select_own" ON "public"."referrals" FOR SELECT TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "referrer") OR (( SELECT "auth"."uid"() AS "uid") = "referee")));

ALTER TABLE "public"."room_channels" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "room_channels: read in course" ON "public"."room_channels" FOR SELECT TO "authenticated" USING (("public"."is_course_owner"("course_id", "auth"."uid"()) OR "public"."is_course_member"("course_id", "auth"."uid"())));

ALTER TABLE "public"."streaks" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "streaks_owner_all" ON "public"."streaks" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."study_artifacts" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "study_artifacts_member_select" ON "public"."study_artifacts" FOR SELECT USING ("public"."is_course_member"("course_id", "auth"."uid"()));

CREATE POLICY "study_artifacts_owner_all" ON "public"."study_artifacts" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."study_availability" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "study_availability_owner_all" ON "public"."study_availability" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."usage_events" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "usage_events_select_own" ON "public"."usage_events" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));

ALTER TABLE "public"."viva_sessions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "viva_sessions: read own" ON "public"."viva_sessions" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));

ALTER TABLE "public"."viva_turns" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "viva_turns: read own" ON "public"."viva_turns" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."viva_sessions" "v"
  WHERE (("v"."id" = "viva_turns"."viva_id") AND ("v"."user_id" = "auth"."uid"())))));

ALTER TABLE "public"."voice_sessions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "voice_sessions: read own" ON "public"."voice_sessions" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));

ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";

ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."battle_sessions";

ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."documents";

ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."live_answers";

ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."live_games";

ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."live_players";

GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";

-- Clear Supabase's default grants, so only the live grants below remain
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
do $baseline$
declare f regprocedure;
begin
  -- functions that belong to an extension are left alone
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on routine %s from anon, authenticated, service_role', f);
  end loop;
end $baseline$;

GRANT ALL ON FUNCTION "public"."halfvec_in"("cstring", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_in"("cstring", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_in"("cstring", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_in"("cstring", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_out"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_out"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_out"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_out"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_recv"("internal", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_recv"("internal", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_recv"("internal", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_recv"("internal", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_send"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_send"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_send"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_send"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_typmod_in"("cstring"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_typmod_in"("cstring"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_typmod_in"("cstring"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_typmod_in"("cstring"[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_in"("cstring", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_in"("cstring", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_in"("cstring", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_in"("cstring", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_out"("public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_out"("public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_out"("public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_out"("public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_recv"("internal", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_recv"("internal", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_recv"("internal", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_recv"("internal", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_send"("public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_send"("public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_send"("public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_send"("public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_typmod_in"("cstring"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_typmod_in"("cstring"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_typmod_in"("cstring"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_typmod_in"("cstring"[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_in"("cstring", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_in"("cstring", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_in"("cstring", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_in"("cstring", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_out"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_out"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_out"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_out"("public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_recv"("internal", "oid", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_recv"("internal", "oid", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_recv"("internal", "oid", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_recv"("internal", "oid", integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_send"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_send"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_send"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_send"("public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_typmod_in"("cstring"[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_typmod_in"("cstring"[]) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_typmod_in"("cstring"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_typmod_in"("cstring"[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_halfvec"(real[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(real[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(real[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(real[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(real[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(real[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(real[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(real[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_vector"(real[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_vector"(real[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_vector"(real[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_vector"(real[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_halfvec"(double precision[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(double precision[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(double precision[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(double precision[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(double precision[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(double precision[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(double precision[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(double precision[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_vector"(double precision[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_vector"(double precision[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_vector"(double precision[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_vector"(double precision[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_halfvec"(integer[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(integer[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(integer[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(integer[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(integer[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(integer[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(integer[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(integer[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_vector"(integer[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_vector"(integer[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_vector"(integer[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_vector"(integer[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_halfvec"(numeric[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(numeric[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(numeric[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_halfvec"(numeric[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(numeric[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(numeric[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(numeric[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_sparsevec"(numeric[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."array_to_vector"(numeric[], integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."array_to_vector"(numeric[], integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."array_to_vector"(numeric[], integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."array_to_vector"(numeric[], integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_to_float4"("public"."halfvec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_to_float4"("public"."halfvec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_to_float4"("public"."halfvec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_to_float4"("public"."halfvec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec"("public"."halfvec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec"("public"."halfvec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec"("public"."halfvec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec"("public"."halfvec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_to_sparsevec"("public"."halfvec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_to_sparsevec"("public"."halfvec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_to_sparsevec"("public"."halfvec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_to_sparsevec"("public"."halfvec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_to_vector"("public"."halfvec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_to_vector"("public"."halfvec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_to_vector"("public"."halfvec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_to_vector"("public"."halfvec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_to_halfvec"("public"."sparsevec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_to_halfvec"("public"."sparsevec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_to_halfvec"("public"."sparsevec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_to_halfvec"("public"."sparsevec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec"("public"."sparsevec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec"("public"."sparsevec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec"("public"."sparsevec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec"("public"."sparsevec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_to_vector"("public"."sparsevec", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_to_vector"("public"."sparsevec", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_to_vector"("public"."sparsevec", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_to_vector"("public"."sparsevec", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_to_float4"("public"."vector", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_to_float4"("public"."vector", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_to_float4"("public"."vector", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_to_float4"("public"."vector", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_to_halfvec"("public"."vector", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_to_halfvec"("public"."vector", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_to_halfvec"("public"."vector", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_to_halfvec"("public"."vector", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_to_sparsevec"("public"."vector", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_to_sparsevec"("public"."vector", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_to_sparsevec"("public"."vector", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_to_sparsevec"("public"."vector", integer, boolean) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector"("public"."vector", integer, boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector"("public"."vector", integer, boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."vector"("public"."vector", integer, boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector"("public"."vector", integer, boolean) TO "service_role";

REVOKE ALL ON FUNCTION "public"."accept_course_invite"("p_invite_id" "uuid", "p_course_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."accept_course_invite"("p_invite_id" "uuid", "p_course_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."accept_course_invite"("p_invite_id" "uuid", "p_course_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."advance_live_game"("p_game_id" "uuid", "p_action" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."advance_live_game"("p_game_id" "uuid", "p_action" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."advance_live_game"("p_game_id" "uuid", "p_action" "text") TO "service_role";

GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."binary_quantize"("public"."vector") TO "service_role";

REVOKE ALL ON FUNCTION "public"."can_read_course_document_object"("object_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_read_course_document_object"("object_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_read_course_document_object"("object_name" "text") TO "service_role";

GRANT ALL ON TABLE "public"."ingest_jobs" TO "anon";
GRANT ALL ON TABLE "public"."ingest_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."ingest_jobs" TO "service_role";

REVOKE ALL ON FUNCTION "public"."claim_ingest_job"("p_document_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_ingest_job"("p_document_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."claim_live_guest"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_live_guest"("p_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_live_guest"("p_token" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."claim_referral"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_referral"("p_code" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_referral"("p_code" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."class_preview"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."class_preview"("p_code" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."class_preview"("p_code" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."class_preview"("p_code" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."college_leaderboard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."college_leaderboard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."college_leaderboard"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."college_suggestions"("p_query" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."college_suggestions"("p_query" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."college_suggestions"("p_query" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."consume_demo_question"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer, "p_daily_cap" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_demo_question"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer, "p_daily_cap" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."consume_quota"("p_kind" "text", "p_limit" integer, "p_window" interval) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_quota"("p_kind" "text", "p_limit" integer, "p_window" interval) TO "authenticated";
GRANT ALL ON FUNCTION "public"."consume_quota"("p_kind" "text", "p_limit" integer, "p_window" interval) TO "service_role";

REVOKE ALL ON FUNCTION "public"."copy_document_chunks"("p_source" "uuid", "p_target" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."copy_document_chunks"("p_source" "uuid", "p_target" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cosine_distance"("public"."vector", "public"."vector") TO "service_role";

REVOKE ALL ON FUNCTION "public"."create_live_claim"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_live_claim"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_live_claim"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."delete_user_account"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_user_account"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_user_account"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."demo_questions_left"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."demo_questions_left"("p_visitor" "text", "p_ip_hash" "text", "p_per_visitor" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."duplicate_live_game"("p_game_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."duplicate_live_game"("p_game_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."duplicate_live_game"("p_game_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."enqueue_ingest_job"("p_document_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enqueue_ingest_job"("p_document_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."enqueue_ingest_job"("p_document_id" "uuid") TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";

GRANT UPDATE("username") ON TABLE "public"."profiles" TO "authenticated";

GRANT UPDATE("display_name") ON TABLE "public"."profiles" TO "authenticated";

GRANT UPDATE("college") ON TABLE "public"."profiles" TO "authenticated";

GRANT UPDATE("visibility") ON TABLE "public"."profiles" TO "authenticated";

REVOKE ALL ON FUNCTION "public"."ensure_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_profile"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ensure_profile"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."expire_live_games"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."expire_live_games"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."friend_remove"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."friend_remove"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."friend_remove"("p_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."friend_request"("p_username" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."friend_request"("p_username" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."friend_request"("p_username" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."friend_respond"("p_id" "uuid", "p_accept" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."friend_respond"("p_id" "uuid", "p_accept" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."friend_respond"("p_id" "uuid", "p_accept" boolean) TO "service_role";

REVOKE ALL ON FUNCTION "public"."friends_overview"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."friends_overview"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."friends_overview"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."gen_referral_code"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."gen_referral_code"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."get_battle_questions"("p_battle_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_battle_questions"("p_battle_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_battle_questions"("p_battle_id" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."get_dashboard_summary"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_dashboard_summary"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."get_invite_preview"("p_invite_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_invite_preview"("p_invite_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_invite_preview"("p_invite_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."get_live_state"("p_game_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_live_state"("p_game_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_live_state"("p_game_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."get_my_course_contributors"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_course_contributors"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_course_contributors"() TO "service_role";

GRANT ALL ON FUNCTION "public"."guard_document_media_columns"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_document_media_columns"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_document_media_columns"() TO "service_role";

GRANT ALL ON FUNCTION "public"."guard_document_worker_columns"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_document_worker_columns"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_document_worker_columns"() TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_accum"(double precision[], "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_accum"(double precision[], "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_accum"(double precision[], "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_accum"(double precision[], "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_add"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_add"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_add"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_add"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_avg"(double precision[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_avg"(double precision[]) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_avg"(double precision[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_avg"(double precision[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_cmp"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_cmp"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_cmp"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_cmp"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_combine"(double precision[], double precision[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_combine"(double precision[], double precision[]) TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_combine"(double precision[], double precision[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_combine"(double precision[], double precision[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_concat"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_concat"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_concat"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_concat"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_eq"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_eq"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_eq"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_eq"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_ge"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_ge"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_ge"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_ge"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_gt"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_gt"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_gt"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_gt"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_l2_squared_distance"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_l2_squared_distance"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_l2_squared_distance"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_l2_squared_distance"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_le"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_le"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_le"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_le"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_lt"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_lt"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_lt"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_lt"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_mul"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_mul"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_mul"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_mul"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_ne"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_ne"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_ne"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_ne"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_negative_inner_product"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_negative_inner_product"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_negative_inner_product"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_negative_inner_product"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_spherical_distance"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_spherical_distance"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_spherical_distance"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_spherical_distance"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."halfvec_sub"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."halfvec_sub"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."halfvec_sub"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."halfvec_sub"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."hamming_distance"(bit, bit) TO "postgres";
GRANT ALL ON FUNCTION "public"."hamming_distance"(bit, bit) TO "anon";
GRANT ALL ON FUNCTION "public"."hamming_distance"(bit, bit) TO "authenticated";
GRANT ALL ON FUNCTION "public"."hamming_distance"(bit, bit) TO "service_role";

GRANT ALL ON FUNCTION "public"."hnsw_bit_support"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."hnsw_bit_support"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."hnsw_bit_support"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."hnsw_bit_support"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."hnsw_halfvec_support"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."hnsw_halfvec_support"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."hnsw_halfvec_support"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."hnsw_halfvec_support"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."hnsw_sparsevec_support"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."hnsw_sparsevec_support"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."hnsw_sparsevec_support"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."hnsw_sparsevec_support"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."hnswhandler"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."hnswhandler"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."hnswhandler"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."hnswhandler"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."inner_product"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."inner_product"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."inner_product"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."inner_product"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."is_anonymous_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_anonymous_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_anonymous_user"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_course_member"("cid" "uuid", "uid" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_course_owner"("cid" "uuid", "uid" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."is_course_participant"("cid" "uuid", "uid" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_course_participant"("cid" "uuid", "uid" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_course_participant"("cid" "uuid", "uid" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."is_friend"("p_other" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_friend"("p_other" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_friend"("p_other" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."is_live_host"("p_game_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_live_host"("p_game_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_live_host"("p_game_id" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."is_live_player"("p_game_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_live_player"("p_game_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_live_player"("p_game_id" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."ivfflat_bit_support"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."ivfflat_bit_support"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."ivfflat_bit_support"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."ivfflat_bit_support"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."ivfflat_halfvec_support"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."ivfflat_halfvec_support"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."ivfflat_halfvec_support"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."ivfflat_halfvec_support"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."ivfflathandler"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."ivfflathandler"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."ivfflathandler"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."ivfflathandler"("internal") TO "service_role";

GRANT ALL ON FUNCTION "public"."jaccard_distance"(bit, bit) TO "postgres";
GRANT ALL ON FUNCTION "public"."jaccard_distance"(bit, bit) TO "anon";
GRANT ALL ON FUNCTION "public"."jaccard_distance"(bit, bit) TO "authenticated";
GRANT ALL ON FUNCTION "public"."jaccard_distance"(bit, bit) TO "service_role";

REVOKE ALL ON FUNCTION "public"."join_battle"("p_battle_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_battle"("p_battle_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_battle"("p_battle_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_class"("p_code" "text", "p_roster_id" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."join_live_game"("p_pin" "text", "p_nickname" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_live_game"("p_pin" "text", "p_nickname" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_live_game"("p_pin" "text", "p_nickname" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."karma_of"("p_user" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."karma_of"("p_user" "uuid") TO "service_role";

GRANT ALL ON FUNCTION "public"."l1_distance"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l1_distance"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l1_distance"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l1_distance"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_distance"("public"."halfvec", "public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."halfvec", "public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."halfvec", "public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."halfvec", "public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_distance"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_distance"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_distance"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_norm"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_norm"("public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_norm"("public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."l2_normalize"("public"."vector") TO "service_role";

REVOKE ALL ON FUNCTION "public"."leaderboard"("p_scope" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."leaderboard"("p_scope" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."leaderboard"("p_scope" "text") TO "service_role";

GRANT ALL ON FUNCTION "public"."live_nickname_blocked"("p_nick" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."live_nickname_blocked"("p_nick" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."live_nickname_blocked"("p_nick" "text") TO "service_role";

GRANT ALL ON FUNCTION "public"."live_perm"("p_seed" "text", "p_n" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."live_perm"("p_seed" "text", "p_n" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."live_perm"("p_seed" "text", "p_n" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."live_podium"("p_game" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."live_podium"("p_game" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."live_podium"("p_game" "uuid") TO "service_role";

REVOKE ALL ON FUNCTION "public"."match_demo_chunks"("query_embedding" "public"."vector", "match_count" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."match_demo_chunks"("query_embedding" "public"."vector", "match_count" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."match_document_chunks"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_count" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."match_document_chunks"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_count" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."match_document_chunks"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_count" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."match_document_chunks_for_user"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_user_id" "uuid", "match_count" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."match_document_chunks_for_user"("query_embedding" "public"."vector", "match_course_id" "uuid", "match_user_id" "uuid", "match_count" integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."my_wrapped"("p_from" timestamp with time zone, "p_to" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_wrapped"("p_from" timestamp with time zone, "p_to" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_wrapped"("p_from" timestamp with time zone, "p_to" timestamp with time zone) TO "service_role";

REVOKE ALL ON FUNCTION "public"."open_live_game"("p_game_id" "uuid", "p_mode" "text", "p_opens_until" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."open_live_game"("p_game_id" "uuid", "p_mode" "text", "p_opens_until" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."open_live_game"("p_game_id" "uuid", "p_mode" "text", "p_opens_until" timestamp with time zone) TO "service_role";

REVOKE ALL ON FUNCTION "public"."profile_card"("p_username" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profile_card"("p_username" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."profile_card"("p_username" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."profile_card"("p_username" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."public_profile"("p_username" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."public_profile"("p_username" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."public_profile"("p_username" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."public_profile"("p_username" "text") TO "service_role";

REVOKE ALL ON FUNCTION "public"."save_live_questions"("p_game_id" "uuid", "p_title" "text", "p_questions" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_live_questions"("p_game_id" "uuid", "p_title" "text", "p_questions" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."save_live_questions"("p_game_id" "uuid", "p_title" "text", "p_questions" "jsonb") TO "service_role";

REVOKE ALL ON FUNCTION "public"."set_chunk_embeddings"("p_ids" "uuid"[], "p_embeddings" "text"[], "p_model" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_chunk_embeddings"("p_ids" "uuid"[], "p_embeddings" "text"[], "p_model" "text") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_cmp"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_cmp"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_cmp"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_cmp"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_eq"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_eq"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_eq"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_eq"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_ge"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_ge"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_ge"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_ge"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_gt"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_gt"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_gt"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_gt"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_l2_squared_distance"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_l2_squared_distance"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_l2_squared_distance"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_l2_squared_distance"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_le"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_le"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_le"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_le"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_lt"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_lt"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_lt"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_lt"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_ne"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_ne"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_ne"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_ne"("public"."sparsevec", "public"."sparsevec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sparsevec_negative_inner_product"("public"."sparsevec", "public"."sparsevec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sparsevec_negative_inner_product"("public"."sparsevec", "public"."sparsevec") TO "anon";
GRANT ALL ON FUNCTION "public"."sparsevec_negative_inner_product"("public"."sparsevec", "public"."sparsevec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sparsevec_negative_inner_product"("public"."sparsevec", "public"."sparsevec") TO "service_role";

REVOKE ALL ON FUNCTION "public"."submit_battle_answers"("p_battle_id" "uuid", "p_answers" integer[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."submit_battle_answers"("p_battle_id" "uuid", "p_answers" integer[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."submit_battle_answers"("p_battle_id" "uuid", "p_answers" integer[]) TO "service_role";

REVOKE ALL ON FUNCTION "public"."submit_live_answer"("p_game_id" "uuid", "p_choice" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."submit_live_answer"("p_game_id" "uuid", "p_choice" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."submit_live_answer"("p_game_id" "uuid", "p_choice" integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."subvector"("public"."halfvec", integer, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."subvector"("public"."halfvec", integer, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."subvector"("public"."halfvec", integer, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."subvector"("public"."halfvec", integer, integer) TO "service_role";

GRANT ALL ON FUNCTION "public"."subvector"("public"."vector", integer, integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."subvector"("public"."vector", integer, integer) TO "anon";
GRANT ALL ON FUNCTION "public"."subvector"("public"."vector", integer, integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."subvector"("public"."vector", integer, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."touch_chat_thread"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_chat_thread"() TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_accum"(double precision[], "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_accum"(double precision[], "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_accum"(double precision[], "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_accum"(double precision[], "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_add"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_add"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_add"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_add"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_avg"(double precision[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_avg"(double precision[]) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_avg"(double precision[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_avg"(double precision[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_cmp"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_cmp"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_cmp"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_cmp"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_combine"(double precision[], double precision[]) TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_combine"(double precision[], double precision[]) TO "anon";
GRANT ALL ON FUNCTION "public"."vector_combine"(double precision[], double precision[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_combine"(double precision[], double precision[]) TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_concat"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_concat"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_concat"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_concat"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_dims"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_dims"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_dims"("public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_eq"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_eq"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_eq"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_eq"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_ge"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_ge"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_ge"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_ge"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_gt"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_gt"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_gt"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_gt"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_l2_squared_distance"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_l2_squared_distance"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_l2_squared_distance"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_l2_squared_distance"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_le"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_le"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_le"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_le"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_lt"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_lt"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_lt"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_lt"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_mul"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_mul"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_mul"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_mul"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_ne"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_ne"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_ne"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_ne"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_negative_inner_product"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_negative_inner_product"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_negative_inner_product"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_negative_inner_product"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_norm"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_norm"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_norm"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_norm"("public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_spherical_distance"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_spherical_distance"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_spherical_distance"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_spherical_distance"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."vector_sub"("public"."vector", "public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."vector_sub"("public"."vector", "public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."vector_sub"("public"."vector", "public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."vector_sub"("public"."vector", "public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."avg"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."avg"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."avg"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."avg"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."avg"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."avg"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."avg"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."avg"("public"."vector") TO "service_role";

GRANT ALL ON FUNCTION "public"."sum"("public"."halfvec") TO "postgres";
GRANT ALL ON FUNCTION "public"."sum"("public"."halfvec") TO "anon";
GRANT ALL ON FUNCTION "public"."sum"("public"."halfvec") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sum"("public"."halfvec") TO "service_role";

GRANT ALL ON FUNCTION "public"."sum"("public"."vector") TO "postgres";
GRANT ALL ON FUNCTION "public"."sum"("public"."vector") TO "anon";
GRANT ALL ON FUNCTION "public"."sum"("public"."vector") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sum"("public"."vector") TO "service_role";

GRANT ALL ON TABLE "public"."battle_sessions" TO "anon";
GRANT ALL ON TABLE "public"."battle_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."battle_sessions" TO "service_role";

GRANT ALL ON TABLE "public"."chat_messages" TO "anon";
GRANT ALL ON TABLE "public"."chat_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_messages" TO "service_role";

GRANT ALL ON TABLE "public"."chat_threads" TO "anon";
GRANT ALL ON TABLE "public"."chat_threads" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_threads" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."class_assignments" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."class_assignments" TO "authenticated";
GRANT ALL ON TABLE "public"."class_assignments" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."class_roster" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."class_roster" TO "authenticated";
GRANT ALL ON TABLE "public"."class_roster" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."classes" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."classes" TO "authenticated";
GRANT ALL ON TABLE "public"."classes" TO "service_role";

GRANT ALL ON TABLE "public"."concept_links" TO "anon";
GRANT ALL ON TABLE "public"."concept_links" TO "authenticated";
GRANT ALL ON TABLE "public"."concept_links" TO "service_role";

GRANT ALL ON TABLE "public"."concepts" TO "anon";
GRANT ALL ON TABLE "public"."concepts" TO "authenticated";
GRANT ALL ON TABLE "public"."concepts" TO "service_role";

GRANT ALL ON TABLE "public"."course_invites" TO "anon";
GRANT ALL ON TABLE "public"."course_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."course_invites" TO "service_role";

GRANT ALL ON TABLE "public"."course_members" TO "anon";
GRANT ALL ON TABLE "public"."course_members" TO "authenticated";
GRANT ALL ON TABLE "public"."course_members" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."course_templates" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."course_templates" TO "authenticated";
GRANT ALL ON TABLE "public"."course_templates" TO "service_role";

GRANT ALL ON TABLE "public"."courses" TO "anon";
GRANT ALL ON TABLE "public"."courses" TO "authenticated";
GRANT ALL ON TABLE "public"."courses" TO "service_role";

GRANT ALL ON TABLE "public"."demo_settings" TO "anon";
GRANT ALL ON TABLE "public"."demo_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."demo_settings" TO "service_role";

GRANT ALL ON TABLE "public"."demo_usage" TO "anon";
GRANT ALL ON TABLE "public"."demo_usage" TO "authenticated";
GRANT ALL ON TABLE "public"."demo_usage" TO "service_role";

GRANT ALL ON SEQUENCE "public"."demo_usage_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."demo_usage_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."demo_usage_id_seq" TO "service_role";

GRANT ALL ON TABLE "public"."document_chunks" TO "anon";
GRANT ALL ON TABLE "public"."document_chunks" TO "authenticated";
GRANT ALL ON TABLE "public"."document_chunks" TO "service_role";

GRANT ALL ON TABLE "public"."document_concepts" TO "anon";
GRANT ALL ON TABLE "public"."document_concepts" TO "authenticated";
GRANT ALL ON TABLE "public"."document_concepts" TO "service_role";

GRANT ALL ON TABLE "public"."documents" TO "anon";
GRANT ALL ON TABLE "public"."documents" TO "authenticated";
GRANT ALL ON TABLE "public"."documents" TO "service_role";

GRANT ALL ON TABLE "public"."exam_results" TO "anon";
GRANT ALL ON TABLE "public"."exam_results" TO "authenticated";
GRANT ALL ON TABLE "public"."exam_results" TO "service_role";

GRANT ALL ON TABLE "public"."examiner_profiles" TO "anon";
GRANT ALL ON TABLE "public"."examiner_profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."examiner_profiles" TO "service_role";

GRANT ALL ON TABLE "public"."flashcard_reviews" TO "anon";
GRANT ALL ON TABLE "public"."flashcard_reviews" TO "authenticated";
GRANT ALL ON TABLE "public"."flashcard_reviews" TO "service_role";

GRANT ALL ON SEQUENCE "public"."flashcard_reviews_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."flashcard_reviews_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."flashcard_reviews_id_seq" TO "service_role";

GRANT ALL ON TABLE "public"."flashcards" TO "anon";
GRANT ALL ON TABLE "public"."flashcards" TO "authenticated";
GRANT ALL ON TABLE "public"."flashcards" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."friendships" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."friendships" TO "authenticated";
GRANT ALL ON TABLE "public"."friendships" TO "service_role";

GRANT ALL ON TABLE "public"."grading_attempts" TO "anon";
GRANT ALL ON TABLE "public"."grading_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."grading_attempts" TO "service_role";

GRANT ALL ON TABLE "public"."keepalive" TO "anon";
GRANT ALL ON TABLE "public"."keepalive" TO "authenticated";
GRANT ALL ON TABLE "public"."keepalive" TO "service_role";

GRANT ALL ON TABLE "public"."live_answers" TO "anon";
GRANT ALL ON TABLE "public"."live_answers" TO "authenticated";
GRANT ALL ON TABLE "public"."live_answers" TO "service_role";

GRANT ALL ON SEQUENCE "public"."live_answers_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."live_answers_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."live_answers_id_seq" TO "service_role";

GRANT ALL ON TABLE "public"."live_claims" TO "anon";
GRANT ALL ON TABLE "public"."live_claims" TO "authenticated";
GRANT ALL ON TABLE "public"."live_claims" TO "service_role";

GRANT ALL ON TABLE "public"."live_games" TO "anon";
GRANT ALL ON TABLE "public"."live_games" TO "authenticated";
GRANT ALL ON TABLE "public"."live_games" TO "service_role";

GRANT ALL ON TABLE "public"."live_join_attempts" TO "anon";
GRANT ALL ON TABLE "public"."live_join_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."live_join_attempts" TO "service_role";

GRANT ALL ON TABLE "public"."live_players" TO "anon";
GRANT ALL ON TABLE "public"."live_players" TO "authenticated";
GRANT ALL ON TABLE "public"."live_players" TO "service_role";

GRANT ALL ON TABLE "public"."live_questions" TO "anon";
GRANT ALL ON TABLE "public"."live_questions" TO "authenticated";
GRANT ALL ON TABLE "public"."live_questions" TO "service_role";

GRANT ALL ON TABLE "public"."lore_doubt_replies" TO "service_role";

GRANT ALL ON TABLE "public"."lore_doubts" TO "service_role";

GRANT ALL ON TABLE "public"."lore_drop_answers" TO "service_role";

GRANT ALL ON TABLE "public"."lore_drops" TO "service_role";

GRANT ALL ON TABLE "public"."lore_shares" TO "service_role";

GRANT ALL ON TABLE "public"."lore_votes" TO "service_role";

GRANT ALL ON TABLE "public"."mastery_scores" TO "anon";
GRANT ALL ON TABLE "public"."mastery_scores" TO "authenticated";
GRANT ALL ON TABLE "public"."mastery_scores" TO "service_role";

GRANT ALL ON TABLE "public"."plan_sessions" TO "anon";
GRANT ALL ON TABLE "public"."plan_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."plan_sessions" TO "service_role";

GRANT ALL ON TABLE "public"."quiz_attempts" TO "anon";
GRANT ALL ON TABLE "public"."quiz_attempts" TO "authenticated";
GRANT ALL ON TABLE "public"."quiz_attempts" TO "service_role";

GRANT ALL ON TABLE "public"."reel_cards" TO "anon";
GRANT ALL ON TABLE "public"."reel_cards" TO "authenticated";
GRANT ALL ON TABLE "public"."reel_cards" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."referrals" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."referrals" TO "authenticated";
GRANT ALL ON TABLE "public"."referrals" TO "service_role";

GRANT ALL ON TABLE "public"."room_channels" TO "anon";
GRANT ALL ON TABLE "public"."room_channels" TO "authenticated";
GRANT ALL ON TABLE "public"."room_channels" TO "service_role";

GRANT ALL ON TABLE "public"."streaks" TO "anon";
GRANT ALL ON TABLE "public"."streaks" TO "authenticated";
GRANT ALL ON TABLE "public"."streaks" TO "service_role";

GRANT ALL ON TABLE "public"."study_artifacts" TO "anon";
GRANT ALL ON TABLE "public"."study_artifacts" TO "authenticated";
GRANT ALL ON TABLE "public"."study_artifacts" TO "service_role";

GRANT ALL ON TABLE "public"."study_availability" TO "anon";
GRANT ALL ON TABLE "public"."study_availability" TO "authenticated";
GRANT ALL ON TABLE "public"."study_availability" TO "service_role";

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."usage_events" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."usage_events" TO "authenticated";
GRANT ALL ON TABLE "public"."usage_events" TO "service_role";

GRANT ALL ON SEQUENCE "public"."usage_events_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."usage_events_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."usage_events_id_seq" TO "service_role";

GRANT ALL ON TABLE "public"."viva_sessions" TO "anon";
GRANT ALL ON TABLE "public"."viva_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."viva_sessions" TO "service_role";

GRANT ALL ON TABLE "public"."viva_turns" TO "anon";
GRANT ALL ON TABLE "public"."viva_turns" TO "authenticated";
GRANT ALL ON TABLE "public"."viva_turns" TO "service_role";

GRANT ALL ON TABLE "public"."voice_sessions" TO "anon";
GRANT ALL ON TABLE "public"."voice_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."voice_sessions" TO "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";


-- On Supabase-managed tables
set search_path = public, extensions;
create policy documents_bucket_course_select on storage.objects as PERMISSIVE for SELECT to public using (((bucket_id = 'documents'::text) AND can_read_course_document_object(name)));
create policy documents_bucket_owner_all on storage.objects as PERMISSIVE for ALL to public using (((bucket_id = 'documents'::text) AND ((auth.uid())::text = (storage.foldername(name))[1]))) with check (((bucket_id = 'documents'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

reset all;
