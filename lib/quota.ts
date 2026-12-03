import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Per-user rate limits for routes that spend shared AI quota.
 *
 * Counting happens in Postgres (consume_quota, migration 0023) so it holds
 * across serverless instances. Each limit can be changed with an env var;
 * a value of 0 turns that limit off.
 */

export type QuotaKind = "chat" | "generation" | "upload" | "grade" | "transcribe";

interface QuotaRule {
  env: string;
  defaultLimit: number;
  window: string;
  windowLabel: string;
  noun: string;
}

const RULES: Record<QuotaKind, QuotaRule> = {
  chat: {
    env: "QUOTA_CHAT_PER_HOUR",
    defaultLimit: 60,
    window: "1 hour",
    windowLabel: "hour",
    noun: "chat messages",
  },
  generation: {
    env: "QUOTA_GENERATIONS_PER_HOUR",
    defaultLimit: 20,
    window: "1 hour",
    windowLabel: "hour",
    noun: "generations",
  },
  upload: {
    env: "QUOTA_UPLOADS_PER_DAY",
    defaultLimit: 50,
    window: "1 day",
    windowLabel: "day",
    noun: "uploads",
  },
  transcribe: {
    // Counted per 10-minute audio part sent to Whisper (18 = 3 hours a day).
    env: "QUOTA_TRANSCRIBE_PARTS_PER_DAY",
    defaultLimit: 18,
    window: "1 day",
    windowLabel: "day",
    noun: "10-minute transcription slots",
  },
  grade: {
    env: "QUOTA_GRADE_PER_HOUR",
    defaultLimit: 20,
    window: "1 hour",
    windowLabel: "hour",
    noun: "answer gradings",
  },
};

export function quotaLimit(kind: QuotaKind): number {
  const rule = RULES[kind];
  const raw = process.env[rule.env];
  if (raw === undefined || raw.trim() === "") return rule.defaultLimit;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : rule.defaultLimit;
}

function formatWait(seconds: number): string {
  if (seconds < 90) return "a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "an hour" : `${hours} hours`;
}

export function quotaExceededResponse(kind: QuotaKind, retryAfterSeconds: number, limit: number) {
  const rule = RULES[kind];
  const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
  return NextResponse.json(
    {
      error: `You've used your ${limit} ${rule.noun} for this ${rule.windowLabel}. Try again in ${formatWait(retryAfter)}.`,
      retryAfter,
    },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

interface ConsumeRow {
  allowed: boolean;
  remaining: number;
  reset_at: string;
}

/**
 * Counts one action against the signed-in user's quota.
 * Returns a response to send back (429, or 401 when there's no session),
 * or null when the request may go ahead.
 *
 * `supabase` must be the user's own server client: the RPC reads auth.uid().
 * If the RPC is missing (migration not applied yet) or errors for another
 * reason, the request is allowed and a warning is logged, so a database
 * problem never takes the whole app down.
 */
export async function enforceQuota(
  supabase: SupabaseClient,
  kind: QuotaKind,
  units = 1,
): Promise<NextResponse | null> {
  for (let i = 0; i < Math.max(1, units); i++) {
    const limited = await consumeOne(supabase, kind);
    if (limited) return limited;
  }
  return null;
}

async function consumeOne(supabase: SupabaseClient, kind: QuotaKind): Promise<NextResponse | null> {
  const limit = quotaLimit(kind);
  if (limit === 0) return null;

  const { data, error } = await supabase.rpc("consume_quota", {
    p_kind: kind,
    p_limit: limit,
    p_window: RULES[kind].window,
  });

  if (error) {
    if (/not authenticated/i.test(error.message)) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    console.warn(`[quota] consume_quota failed for ${kind}, allowing request:`, error.message);
    return null;
  }

  const row = (Array.isArray(data) ? data[0] : data) as ConsumeRow | undefined;
  if (!row || row.allowed) return null;

  const resetMs = new Date(row.reset_at).getTime() - Date.now();
  return quotaExceededResponse(kind, resetMs / 1000, limit);
}
