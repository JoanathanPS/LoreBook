"use client";

import { createClient } from "@/lib/supabase/client";

export function partPath(userId: string, documentId: string, index: number, mime: string): string {
  const ext = mime.includes("webm") ? "webm" : mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "mp3";
  return `${userId}/${documentId}/part-${String(index).padStart(3, "0")}.${ext}`;
}

/**
 * Uploads audio parts straight to Storage, then registers them as one
 * source. Returns the new document id.
 */
export async function uploadMediaParts(params: {
  courseId: string;
  title: string;
  kind: "upload" | "recording";
  type: "audio" | "video";
  parts: Blob[];
  offsets: number[];
  durationS: number;
  /** Reuse an id (a recording's parts may already be uploaded). */
  documentId?: string;
  /** Parts already uploaded under documentId, by index. */
  uploaded?: Set<number>;
  onPartUploaded?: (index: number) => void;
}): Promise<string> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in. Please log in again.");

  const documentId = params.documentId ?? crypto.randomUUID();
  const paths: string[] = [];
  for (let i = 0; i < params.parts.length; i++) {
    const blob = params.parts[i];
    const path = partPath(user.id, documentId, i, blob.type);
    paths.push(path);
    if (params.uploaded?.has(i)) continue;
    const { error } = await supabase.storage
      .from("documents")
      .upload(path, blob, { contentType: blob.type || "audio/mpeg", upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    params.onPartUploaded?.(i);
  }

  const res = await fetch("/api/documents/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      documentId,
      courseId: params.courseId,
      title: params.title,
      kind: params.kind,
      type: params.type,
      durationS: params.durationS,
      parts: paths.map((path, i) => ({ path, offset: params.offsets[i] })),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Could not save (${res.status})`);
  return documentId;
}
