import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Daily voice allowance per user. LiveKit's free plan gives the whole site
 * 1,000 agent minutes a month, so each user gets 15 minutes a day (owner
 * decision 2026-12-02). VOICE_MINUTES_PER_DAY overrides it; 0 turns it off.
 */
export function voiceMinutesPerDay(): number {
  const raw = process.env.VOICE_MINUTES_PER_DAY;
  const n = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 15;
}

/** Midnight in India (UTC+5:30), as an ISO string: the day the limit resets. */
export function startOfIndianDay(now = new Date()): string {
  const offsetMs = 330 * 60_000;
  const local = new Date(now.getTime() + offsetMs);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - offsetMs).toISOString();
}

/** Longest a single call may run, whatever is left of the day. */
export const MAX_CALL_SECONDS = 15 * 60;

/**
 * Seconds of voice used today. A call that never reported its length (agent
 * crashed, tab closed) counts as its wall time so far, capped at one call.
 */
export async function voiceSecondsUsedToday(admin: SupabaseClient, userId: string): Promise<number> {
  const { data } = await admin
    .from("voice_sessions")
    .select("started_at, seconds")
    .eq("user_id", userId)
    .gte("started_at", startOfIndianDay());
  const now = Date.now();
  return (data ?? []).reduce((sum, row) => {
    if (typeof row.seconds === "number") return sum + row.seconds;
    const wall = (now - new Date(row.started_at as string).getTime()) / 1000;
    return sum + Math.max(0, Math.min(wall, MAX_CALL_SECONDS));
  }, 0);
}
