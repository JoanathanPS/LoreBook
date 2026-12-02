import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed key the voice agent sends back to our API routes.
 *
 * The agent runs on LiveKit Cloud, outside the user's browser, so it has no
 * Supabase session. The token route signs {session, user, course, expiry}
 * with LIVEKIT_API_SECRET (already a server-only secret, so no new env var)
 * and passes it to the agent in the dispatch metadata. Routes that the agent
 * calls verify it before touching the database with the service role.
 */

export interface VoiceSessionClaims {
  sid: string; // voice_sessions.id
  uid: string; // user id
  cid: string; // course id
  exp: number; // unix seconds
}

function secret(): string {
  const s = process.env.LIVEKIT_API_SECRET?.trim();
  if (!s) throw new Error("LIVEKIT_API_SECRET is not set");
  return `lorebook-voice:${s}`;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function signVoiceKey(claims: VoiceSessionClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyVoiceKey(key: string | null | undefined): VoiceSessionClaims | null {
  if (!key) return null;
  const [payload, mac] = key.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as VoiceSessionClaims;
    if (!claims.sid || !claims.uid || !claims.cid) return null;
    if (claims.exp * 1000 < Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Bearer key from an Authorization header. */
export function voiceKeyFromRequest(request: Request): VoiceSessionClaims | null {
  const header = request.headers.get("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  return verifyVoiceKey(key);
}
