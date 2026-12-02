import { NextResponse } from "next/server";
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { signVoiceKey } from "@/lib/voice/session-key";
import { MAX_CALL_SECONDS, voiceMinutesPerDay, voiceSecondsUsedToday } from "@/lib/voice/limits";
import { VOICE_AGENT_NAME, type VoiceAgentMetadata } from "@/lib/voice/types";

export interface LiveKitEnv {
  url: string;
  apiKey: string;
  apiSecret: string;
}

export function liveKitEnv(): LiveKitEnv | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

export const notConfigured = () =>
  NextResponse.json({ error: "Voice isn't set up on this server yet." }, { status: 503 });

/**
 * Seconds this user may talk in the next call, or a 429 response when the
 * day's voice minutes are used up. Tutor and Viva share the same allowance.
 */
export async function allowedCallSeconds(
  admin: SupabaseClient,
  userId: string,
): Promise<{ seconds: number } | { response: NextResponse }> {
  const limitMinutes = voiceMinutesPerDay();
  if (limitMinutes <= 0) return { seconds: MAX_CALL_SECONDS };
  const used = await voiceSecondsUsedToday(admin, userId);
  const left = Math.floor(limitMinutes * 60 - used);
  if (left < 30) {
    return {
      response: NextResponse.json(
        { error: `You've used your ${limitMinutes} voice minutes for today. They reset at midnight.` },
        { status: 429 },
      ),
    };
  }
  return { seconds: Math.min(MAX_CALL_SECONDS, left) };
}

/**
 * Open a voice_sessions row and mint a LiveKit token whose room config
 * dispatches the agent with the session's signed key.
 */
export async function openVoiceCall(params: {
  env: LiveKitEnv;
  admin: SupabaseClient;
  request: Request;
  user: { id: string; name: string | null };
  course: { id: string; name: string };
  mode: "tutor" | "viva";
  seconds: number;
  metadata: Omit<VoiceAgentMetadata, "sessionId" | "courseName" | "studentName" | "maxSeconds" | "apiBase" | "voiceKey" | "mode">;
}): Promise<{ sessionId: string; serverUrl: string; token: string; maxSeconds: number } | null> {
  const { env, admin, user, course, seconds } = params;
  const { data: session, error } = await admin
    .from("voice_sessions")
    .insert({ user_id: user.id, course_id: course.id, mode: params.mode })
    .select("id")
    .single();
  if (error || !session) {
    console.error("[voice] failed to open session:", error?.message);
    return null;
  }

  const voiceKey = signVoiceKey({
    sid: session.id,
    uid: user.id,
    cid: course.id,
    exp: Math.floor(Date.now() / 1000) + seconds + 15 * 60,
  });

  const metadata: VoiceAgentMetadata = {
    ...params.metadata,
    mode: params.mode,
    sessionId: session.id,
    courseName: course.name,
    studentName: user.name?.split(" ")[0] ?? null,
    maxSeconds: seconds,
    apiBase: process.env.VOICE_API_BASE?.trim() || new URL(params.request.url).origin,
    voiceKey,
  };

  const token = new AccessToken(env.apiKey, env.apiSecret, {
    identity: user.id,
    name: user.name ?? "Student",
    ttl: seconds + 10 * 60,
  });
  token.addGrant({
    room: `${params.mode}-${session.id}`,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: VOICE_AGENT_NAME, metadata: JSON.stringify(metadata) })],
  });

  return { sessionId: session.id, serverUrl: env.url, token: await token.toJwt(), maxSeconds: seconds };
}
