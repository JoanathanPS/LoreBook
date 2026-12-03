import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueDocument, workerConfigured } from "@/lib/ingest/enqueue";
import { kickIngest } from "@/lib/ingest/worker";

export interface MediaSource {
  source_kind: "youtube" | "upload" | "url" | "recording";
  source_url?: string | null;
  duration_s?: number | null;
  media_parts?: Array<{ path: string; offset: number }> | null;
}

/**
 * Registers a video/audio source: the row is inserted as the user (RLS checks
 * course membership and the storage folder), the media columns are filled
 * with the service role (a trigger keeps them server-only), then the
 * document is queued and the worker kicked.
 */
export async function registerMediaDocument(params: {
  supabase: SupabaseClient;
  origin: string;
  documentId: string;
  userId: string;
  courseId: string;
  title: string;
  type: "audio" | "video";
  storagePath: string | null;
  source: MediaSource;
}) {
  const { supabase, documentId } = params;
  const { data: doc, error } = await supabase
    .from("documents")
    .insert({
      id: documentId,
      course_id: params.courseId,
      user_id: params.userId,
      type: params.type,
      title: params.title.slice(0, 300),
      storage_path: params.storagePath,
      status: "uploaded",
    })
    .select("id, title, type, status")
    .single();
  if (error || !doc) throw new Error(`Database error: ${error?.message ?? "insert failed"}`);

  const admin = createAdminClient();
  const { error: updateError } = await admin
    .from("documents")
    .update({ ...params.source, transcribe_cursor: 0 })
    .eq("id", documentId);
  if (updateError) {
    await admin.from("documents").delete().eq("id", documentId);
    throw new Error(`Database error: ${updateError.message}`);
  }

  await enqueueDocument(supabase, documentId);
  if (workerConfigured()) after(() => kickIngest(documentId, params.origin));
  return { ...doc, status: "processing", stage: "queued" };
}
