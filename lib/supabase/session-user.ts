import type { SupabaseClient } from "@supabase/supabase-js";

export interface SessionUser {
  id: string;
  email: string | null;
  /** Display name from the welcome step (or Google). */
  name: string | null;
  /** True once the student finished the welcome step. */
  onboarded: boolean;
  /** Chose "Teacher" in the welcome step or in settings. */
  teacher: boolean;
  /** True once they uploaded a syllabus or said not now. */
  syllabusAsked: boolean;
}

/**
 * Identity for read-only page renders.
 *
 * `auth.getUser()` is a network round trip to Supabase Auth on every call.
 * `auth.getClaims()` verifies the session JWT signature instead: locally via
 * the cached JWKS when the project uses asymmetric signing keys, and falling
 * back to the Auth server otherwise. Either way the identity is verified, so
 * it is safe for RLS-scoped page reads. Mutations still use getUser().
 */
export async function getSessionUser(supabase: SupabaseClient): Promise<SessionUser | null> {
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;
  const meta = (claims.user_metadata ?? {}) as Record<string, unknown>;
  const name = [meta.full_name, meta.name].find((v): v is string => typeof v === "string" && v.trim() !== "") ?? null;
  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    name,
    onboarded: meta.onboarded === true,
    teacher: meta.role === "teacher",
    syllabusAsked: meta.syllabus_asked === true,
  };
}

/** Verified user id for API routes and actions (same local JWT check as pages). */
export async function requireUserId(supabase: SupabaseClient): Promise<string | null> {
  return (await getSessionUser(supabase))?.id ?? null;
}
