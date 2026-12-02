import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { allowedCallSeconds, liveKitEnv, notConfigured, openVoiceCall } from "@/lib/voice/start";
import type { VoiceLanguage } from "@/lib/voice/types";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGES: VoiceLanguage[] = ["auto", "en", "ta", "hi"];

/**
 * Start a voice tutor call: check the user is in the course and has minutes
 * left today, then return a LiveKit token that brings the tutor agent in.
 */
export async function POST(request: Request) {
  const env = liveKitEnv();
  if (!env) return notConfigured();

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
  const allowed = await allowedCallSeconds(admin, user.id);
  if ("response" in allowed) return allowed.response;

  const call = await openVoiceCall({
    env,
    admin,
    request,
    user,
    course,
    mode: "tutor",
    seconds: allowed.seconds,
    metadata: { language },
  });
  if (!call) return NextResponse.json({ error: "Couldn't start the call." }, { status: 500 });
  return NextResponse.json(call);
}
