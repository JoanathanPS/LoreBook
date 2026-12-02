import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { enforceQuota } from "@/lib/quota";
import { extractPdf } from "@/lib/ingest/extractors/pdf";
import { normaliseCode, parseCourse, splitCourses, type CourseBlock } from "@/lib/syllabus/parse";

export const maxDuration = 60;
export const runtime = "nodejs";

const MAX_SYLLABUS_BYTES = 25 * 1024 * 1024;

/**
 * A student's syllabus PDF becomes a draft template for their course code.
 * The browser has already put the file in the student's own storage folder;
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
    code?: string;
    university?: string;
    regulation?: string;
  };
  const courseId = body.courseId ?? "";
  const storagePath = body.storagePath ?? "";
  const code = normaliseCode(body.code ?? "");
  const university = (body.university ?? "").trim().slice(0, 80) || "Anna University";
  const regulation = (body.regulation ?? "").trim().slice(0, 20);
  if (!courseId || !storagePath.startsWith(`${user.id}/`) || !/^[A-Z0-9]{4,12}$/.test(code)) {
    return NextResponse.json({ error: "Pick your course and give its code, e.g. CS3491." }, { status: 400 });
  }

  const removeFile = () => supabase.storage.from("documents").remove([storagePath]);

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
    const { data: blob, error: dlError } = await supabase.storage.from("documents").download(storagePath);
    if (dlError || !blob) throw new Error(dlError?.message ?? "Couldn't read the uploaded file.");
    if (blob.size > MAX_SYLLABUS_BYTES) throw new Error("That PDF is over 25 MB.");
    const segments = await extractPdf(Buffer.from(await blob.arrayBuffer()));
    const text = segments.map((s) => s.text).join("\n");

    const blocks = splitCourses(text);
    let block: CourseBlock | undefined = blocks.find((b) => b.code === code);
    // A one-course PDF without a recognisable heading: read the whole thing.
    if (!block && blocks.length <= 1) block = { code, heading: "", text };
    if (!block) {
      return NextResponse.json(
        { error: `Couldn't find ${code} in that PDF. Check the code, or upload the pages for your course.` },
        { status: 422 },
      );
    }

    const parsed = await parseCourse(block, { university, regulation });
    const admin = createAdminClient();
    const { data: template, error: insertError } = await admin
      .from("course_templates")
      .insert({
        university,
        regulation,
        code,
        title: parsed.title || code,
        credits: parsed.credits,
        units: parsed.units,
        exam_pattern: parsed.examPattern,
        textbooks: parsed.textbooks,
        status: "draft",
        origin: "student",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (insertError || !template) throw new Error(insertError?.message ?? "Couldn't save the syllabus.");

    await supabase.from("courses").update({ template_id: template.id }).eq("id", courseId).eq("user_id", user.id);
    return NextResponse.json({ templateId: template.id, units: parsed.units.length });
  } catch (err) {
    console.error("[syllabus/import] failed:", err);
    const message = err instanceof Error ? err.message : "Couldn't read that syllabus.";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    await removeFile();
  }
}
