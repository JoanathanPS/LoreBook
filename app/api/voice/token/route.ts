import { NextResponse } from "next/server";
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { signVoiceKey } from "@/lib/voice/session-key";
import { MAX_CALL_SECONDS, voiceMinutesPerDay, voiceSecondsUsedToday } from "@/lib/voice/limits";
import { VOICE_AGENT_NAME, type VoiceAgentMetadata, type VoiceLanguage } from "@/lib/voice/types";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGES: VoiceLanguage[] = ["auto", "en", "ta", "hi"];

/**
 * Start a voice tutor call: check the user is in the course and has minutes
 * left today, open a voice_sessions row, and return a LiveKit token whose
 * room config dispatches the tutor agent with the session's signed key.
 */
export async function POST(request: Request) {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    return NextResponse.json({ error: "Voice isn't set up on this server yet." }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as { courseId?: string; language?: string };
  const courseId = body.courseId;
  if (!courseId || !UUID.test(courseId)) {
    return NextResponse.json({ error: "Pick a course first." }, { status: 400 });
  }
  const language = LANGUAGES.includes(body.language as VoiceLanguage) ? (body.language as VoiceLanguage) : "auto";

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  // RLS only returns courses the user owns or is a member of.
  const { data: course } = await supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 });

  const admin = createAdminClient();
  const limitMinutes = voiceMinutesPerDay();
  let allowedSeconds = MAX_CALL_SECONDS;
  if (limitMinutes > 0) {
    const used = await voiceSecondsUsedToday(admin, user.id);
    const left = Math.floor(limitMinutes * 60 - used);
    if (left < 30) {
      return NextResponse.json(
        { error: `You've used your ${limitMinutes} voice minutes for today. They reset at midnight.` },
        { status: 429 },
      );
    }
    allowedSeconds = Math.min(allowedSeconds, left);
  }

  const { data: session, error } = await admin
    .from("voice_sessions")
    .insert({ user_id: user.id, course_id: course.id, mode: "tutor" })
    .select("id")
    .single();
  if (error || !session) {
    console.error("[voice] failed to open session:", error?.message);
    return NextResponse.json({ error: "Couldn't start the call." }, { status: 500 });
  }

  const voiceKey = signVoiceKey({
    sid: session.id,
    uid: user.id,
    cid: course.id,
    exp: Math.floor(Date.now() / 1000) + allowedSeconds + 15 * 60,
  });

  const metadata: VoiceAgentMetadata = {
    sessionId: session.id,
    courseName: course.name,
    studentName: user.name?.split(" ")[0] ?? null,
    language,
    maxSeconds: allowedSeconds,
    apiBase: process.env.VOICE_API_BASE?.trim() || new URL(request.url).origin,
    voiceKey,
  };

  const roomName = `voice-${session.id}`;
  const token = new AccessToken(apiKey, apiSecret, {
    identity: user.id,
    name: user.name ?? "Student",
    ttl: allowedSeconds + 10 * 60,
  });
  token.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: VOICE_AGENT_NAME, metadata: JSON.stringify(metadata) })],
  });

  return NextResponse.json({
    serverUrl: url,
    token: await token.toJwt(),
    sessionId: session.id,
    maxSeconds: allowedSeconds,
  });
}
