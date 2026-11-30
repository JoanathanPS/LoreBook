import { transcribeAudio } from "@/lib/ai/groq";
import { PermanentIngestError } from "../pipeline";
import { MAX_MEDIA_BYTES, mediaTooLargeMessage } from "../limits";
import type { ExtractedSegment } from "../types";

/** Used for both `audio` and `video` document types — Whisper reads the audio track either way. */
export async function extractAudio(buffer: Buffer, filename: string): Promise<ExtractedSegment[]> {
  // Whisper would reject it anyway; failing here is permanent, so the job
  // stops at once with a clear message instead of retrying five times.
  if (buffer.byteLength > MAX_MEDIA_BYTES) {
    throw new PermanentIngestError(mediaTooLargeMessage(buffer.byteLength));
  }
  const segments = await transcribeAudio({ buffer, filename });
  return segments
    .filter((s) => s.text.length > 0)
    .map((s) => ({ text: s.text, timestampRef: s.start }));
}
