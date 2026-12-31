import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { enforceQuota } from "@/lib/quota";
import { canonicalCollege } from "@/lib/colleges";
import { normaliseCode, normaliseRegulation, syllabusCode } from "@/lib/syllabus/codes";
import { pageHeading, parseCourse, parseWithoutModel, splitCourses, type CourseBlock } from "@/lib/syllabus/parse";
import { classifyUpload, parseCourseList } from "@/lib/syllabus/classify";
import { readSyllabusText, saveCourseList, saveDraft, SyllabusError } from "@/lib/syllabus/drafts";

export const maxDuration = 60;
export const runtime = "nodejs";

/** Courses the rules can't read go to the model; more than a few would run past the time limit. */
const MAX_MODEL_READS = 3;
const MAX_COURSES = 150;
const MAX_LISTED = 300;

export interface ScannedCourse {
  templateId: string;
  code: string;
  title: string;
  units: number;
}

/**
 * Upload once: reads every course out of a student's or teacher's syllabus
 * (a PDF, Word file, photo, or text copied from the college portal), or lists
 * the courses of a whole program. A course whose syllabus
 * is already approved is reused; the rest become the uploader's drafts.
 * The caller then picks which of them they are taking.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
  const storagePath = str("storagePath");
  const pasted = str("text");
  const university = canonicalCollege(str("university")).slice(0, 80);
  const regulation = normaliseRegulation(str("regulation"));
  const typedCode = normaliseCode(str("code"));
  if (!university) return NextResponse.json({ error: "Type your university." }, { status: 400 });
  if (!pasted && !storagePath.startsWith(`${user.id}/`)) {
    return NextResponse.json({ error: "Choose a file or paste the syllabus." }, { status: 400 });
  }
  const removeFile = async () => {
    if (storagePath.startsWith(`${user.id}/`)) await supabase.storage.from("documents").remove([storagePath]);
  };

  const limited = await enforceQuota(supabase, "generation");
  if (limited) {
    await removeFile();
    return limited;
  }

  try {
    const text = await readSyllabusText(supabase, { storagePath, text: pasted });
    if (classifyUpload("", text) === "course_list") {
      const list = await saveCourseList(createAdminClient(), user.id, { university, regulation }, parseCourseList(text).slice(0, MAX_LISTED));
      return NextResponse.json({ ...list, unread: [] });
    }
    let blocks: CourseBlock[] = splitCourses(text).slice(0, MAX_COURSES);
    if (!blocks.length) {
      // One course with no code line we recognise: take the code from the page or the student.
      const page = pageHeading(text);
      const code = typedCode || page?.code || "";
      if (!/^[A-Z0-9]{4,12}$/.test(code)) {
        throw new SyllabusError("Which course is this? Type its code and try again.", 422, true);
      }
      blocks = [{ code, heading: page?.title ?? "", text }];
    }

    const meta = { university, regulation };
    const admin = createAdminClient();
    const { data: known } = await admin
      .from("course_templates")
      .select("id, code, title, units")
      .eq("status", "approved")
      .ilike("university", university.replace(/[%_\\]/g, "\\$&"))
      .ilike("regulation", regulation.replace(/[%_\\]/g, "\\$&"))
      .in("code", blocks.map((b) => syllabusCode(b.code, university)))
      .returns<{ id: string; code: string; title: string; units: unknown[] }[]>();
    const approved = new Map((known ?? []).map((k) => [k.code.toUpperCase(), k]));

    const courses: ScannedCourse[] = [];
    const unread: string[] = [];
    let modelReads = 0;
    for (const raw of blocks) {
      const block = { ...raw, code: syllabusCode(raw.code, university) };
      const existing = approved.get(block.code);
      if (existing?.units.length) {
        courses.push({ templateId: existing.id, code: existing.code, title: existing.title, units: existing.units.length });
        continue;
      }
      if (blocks.length > 1 && !parseWithoutModel(block) && ++modelReads > MAX_MODEL_READS) {
        unread.push(block.code);
        continue;
      }
      try {
        const parsed = await parseCourse(block, meta);
        // A title the college already lists beats one guessed from the page.
        if (existing) parsed.title = existing.title;
        const templateId = await saveDraft(admin, user.id, { ...meta, code: block.code }, parsed);
        courses.push({ templateId, code: block.code, title: parsed.title || block.code, units: parsed.units.length });
      } catch (err) {
        console.error(`[syllabus/scan] ${block.code}:`, err);
        unread.push(block.code);
      }
    }
    if (!courses.length) throw new SyllabusError("Couldn't find units in that syllabus. Try the pages with Unit 1 to Unit 5 on them.");
    courses.sort((a, b) => a.code.localeCompare(b.code));
    return NextResponse.json({ courses, unread });
  } catch (err) {
    if (err instanceof SyllabusError) {
      return NextResponse.json({ error: err.message, needsCode: err.needsCode }, { status: err.status });
    }
    console.error("[syllabus/scan] failed:", err);
    return NextResponse.json({ error: "Couldn't read that syllabus. Try again, or paste the text instead." }, { status: 500 });
  } finally {
    await removeFile();
  }
}
