import type { ExtractedSegment } from "@/lib/ingest/types";

const TARGET_CHARS = 1400;
const MAX_SPAN_SECONDS = 120;

/**
 * Caption lines and Whisper segments are a sentence or less each. Joins
 * consecutive ones into passages of about TARGET_CHARS (and at most two
 * minutes), each keeping the start time of its first line, so every chunk
 * is worth embedding and its citation still lands near the right second.
 */
export function groupTimedSegments(segments: ExtractedSegment[]): ExtractedSegment[] {
  const out: ExtractedSegment[] = [];
  let text = "";
  let start: number | undefined;

  for (const seg of segments) {
    const piece = seg.text.trim();
    if (!piece) continue;
    const t = seg.timestampRef ?? start ?? 0;
    if (text && (text.length + piece.length + 1 > TARGET_CHARS || t - (start ?? t) > MAX_SPAN_SECONDS)) {
      out.push({ text, timestampRef: start });
      text = "";
      start = undefined;
    }
    if (start === undefined) start = t;
    text = text ? `${text} ${piece}` : piece;
  }
  if (text) out.push({ text, timestampRef: start });
  return out;
}
