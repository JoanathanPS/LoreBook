import { enforceQuota } from "@/lib/quota";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { describeImage } from "@/lib/ai/groq";
import { embedQuery, EmbeddingRateLimitError } from "@/lib/ai/embeddings";
import { friendlyMessage, isRateLimit } from "@/lib/ai/retry";
import { ANSWER_TRANSCRIPTION_PROMPT, markAnswer, type RetrievedChunk } from "@/lib/ai/grade";
import { examinerBrief, loadExaminer } from "@/lib/study/examiner";
import {
  attemptFromRow,
  GRADE_IMAGE_MAX_BYTES,
  GRADING_ATTEMPT_COLUMNS,
  type GradingAttemptRow,
} from "@/lib/grade/types";

export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const MAX_QUESTION_CHARS = 4000;
const RETRIEVAL_COUNT = 6;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("Not signed in.", 401);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("Upload could not be read. If the photo is very large, try a smaller one.", 400);
  }

  const courseId = String(form.get("courseId") ?? "");
  const question = String(form.get("question") ?? "").trim();
  const sourceDocumentIdRaw = String(form.get("sourceDocumentId") ?? "").trim();
  const maxMarksRaw = String(form.get("maxMarks") ?? "").trim();
  const image = form.get("image");

  if (!UUID_RE.test(courseId)) return fail("Missing or invalid course.", 400);
  if (question.length < 5) return fail("Type or pick the question you answered.", 400);
  if (question.length > MAX_QUESTION_CHARS) {
    return fail(`The question is too long (max ${MAX_QUESTION_CHARS} characters).`, 400);
  }
  if (!(image instanceof File) || image.size === 0) {
    return fail("Add a photo of your answer.", 400);
  }
  if (image.size > GRADE_IMAGE_MAX_BYTES) {
    return fail(`That photo is over ${GRADE_IMAGE_MAX_BYTES / 1024 / 1024} MB. Try a smaller one.`, 413);
  }
  const mediaType = image.type.toLowerCase();
  if (!ALLOWED_TYPES.has(mediaType)) {
    return fail("Use a JPEG, PNG, WebP or HEIC photo.", 415);
  }

  let maxMarks: number | undefined;
  if (maxMarksRaw) {
    const n = Number(maxMarksRaw);
    if (!Number.isInteger(n) || n < 1 || n > 100) return fail("Marks must be a whole number from 1 to 100.", 400);
    maxMarks = n;
  }

  const sourceDocumentId = UUID_RE.test(sourceDocumentIdRaw) ? sourceDocumentIdRaw : null;

  const [{ data: course }, { data: sourceDoc }] = await Promise.all([
    supabase.from("courses").select("id").eq("id", courseId).maybeSingle(),
    sourceDocumentId
      ? supabase
          .from("documents")
          .select("id")
          .eq("id", sourceDocumentId)
          .eq("course_id", courseId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!course) return fail("Course not found.", 404);

  const limited = await enforceQuota(supabase, "grade");
  if (limited) return limited;

  const base64 = Buffer.from(await image.arrayBuffer()).toString("base64");

  // Transcription and retrieval don't depend on each other.
  const transcription = describeImage({
    base64,
    mediaType,
    prompt: ANSWER_TRANSCRIPTION_PROMPT,
    maxAttempts: 2,
  });

  const retrieval: Promise<{ chunks: RetrievedChunk[]; warning: string | null }> = embedQuery(question, {
    maxRetries: 1,
    maxWaitMs: 5_000,
  })
    .then((embedding) =>
      supabase.rpc("match_document_chunks", {
        query_embedding: embedding,
        match_course_id: courseId,
        match_count: RETRIEVAL_COUNT,
      }),
    )
    .then(({ data, error }) => {
      if (error) {
        console.error("[grade] retrieval failed:", error.message);
        return { chunks: [], warning: "Course material search failed, so this marking has no citations." };
      }
      return { chunks: (data as RetrievedChunk[] | null) ?? [], warning: null };
    })
    .catch((err: unknown) => {
      console.error("[grade] embedding failed:", err);
      const warning =
        err instanceof EmbeddingRateLimitError
          ? "Course material search is rate limited right now, so this marking has no citations."
          : "Course material search is unavailable, so this marking has no citations.";
      return { chunks: [], warning };
    });

  let transcript: string;
  try {
    transcript = (await transcription).trim();
  } catch (err) {
    console.error("[grade] transcription failed:", err);
    const message = err instanceof Error ? err.message : friendlyMessage(err, "Handwriting reader");
    return fail(message, isRateLimit(err) ? 429 : 502);
  }

  if (!transcript || /^NO_ANSWER_FOUND\b/.test(transcript)) {
    return fail(
      "Couldn't find any handwriting in that photo. Retake it in good light with the whole answer in frame.",
      422,
    );
  }

  const { chunks, warning } = await retrieval;

  let marking;
  try {
    const examiner = await loadExaminer(supabase, courseId).catch(() => null);
    marking = await markAnswer({ question, transcript, chunks, maxMarks, examiner: examinerBrief(examiner?.profile) || undefined });
  } catch (err) {
    console.error("[grade] marking failed:", err);
    const message = err instanceof Error ? err.message : friendlyMessage(err, "The marker");
    return fail(message, isRateLimit(err) ? 429 : 502);
  }

  const { data: row, error: insertError } = await supabase
    .from("grading_attempts")
    .insert({
      user_id: user.id,
      course_id: courseId,
      source_document_id: sourceDoc?.id ?? null,
      question,
      answer_transcript: transcript,
      awarded_marks: marking.awardedMarks,
      max_marks: marking.maxMarks,
      summary: marking.summary,
      feedback: marking.feedback,
      structure: marking.structure,
    })
    .select(GRADING_ATTEMPT_COLUMNS)
    .single<GradingAttemptRow>();

  if (insertError || !row) {
    console.error("[grade] failed to save attempt:", insertError?.message);
    return fail(
      "Your answer was marked but couldn't be saved. Has migration 0022 been applied?",
      500,
    );
  }

  return NextResponse.json({
    attempt: attemptFromRow(row),
    warning,
    droppedItems: marking.droppedItems,
  });
}
