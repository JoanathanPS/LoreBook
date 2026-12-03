import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyMediaLink } from "./links";

/** What the citation player needs to open a source at a given second. */
export type PlayerSource =
  | { kind: "youtube"; videoId: string; url: string }
  | { kind: "vimeo"; videoId: string; url: string }
  | { kind: "drive"; fileId: string; url: string }
  | { kind: "file"; src: string; media: "audio" | "video" }
  | { kind: "parts"; parts: Array<{ src: string; offset: number }>; media: "audio" | "video" };

export interface MediaDocFields {
  type: string;
  storage_path: string | null;
  source_kind?: string | null;
  source_url?: string | null;
  media_parts?: Array<{ path: string; offset: number }> | null;
}

export const MEDIA_DOC_COLUMNS = "source_kind, source_url, media_parts";

/** Builds the player for an audio/video document (null for other types). */
export async function playerSourceFor(supabase: SupabaseClient, doc: MediaDocFields): Promise<PlayerSource | null> {
  if (doc.type !== "audio" && doc.type !== "video") return null;
  const media = doc.type;

  if ((doc.source_kind === "youtube" || doc.source_kind === "url") && doc.source_url) {
    const link = classifyMediaLink(doc.source_url);
    if (link.kind === "youtube" || link.kind === "vimeo" || link.kind === "drive") return link;
    if (link.kind === "direct") return { kind: "file", src: link.url, media };
    return null;
  }

  if (doc.media_parts?.length) {
    const { data } = await supabase.storage
      .from("documents")
      .createSignedUrls(doc.media_parts.map((p) => p.path), 3600);
    const parts = doc.media_parts
      .map((p, i) => ({ src: data?.[i]?.signedUrl ?? "", offset: p.offset }))
      .filter((p) => p.src);
    return parts.length ? { kind: "parts", parts, media: "audio" } : null;
  }

  if (doc.storage_path) {
    const { data } = await supabase.storage.from("documents").createSignedUrl(doc.storage_path, 3600);
    if (data?.signedUrl) return { kind: "file", src: data.signedUrl, media };
  }
  return null;
}
