-- Migration 0062: signed-out visitors can no longer call the class-join functions.
-- 0024 style: only anon loses access. The app calls both only after login.
-- Safe to re-run.
revoke execute on function public.class_preview(text) from anon;
revoke execute on function public.join_class(text, uuid) from anon;

alter function public.is_anonymous_user() set search_path = '';
alter function public.live_nickname_blocked(text) set search_path = '';
alter function public.live_perm(text, integer) set search_path = '';
