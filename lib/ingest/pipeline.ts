import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkText } from "./chunk";
import {
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  embedDocumentBatch,
  firstBatchSize,
} from "@/lib/ai/embeddings";
import { extractPdf } from "./extractors/pdf";
import { extractDocx } from "./extractors/docx";
import { extractPptx } from "./extractors/pptx";
import { extractImage } from "./extractors/image";
import { extractAudio } from "./extractors/audio";
import { extractNote } from "./extractors/note";
import { extractConcepts } from "@/lib/ai/generate";
import { linkDocumentConcepts } from "@/lib/study/mastery";
import { looksLikeExamPaper } from "./detect-exam-paper";
import { transcribeAudio } from "@/lib/ai/groq";
import { groupTimedSegments } from "@/lib/media/group";
import { classifyMediaLink, MAX_SOURCE_SECONDS, PART_SECONDS, SOURCE_TOO_LONG_MESSAGE } from "@/lib/media/links";
import { fetchYouTubeTranscript, NoCaptionsError, CaptionQuotaError } from "@/lib/media/youtube";
import { extractAudioWindow, LinkNotMediaError, resolveMediaUrl } from "@/lib/media/remote";
import type { ExtractedSegment, DocumentType } from "./types";

/**
 * Resumable ingestion, one bounded step per call.
 *
 * documents.stage drives a small state machine:
 *
 *   queued / extracting ── extract + chunk ──▶ embedding
 *   queued (parted or linked media) ──▶ transcribing ── ONE 10-min part per step ──▶ … ▶ embedding
 *   embedding ── embed ONE batch of NULL embeddings ──▶ embedding … ▶ enriching (status=ready)
 *   enriching ── concepts (best-effort, never blocks ready) ──▶ done
 *
 * Every step is idempotent, so the worker can crash at any point. The job is
 * then re-claimed and the same step runs again: extraction deletes partial
 * chunks first, and embedding only picks up rows that are still NULL.
 *
 * All steps take a service-role client; the worker owns the writes.
 */

export type IngestStage = "queued" | "extracting" | "transcribing" | "embedding" | "enriching" | "done";

export interface StepResult {
  /** True when the job has nothing left to do. */
  done: boolean;
  stage: IngestStage;
}

/** Errors that will fail the same way on every retry (bad file, empty file). */
export class PermanentIngestError extends Error {
  override name = "PermanentIngestError";
}

/** Model identifier stored on each chunk, so a future model switch can backfill. */
export const EMBEDDING_MODEL_ID = `${EMBEDDING_MODEL.replace(/^models\//, "")}@${EMBEDDING_DIM}`;

// Progress budget: extraction shows as 0–5%, embedding fills 5–100%.
const EXTRACT_DONE_PROGRESS = 5;
// Chunks fetched per embed step. The token budget in embeddings.ts decides how
// many of these actually go into the single request.
const EMBED_FETCH_LIMIT = 100;
const INSERT_BATCH_SIZE = 200;
const ENRICH_CONTEXT_CHARS = 14_000;

interface DocRow {
  id: string;
  type: string;
  storage_path: string | null;
  title: string;
  user_id: string;
  course_id: string;
  status: string;
  stage: string | null;
  content_sha256: string | null;
  is_exam_paper: boolean;
  source_kind: "youtube" | "upload" | "url" | "recording" | null;
  source_url: string | null;
  duration_s: number | null;
  media_parts: Array<{ path: string; offset: number }> | null;
  transcribe_cursor: number;
}

const DOC_COLUMNS =
  "id, type, storage_path, title, user_id, course_id, status, stage, content_sha256, is_exam_paper, " +
  "source_kind, source_url, duration_s, media_parts, transcribe_cursor";

export async function runIngestStep(admin: SupabaseClient, documentId: string): Promise<StepResult> {
  const { data: doc, error } = await admin
    .from("documents")
    .select(DOC_COLUMNS)
    .eq("id", documentId)
    .single<DocRow>();
  if (error || !doc) throw new PermanentIngestError(error?.message ?? "Document not found");

  switch (doc.stage) {
    case "transcribing":
      return transcribeStep(admin, doc);
    case "embedding":
      return embedStep(admin, doc);
    case "enriching":
      return enrichStep(admin, doc);
    case "done":
      return { done: true, stage: "done" };
    default:
      // null (legacy rows), "queued" or "extracting" (a crashed extraction).
      return extractStep(admin, doc);
  }
}

async function setDoc(admin: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from("documents").update(patch).eq("id", id);
  if (error) throw new Error(`Failed to update document: ${error.message}`);
}

// ---------------------------------------------------------------- extract

async function extractStep(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  if (doc.source_kind === "youtube") return youtubeStep(admin, doc);
  if (doc.source_kind) return startTranscription(admin, doc);

  await setDoc(admin, doc.id, { status: "processing", stage: "extracting", progress: 1 });

  if (!doc.storage_path) throw new PermanentIngestError("Document has no storage_path");

  const { data: fileBlob, error: downloadError } = await admin.storage
    .from("documents")
    .download(doc.storage_path);
  if (downloadError || !fileBlob) {
    throw new Error(downloadError?.message ?? "Download from storage failed");
  }
  const buffer = Buffer.from(await fileBlob.arrayBuffer());

  // Dedupe: if this user, or anyone in the same course, already has a ready
  // copy of the same bytes, reuse its chunks and embeddings instead of
  // extracting and embedding again.
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  if (doc.content_sha256 !== sha256) {
    await setDoc(admin, doc.id, { content_sha256: sha256 });
  }
  if (await tryCopyFromDuplicate(admin, doc, sha256)) {
    return { done: false, stage: "enriching" };
  }

  const filename = doc.storage_path.split("/").pop() ?? doc.title;
  const segments = await extractSegments(doc.type as DocumentType, buffer, filename);
  const chunkRows = segments.flatMap((segment) =>
    chunkText(segment.text).map((content) => ({
      content,
      page_ref: segment.pageRef ?? null,
      timestamp_ref: segment.timestampRef ?? null,
    })),
  );
  if (chunkRows.length === 0) {
    throw new PermanentIngestError("No extractable content found in this file.");
  }

  // Replace any chunks from an earlier (possibly partial) run.
  const { error: deleteError } = await admin.from("document_chunks").delete().eq("document_id", doc.id);
  if (deleteError) throw new Error(`Failed to replace existing chunks: ${deleteError.message}`);

  // Store every chunk. There is no cap any more: a long textbook just takes
  // more embed steps. Embeddings start NULL and are filled by embedStep.
  const rows = chunkRows.map((chunk, i) => ({
    document_id: doc.id,
    user_id: doc.user_id,
    chunk_index: i,
    content: chunk.content,
    embedding: null,
    page_ref: chunk.page_ref,
    timestamp_ref: chunk.timestamp_ref,
  }));
  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    const { error: insertError } = await admin
      .from("document_chunks")
      .insert(rows.slice(i, i + INSERT_BATCH_SIZE));
    if (insertError) throw new Error(`Failed to save chunks: ${insertError.message}`);
  }

  // Past papers feed the forecast. Detection only ever turns the flag on: a
  // file dropped in the "Past papers" slot is already marked, and the
  // uploader can switch it off from the source's chip.
  const examPaper =
    doc.is_exam_paper || looksLikeExamPaper(doc.title, segments.map((s) => s.text).join("\n"));

  await setDoc(admin, doc.id, {
    stage: "embedding",
    progress: EXTRACT_DONE_PROGRESS,
    is_exam_paper: examPaper,
  });
  return { done: false, stage: "embedding" };
}

/**
 * Reuses the chunks of a ready document with the same bytes: one of the
 * uploader's own, or one a classmate already added to the same course, so a
 * lecture PDF is embedded once per course. Copying across members is safe
 * because content_sha256 and chunks are written only by this worker
 * (migration 0021), so a matching hash means matching extracted content.
 */
async function tryCopyFromDuplicate(admin: SupabaseClient, doc: DocRow, sha256: string): Promise<boolean> {
  const { data: source } = await admin
    .from("documents")
    .select("id, is_exam_paper")
    .or(`user_id.eq.${doc.user_id},course_id.eq.${doc.course_id}`)
    .eq("content_sha256", sha256)
    .eq("status", "ready")
    .neq("id", doc.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string; is_exam_paper: boolean }>();
  if (!source) return false;

  // Only reuse a source whose chunks are all embedded with the current model.
  const [{ count: total }, { count: usable }] = await Promise.all([
    admin.from("document_chunks").select("id", { count: "exact", head: true }).eq("document_id", source.id),
    admin
      .from("document_chunks")
      .select("id", { count: "exact", head: true })
      .eq("document_id", source.id)
      .not("embedding", "is", null),
  ]);
  if (!total || total !== usable) return false;

  const { data: copied, error } = await admin.rpc("copy_document_chunks", {
    p_source: source.id,
    p_target: doc.id,
  });
  if (error) throw new Error(`Failed to copy chunks from duplicate: ${error.message}`);
  if (!copied) return false;

  // Older rows may predate embedding_model; label copies with the current model.
  await admin
    .from("document_chunks")
    .update({ embedding_model: EMBEDDING_MODEL_ID })
    .eq("document_id", doc.id)
    .is("embedding_model", null);

  await setDoc(admin, doc.id, {
    status: "ready",
    stage: "enriching",
    progress: 100,
    error_message: null,
    is_exam_paper: doc.is_exam_paper || source.is_exam_paper,
  });
  return true;
}

// ------------------------------------------------------------------ media

/** Chunk indexes of part N live in [N * PART_STRIDE, (N + 1) * PART_STRIDE). */
const PART_STRIDE = 10_000;

async function replaceChunks(
  admin: SupabaseClient,
  doc: DocRow,
  segments: ExtractedSegment[],
  firstIndex: number,
): Promise<number> {
  const rows = groupTimedSegments(segments).flatMap((segment) =>
    chunkText(segment.text).map((content) => ({ content, timestamp_ref: segment.timestampRef ?? null })),
  );
  const { error: deleteError } = await admin
    .from("document_chunks")
    .delete()
    .eq("document_id", doc.id)
    .gte("chunk_index", firstIndex)
    .lt("chunk_index", firstIndex + PART_STRIDE);
  if (deleteError) throw new Error(`Failed to replace existing chunks: ${deleteError.message}`);
  const insert = rows.map((r, i) => ({
    document_id: doc.id,
    user_id: doc.user_id,
    chunk_index: firstIndex + i,
    content: r.content,
    embedding: null,
    page_ref: null,
    timestamp_ref: r.timestamp_ref,
  }));
  for (let i = 0; i < insert.length; i += INSERT_BATCH_SIZE) {
    const { error } = await admin.from("document_chunks").insert(insert.slice(i, i + INSERT_BATCH_SIZE));
    if (error) throw new Error(`Failed to save chunks: ${error.message}`);
  }
  return insert.length;
}

/** YouTube: captions arrive in one request, so the whole transcript is one step. */
async function youtubeStep(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  await setDoc(admin, doc.id, { status: "processing", stage: "extracting", progress: 1 });
  const link = classifyMediaLink(doc.source_url ?? "");
  if (link.kind !== "youtube") throw new PermanentIngestError("This YouTube link is no longer valid.");
  let transcript;
  try {
    transcript = await fetchYouTubeTranscript(link.videoId);
  } catch (err) {
    if (err instanceof NoCaptionsError || err instanceof CaptionQuotaError) {
      throw new PermanentIngestError(err.message);
    }
    throw err;
  }
  if ((transcript.durationS ?? 0) > MAX_SOURCE_SECONDS + 60) throw new PermanentIngestError(SOURCE_TOO_LONG_MESSAGE);
  await admin.from("document_chunks").delete().eq("document_id", doc.id);
  const count = await replaceChunks(admin, doc, transcript.segments, 0);
  if (!count) throw new PermanentIngestError("No extractable content found in this video's captions.");
  await setDoc(admin, doc.id, {
    stage: "embedding",
    progress: EXTRACT_DONE_PROGRESS,
    ...(transcript.durationS ? { duration_s: Math.round(transcript.durationS) } : {}),
  });
  return { done: false, stage: "embedding" };
}

function partCount(doc: DocRow): number {
  if (doc.source_kind === "url") return Math.max(1, Math.ceil((doc.duration_s ?? 0) / PART_SECONDS));
  return doc.media_parts?.length ?? 0;
}

async function startTranscription(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  if (!partCount(doc)) throw new PermanentIngestError("This recording has no audio parts.");
  const { error } = await admin.from("document_chunks").delete().eq("document_id", doc.id);
  if (error) throw new Error(`Failed to clear old chunks: ${error.message}`);
  await setDoc(admin, doc.id, { status: "processing", stage: "transcribing", progress: 0, transcribe_cursor: 0 });
  return { done: false, stage: "transcribing" };
}

/** Transcribes one 10-minute part, shifting its timestamps by the part's offset. */
async function transcribeStep(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  const total = partCount(doc);
  const cursor = doc.transcribe_cursor;

  if (cursor >= total) {
    const { count } = await admin
      .from("document_chunks")
      .select("id", { count: "exact", head: true })
      .eq("document_id", doc.id);
    if (!count) throw new PermanentIngestError("No extractable content found: no speech was heard in this recording.");
    await setDoc(admin, doc.id, { stage: "embedding", progress: EXTRACT_DONE_PROGRESS });
    return { done: false, stage: "embedding" };
  }

  let audio: Buffer;
  let offset: number;
  let filename: string;
  if (doc.source_kind === "url") {
    offset = cursor * PART_SECONDS;
    let mediaUrl: string;
    try {
      mediaUrl = await resolveMediaUrl(classifyMediaLink(doc.source_url ?? ""));
    } catch (err) {
      if (err instanceof LinkNotMediaError) throw new PermanentIngestError(err.message);
      throw err;
    }
    audio = await extractAudioWindow(mediaUrl, offset, PART_SECONDS);
    filename = `part-${cursor}.mp3`;
  } else {
    const part = doc.media_parts![cursor];
    offset = part.offset;
    const { data: blob, error } = await admin.storage.from("documents").download(part.path);
    if (error || !blob) throw new Error(error?.message ?? "Download of audio part failed");
    audio = Buffer.from(await blob.arrayBuffer());
    filename = part.path.split("/").pop() ?? `part-${cursor}.webm`;
  }

  if (audio.byteLength > 1024) {
    const segments = await transcribeAudio({ buffer: audio, filename, maxAttempts: 2 });
    await replaceChunks(
      admin,
      doc,
      segments.map((s) => ({ text: s.text, timestampRef: s.start + offset })),
      cursor * PART_STRIDE,
    );
  }

  await setDoc(admin, doc.id, {
    transcribe_cursor: cursor + 1,
    progress: Math.min(99, Math.round((100 * (cursor + 1)) / total)),
  });
  return { done: false, stage: "transcribing" };
}

// ------------------------------------------------------------------ embed

async function embedStep(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  const { data: pending, error } = await admin
    .from("document_chunks")
    .select("id, content")
    .eq("document_id", doc.id)
    .is("embedding", null)
    .order("chunk_index", { ascending: true })
    .limit(EMBED_FETCH_LIMIT);
  if (error) throw new Error(`Failed to load pending chunks: ${error.message}`);

  if (pending && pending.length > 0) {
    const batch = pending.slice(0, Math.max(1, firstBatchSize(pending.map((c) => c.content))));
    // One quick retry at most: a rate limit should hand the job back to the
    // queue (and continue next tick), not burn the function's time budget.
    const vectors = await embedDocumentBatch(
      batch.map((c) => c.content),
      { maxRetries: 1, maxWaitMs: 5_000 },
    );
    const { error: rpcError } = await admin.rpc("set_chunk_embeddings", {
      p_ids: batch.map((c) => c.id),
      p_embeddings: vectors.map((v) => `[${v.join(",")}]`),
      p_model: EMBEDDING_MODEL_ID,
    });
    if (rpcError) throw new Error(`Failed to save embeddings: ${rpcError.message}`);
  }

  const [{ count: total }, { count: remaining }] = await Promise.all([
    admin.from("document_chunks").select("id", { count: "exact", head: true }).eq("document_id", doc.id),
    admin
      .from("document_chunks")
      .select("id", { count: "exact", head: true })
      .eq("document_id", doc.id)
      .is("embedding", null),
  ]);

  if (!total) {
    // Chunks vanished (e.g. deleted mid-run): start over from extraction.
    await setDoc(admin, doc.id, { stage: "extracting", progress: 0 });
    return { done: false, stage: "extracting" };
  }

  if (!remaining) {
    // Every chunk is searchable: the document is usable now. Enrichment
    // runs afterwards and never holds back `ready`.
    await setDoc(admin, doc.id, {
      status: "ready",
      stage: "enriching",
      progress: 100,
      error_message: null,
    });
    return { done: false, stage: "enriching" };
  }

  const embedded = total - remaining;
  const progress =
    EXTRACT_DONE_PROGRESS + Math.floor(((100 - EXTRACT_DONE_PROGRESS) * embedded) / total);
  await setDoc(admin, doc.id, { progress: Math.min(99, progress) });
  return { done: false, stage: "embedding" };
}

// ----------------------------------------------------------------- enrich

async function enrichStep(admin: SupabaseClient, doc: DocRow): Promise<StepResult> {
  // Concept tagging is an enrichment, not core to ingestion succeeding, so a
  // failure here is swallowed and the document stays ready.
  try {
    const { data: chunks } = await admin
      .from("document_chunks")
      .select("content")
      .eq("document_id", doc.id)
      .order("chunk_index", { ascending: true })
      .limit(20);
    const fullText = (chunks ?? [])
      .map((c) => c.content as string)
      .join("\n\n")
      .slice(0, ENRICH_CONTEXT_CHARS);
    if (fullText.trim()) {
      const concepts = await extractConcepts(fullText);
      await linkDocumentConcepts(admin, doc.user_id, doc.course_id, doc.id, concepts);
    }
  } catch (err) {
    console.warn("[ingest] concept enrichment failed (ignored):", err);
  }
  await sharePastPaperWithLore(admin, doc).catch((err) =>
    console.warn("[ingest] lore auto-share failed (ignored):", err),
  );
  await setDoc(admin, doc.id, { stage: "done" });
  return { done: true, stage: "done" };
}

/**
 * Past papers are shared with the uploader's lore group by default (same
 * course code + college): seniors' papers are what juniors need most. Needs a
 * syllabus-linked course and a college on the profile; a private profile
 * never auto-shares. The uploader can unshare from the course hub.
 */
async function sharePastPaperWithLore(admin: SupabaseClient, doc: DocRow): Promise<void> {
  const { data: fresh } = await admin
    .from("documents")
    .select("is_exam_paper, courses(template_id, course_templates(code))")
    .eq("id", doc.id)
    .maybeSingle<{ is_exam_paper: boolean; courses: { template_id: string | null; course_templates: { code: string } | null } | null }>();
  const code = fresh?.courses?.course_templates?.code;
  if (!fresh?.is_exam_paper || !code) return;
  const { data: profile } = await admin
    .from("profiles")
    .select("college, visibility")
    .eq("user_id", doc.user_id)
    .maybeSingle<{ college: string | null; visibility: string }>();
  if (!profile?.college || profile.visibility === "private") return;
  await admin.from("lore_shares").upsert(
    {
      user_id: doc.user_id,
      code,
      college_key: profile.college.trim().replace(/\s+/g, " ").toLowerCase(),
      document_id: doc.id,
      kind: "past_paper",
      title: doc.title,
    },
    { onConflict: "document_id,college_key", ignoreDuplicates: true },
  );
}

// ------------------------------------------------------------- extractors

async function extractSegments(
  type: DocumentType,
  buffer: Buffer,
  filename: string,
): Promise<ExtractedSegment[]> {
  switch (type) {
    case "pdf":
      return extractPdf(buffer);
    case "docx":
      return extractDocx(buffer);
    case "image":
      return extractImage(buffer, filename);
    case "audio":
    case "video":
      return extractAudio(buffer, filename);
    case "note":
      return extractNote(buffer);
    case "pptx":
      return extractPptx(buffer);
    default:
      throw new PermanentIngestError(`Unsupported document type: ${type}`);
  }
}

/** Messages from extractors that mean the file itself is the problem. */
export function isUserInputProcessingError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("appears corrupted") ||
    lower.includes("unsupported internal structure") ||
    lower.includes("no extractable content") ||
    lower.includes("upload the video file") ||
    lower.includes("upload the file instead") ||
    lower.includes("up to 1 hour")
  );
}
