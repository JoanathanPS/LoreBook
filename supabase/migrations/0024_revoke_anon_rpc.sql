-- Migration 0024: signed-out visitors can't call the app's RPCs.
--
-- Supabase grants EXECUTE on new public functions to `anon` directly, and
-- `revoke ... from public` doesn't remove that grant. Each of these already
-- rejects a null auth.uid(), so this is defence in depth, flagged by the
-- Supabase security advisor (lint 0028).
--
-- Deliberately NOT revoked: is_course_owner / is_course_member /
-- is_course_participant. RLS policies call them as the querying role, so
-- revoking them from anon would turn "no rows" into a permission error for
-- any signed-out query on those tables.
--
-- Safe to re-run.

revoke execute on function public.accept_course_invite(uuid, uuid) from anon;
revoke execute on function public.delete_user_account() from anon;
revoke execute on function public.get_battle_questions(uuid) from anon;
revoke execute on function public.get_dashboard_summary() from anon;
revoke execute on function public.get_invite_preview(uuid) from anon;
revoke execute on function public.join_battle(uuid) from anon;
revoke execute on function public.submit_battle_answers(uuid, integer[]) from anon;

notify pgrst, 'reload schema';
