import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { detectDocumentType } from "@/lib/ingest/detect-type";
import { extractDocx } from "@/lib/ingest/extractors/docx";
import { extractPdf } from "@/lib/ingest/extractors/pdf";
import { isSimats, syllabusDefaults } from "@/lib/colleges";
import { CODE_IN_TEXT, normaliseCode, simatsCourseCode } from "@/lib/syllabus/codes";
import { classifyUpload, namedIn, parseCourseList, type UploadKind } from "@/lib/syllabus/classify";
import { MAX_PASTE_CHARS, MAX_SYLLABUS_BYTES } from "@/lib/syllabus/drafts";

export const maxDuration = 60;
export const runtime = "nodejs";

export interface Inspection {
  /** "unknown": no text to judge by (a photo or a scan), so ask. */
  kind: UploadKind | "unknown";
  /** Courses in a course list. */
  count: number;
  university: string;
  regulation: string;
  /** Another course of theirs whose code the file carries. */
  otherCourse: { id: string; name: string } | null;
}

const baseCode = (raw: string) => {
  const code = normaliseCode(raw);
  return simatsCourseCode(code) ?? code;
};

/** Looks at a file (or pasted text) handed to the chat and says what it is. Nothing is saved. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");
  const storagePath = str("storagePath");
  const title = str("title").slice(0, 300);
  const pasted = str("text").slice(0, MAX_PASTE_CHARS);
  if (!pasted && !storagePath.startsWith(`${user.id}/`)) {
    return NextResponse.json({ error: "Choose a file first." }, { status: 400 });
  }

  let text = pasted;
  const type = pasted ? "note" : detectDocumentType(title);
  if (!pasted && (type === "pdf" || type === "docx" || type === "note")) {
    try {
      const { data: blob } = await supabase.storage.from("documents").download(storagePath);
      if (blob && blob.size <= MAX_SYLLABUS_BYTES) {
        const buffer = Buffer.from(await blob.arrayBuffer());
        const segments = type === "pdf" ? await extractPdf(buffer) : type === "docx" ? await extractDocx(buffer) : null;
        text = segments ? segments.map((s) => s.text).join("\n") : buffer.toString("utf8");
      }
    } catch (err) {
      // Unreadable here: ingest gives the student the proper reason.
      console.warn("[uploads/inspect] couldn't read the file:", err instanceof Error ? err.message : err);
    }
  }

  const [{ data: profile }, { data: courses }] = await Promise.all([
    supabase.from("profiles").select("college").eq("user_id", user.id).maybeSingle<{ college: string | null }>(),
    supabase
      .from("courses")
      .select("id, name, course_templates(code)")
      .eq("user_id", user.id)
      .returns<{ id: string; name: string; course_templates: { code: string } | null }[]>(),
  ]);
  const defaults = syllabusDefaults(profile?.college);
  const named = namedIn(title, text);
  const university = named.university ?? defaults.university;
  const regulation = syllabusDefaults(university).regulation;

  const readable = text.trim().length >= 80;
  const kind: Inspection["kind"] = readable
    ? classifyUpload(title, text)
    : type === "image" || type === "pdf"
      ? "unknown"
      : "notes";

  // The code in the file name or at the top of page one says which course it's for.
  const everyCode = new RegExp(CODE_IN_TEXT.source, "gi");
  const codes = new Set(
    [...(title.replace(/_/g, " ").match(everyCode) ?? []), ...(text.slice(0, 600).match(everyCode) ?? [])].map(baseCode),
  );
  const codeOf = (c: { name: string; course_templates: { code: string } | null }) => {
    const raw = c.course_templates?.code ?? c.name.match(CODE_IN_TEXT)?.[0];
    return raw ? baseCode(raw) : null;
  };
  const here = courses?.find((c) => c.id === str("courseId"));
  const hereCode = here ? codeOf(here) : null;
  const matches = (courses ?? []).filter((c) => c.id !== here?.id && codes.has(codeOf(c) ?? ""));
  const other = hereCode && codes.has(hereCode) ? undefined : matches[0];

  return NextResponse.json({
    kind,
    count: kind === "course_list" ? parseCourseList(text).length : 0,
    university,
    regulation: named.regulation ?? (university === "Anna University" || isSimats(university) ? regulation : ""),
    otherCourse: other ? { id: other.id, name: other.name } : null,
  } satisfies Inspection);
}
