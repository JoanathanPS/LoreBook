import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { enforceQuota } from "@/lib/quota";
import { canonicalCollege } from "@/lib/colleges";
import { normaliseRegulation, syllabusCode } from "@/lib/syllabus/codes";
import { pageHeading, parseCourse, splitCourses, type CourseBlock } from "@/lib/syllabus/parse";
import { readSyllabusText, saveDraft, SyllabusError } from "@/lib/syllabus/drafts";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * A student's syllabus (PDF, or pasted text) becomes a draft template for
 * their course code. The browser has already put a PDF in the student's own storage folder;
 * we read it, find the course with that code (a syllabus book holds dozens),
 * parse it, save a draft, link it to the student's course, and delete the
 * file. The draft is visible to its author at once and to everyone else
 * after admin approval.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    courseId?: string;
    storagePath?: string;
    text?: string;
    code?: string;
    university?: string;
    regulation?: string;
  };
  const courseId = body.courseId ?? "";
  const storagePath = body.storagePath ?? "";
  const pasted = (body.text ?? "").trim();
  const university = canonicalCollege(body.university ?? "").slice(0, 80) || "Anna University";
  const code = syllabusCode(body.code ?? "", university);
  const regulation = normaliseRegulation(body.regulation ?? "");
  if (!courseId || (!pasted && !storagePath.startsWith(`${user.id}/`)) || !/^[A-Z0-9]{4,12}$/.test(code)) {
    return NextResponse.json({ error: "Pick your course and give its code, e.g. CS3491." }, { status: 400 });
  }

  const removeFile = async () => {
    if (storagePath.startsWith(`${user.id}/`)) await supabase.storage.from("documents").remove([storagePath]);
  };

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!course) {
    await removeFile();
    return NextResponse.json({ error: "Only the course owner can set its syllabus." }, { status: 403 });
  }

  const limited = await enforceQuota(supabase, "generation");
  if (limited) {
    await removeFile();
    return limited;
  }

  try {
    const text = await readSyllabusText(supabase, { storagePath, text: pasted });

    const blocks = splitCourses(text);
    let block: CourseBlock | undefined = blocks.find((b) => syllabusCode(b.code, university) === code);
    // A one-course PDF without a recognisable heading: read the whole thing.
    if (!block && blocks.length <= 1) block = { code, heading: pageHeading(text)?.title ?? "", text };
    if (!block) {
      return NextResponse.json(
        { error: `Couldn't find ${code} in that PDF. Check the code, or upload the pages for your course.` },
        { status: 422 },
      );
    }

    const parsed = await parseCourse(block, { university, regulation });
    const admin = createAdminClient();
    const { data: listed } = await admin
      .from("course_templates")
      .select("title")
      .match({ university, regulation, code, status: "approved" })
      .maybeSingle<{ title: string }>();
    if (listed) parsed.title = listed.title;
    const templateId = await saveDraft(admin, user.id, { university, regulation, code }, parsed);

    await supabase.from("courses").update({ template_id: templateId }).eq("id", courseId).eq("user_id", user.id);
    return NextResponse.json({ templateId, units: parsed.units.length });
  } catch (err) {
    if (err instanceof SyllabusError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[syllabus/import] failed:", err);
    return NextResponse.json({ error: "Couldn't read that syllabus. Try again, or paste the text instead." }, { status: 500 });
  } finally {
    await removeFile();
  }
}
