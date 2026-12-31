import type { SupabaseClient } from "@supabase/supabase-js";
import type { ListedCourse } from "./classify";
import { syllabusCode } from "./codes";
import { titleCase, type ParsedCourse } from "./parse";
import { detectDocumentType } from "@/lib/ingest/detect-type";
import { extractDocx } from "@/lib/ingest/extractors/docx";
import { extractImage } from "@/lib/ingest/extractors/image";
import { extractPdf } from "@/lib/ingest/extractors/pdf";

export const MAX_SYLLABUS_BYTES = 25 * 1024 * 1024;
export const MAX_PASTE_CHARS = 60_000;
const MAX_NOTE_CHARS = 1_000_000;

/** A message meant for the student, with the status to send it under. */
export class SyllabusError extends Error {
  constructor(
    message: string,
    readonly status = 422,
    readonly needsCode = false,
  ) {
    super(message);
  }
}

/** The syllabus as text: pasted, or from a file the student just put in their own storage folder. */
export async function readSyllabusText(supabase: SupabaseClient, source: { storagePath: string; text: string }): Promise<string> {
  if (source.text) return source.text.slice(0, MAX_PASTE_CHARS);
  const { data: blob, error } = await supabase.storage.from("documents").download(source.storagePath);
  if (error || !blob) throw new SyllabusError("Couldn't read the uploaded file. Try again.", 500);
  if (blob.size > MAX_SYLLABUS_BYTES) throw new SyllabusError("That file is over 25 MB.");
  const buffer = Buffer.from(await blob.arrayBuffer());
  const name = source.storagePath.split("/").pop() ?? "";
  const type = detectDocumentType(name);
  if (type === "note") return buffer.toString("utf8").slice(0, MAX_NOTE_CHARS);
  const segments =
    type === "image" ? await extractImage(buffer, name) : type === "docx" ? await extractDocx(buffer) : await extractPdf(buffer);
  const text = segments.map((s) => s.text).join("\n");
  if (type === "image" && text.trim().length < 80) throw new SyllabusError("Couldn't read that photo. Try a clearer one, or paste the text.");
  if (text.trim().length < 80) throw new SyllabusError("That PDF is a scan with no text in it. Paste the syllabus instead.");
  return text;
}

/** Saves a student's syllabus as their draft. Uploading the same code again replaces it. */
export async function saveDraft(
  admin: SupabaseClient,
  userId: string,
  meta: { university: string; regulation: string; code: string },
  parsed: ParsedCourse,
): Promise<string> {
  const row = {
    title: parsed.title || meta.code,
    credits: parsed.credits,
    units: parsed.units,
    exam_pattern: parsed.examPattern,
    textbooks: parsed.textbooks,
    updated_at: new Date().toISOString(),
  };
  const { data: mine } = await admin
    .from("course_templates")
    .select("id")
    .match({ ...meta, created_by: userId, status: "draft", origin: "student" })
    .limit(1)
    .maybeSingle<{ id: string }>();
  const query = mine
    ? admin.from("course_templates").update(row).eq("id", mine.id)
    : admin.from("course_templates").insert({ ...meta, ...row, status: "draft", origin: "student", created_by: userId });
  const { data, error } = await query.select("id").single<{ id: string }>();
  if (error || !data) throw new Error(error?.message ?? "Couldn't save the syllabus.");
  return data.id;
}

/**
 * Saves the courses of a program's list that nobody has listed yet, as the
 * student's drafts without units, and returns the whole list to pick from.
 */
export async function saveCourseList(
  admin: SupabaseClient,
  userId: string,
  meta: { university: string; regulation: string },
  rows: ListedCourse[],
): Promise<{ courses: { templateId: string; code: string; title: string; units: number }[]; added: number }> {
  const byCode = new Map(rows.map((r) => [syllabusCode(r.code, meta.university), r]));
  const { data: known, error } = await admin
    .from("course_templates")
    .select("id, code, title, units, status")
    .match(meta)
    .in("code", [...byCode.keys()])
    .or(`status.eq.approved,and(status.eq.draft,created_by.eq.${userId})`)
    .returns<{ id: string; code: string; title: string; units: unknown[]; status: string }[]>();
  if (error) throw new Error(error.message);
  const have = new Map<string, (typeof known)[number]>();
  for (const k of known) if (!have.has(k.code) || k.status === "approved") have.set(k.code, k);

  const fresh = [...byCode].filter(([code]) => !have.has(code));
  if (fresh.length) {
    const { data: saved, error: saveError } = await admin
      .from("course_templates")
      .insert(
        fresh.map(([code, r]) => ({
          ...meta,
          code,
          title: titleCase(r.title).slice(0, 160),
          credits: r.credits,
          units: [],
          status: "draft",
          origin: "student",
          created_by: userId,
        })),
      )
      .select("id, code, title, units, status")
      .returns<{ id: string; code: string; title: string; units: unknown[]; status: string }[]>();
    if (saveError) throw new Error(saveError.message);
    for (const k of saved) have.set(k.code, k);
  }
  const courses = [...have.values()]
    .map((k) => ({ templateId: k.id, code: k.code, title: k.title, units: k.units.length }))
    .sort((a, b) => a.code.localeCompare(b.code));
  return { courses, added: fresh.length };
}
