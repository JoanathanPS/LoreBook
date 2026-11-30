/**
 * Upload limits shared by the browser (checked before upload, so rejected
 * files never reach Storage), the upload route and the ingest worker.
 * Client-safe: no server imports.
 */

/** Groq Whisper rejects audio files over 25 MB. */
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

/** Supabase Storage's default per-file cap on the free plan. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function mediaTooLargeMessage(bytes: number): string {
  return (
    `This audio/video file is ${mb(bytes)}; transcription accepts up to 25 MB. ` +
    "Export just the audio (for example as .m4a or .mp3) or split the recording, then upload again."
  );
}

export function fileTooLargeMessage(bytes: number): string {
  return `This file is ${mb(bytes)}; uploads are limited to 50 MB.`;
}
