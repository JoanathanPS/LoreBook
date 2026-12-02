import type { SupabaseClient } from "@supabase/supabase-js";

export interface PublicProfile {
  username: string;
  display_name: string | null;
  college: string | null;
  current_streak: number;
  longest_streak: number;
  karma: number;
  badges: string[];
  invited: number;
  member_since: string;
  relation: "self" | "friend" | "public";
}

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export const BADGE_NAMES: Record<string, string> = {
  inviter: "Inviter",
  invited: "Joined by invite",
};

/** Null when the profile doesn't exist or the viewer may not see it. */
export async function loadPublicProfile(supabase: SupabaseClient, username: string): Promise<PublicProfile | null> {
  const { data } = await supabase.rpc("public_profile", { p_username: username }).maybeSingle<PublicProfile>();
  return data ?? null;
}
