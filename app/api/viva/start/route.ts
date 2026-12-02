import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { allowedCallSeconds, liveKitEnv, notConfigured, openVoiceCall } from "@/lib/voice/start";
import type { VoiceLanguage } from "@/lib/voice/types";
import { draftVivaPlan } from "@/lib/viva/ai";
import { planExcerpts } from "@/lib/viva/server";
import { questionCount, VIVA_LENGTHS, type VivaPlan, type VivaStyle } from "@/lib/viva/types";
import { examinerBrief, loadExaminer } from "@/lib/study/examiner";

export const runtime = "nodejs";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STYLES: VivaStyle[] = ["friendly", "strict", "rapid"];
const LANGUAGES: VoiceLanguage[] = ["auto", "en", "ta", "hi"];

/**
 * Start a viva: draft the questions and rubrics from the course notes, then
 * open a voice call with the examiner. Uses the same daily voice minutes as
 * the tutor.
 */
export async function POST(request: Request) {
  const env = liveKitEnv();
  if (!env) return notConfigured();

  const body = (await request.json().catch(() => ({}))) as {
    courseId?: string;
    style?: string;
    minutes?: number;
    focus?: string;
    language?: string;
    consent?: boolean;
  };
  if (!body.courseId || !UUID.test(body.courseId)) {
    return NextResponse.json({ error: "Pick a course first." }, { status: 400 });
  }
  const style = STYLES.includes(body.style as VivaStyle) ? (body.style as VivaStyle) : "friendly";
  const minutes = (VIVA_LENGTHS as readonly number[]).includes(Number(body.minutes)) ? Number(body.minutes) : 5;
  const language = LANGUAGES.includes(body.language as VoiceLanguage) ? (body.language as VoiceLanguage) : "auto";
  const focus = body.focus?.trim().slice(0, 120) || null;

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { data: course } = await supabase.from("courses").select("id, name").eq("id", body.courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 });

  const admin = createAdminClient();
  const allowed = await allowedCallSeconds(admin, user.id);
  if ("response" in allowed) return allowed.response;
  const seconds = Math.min(allowed.seconds, minutes * 60 + 30);

  const count = questionCount(minutes, style);
  const [{ chunks, sources }, examiner] = await Promise.all([
    planExcerpts(admin, { courseId: course.id, userId: user.id, focus, want: count }),
    loadExaminer(supabase, course.id).catch(() => null),
  ]);
  if (chunks.length === 0) {
    return NextResponse.json(
      { error: "This course has no notes yet. Upload some first, then the examiner can quiz you on them." },
      { status: 400 },
    );
  }

  let plan: VivaPlan;
  try {
    const items = await draftVivaPlan({
      chunks,
      count,
      style,
      focus,
      examiner: examinerBrief(examiner?.profile) || undefined,
    });
    plan = { items, sources };
  } catch (err) {
    console.error("[viva] plan failed:", err);
    return NextResponse.json({ error: "Couldn't prepare the questions. Try again." }, { status: 502 });
  }

  const call = await openVoiceCall({
    env,
    admin,
    request,
    user,
    course,
    mode: "viva",
    seconds,
    metadata: { language },
  });
  if (!call) return NextResponse.json({ error: "Couldn't start the viva." }, { status: 500 });

  const { data: viva, error } = await admin
    .from("viva_sessions")
    .insert({
      user_id: user.id,
      course_id: course.id,
      voice_session_id: call.sessionId,
      style,
      minutes,
      focus,
      language,
      consent_training: body.consent === true,
      status: "live",
      plan,
    })
    .select("id")
    .single();
  if (error || !viva) {
    console.error("[viva] failed to save session:", error?.message);
    return NextResponse.json({ error: "Couldn't start the viva." }, { status: 500 });
  }

  return NextResponse.json({ ...call, vivaId: viva.id, questions: plan.items.length });
}
