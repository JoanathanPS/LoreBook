import Groq from "groq-sdk";
import { toFile } from "groq-sdk";
import { isRateLimit, retryAfterMs, withRetry } from "./retry";

let client: Groq | null = null;

function getClient() {
  if (!client) client = new Groq({ apiKey: process.env.GROQ_API_KEY });
  return client;
}

export interface TranscriptSegment {
  text: string;
  start: number;
  end: number;
}

interface VerboseTranscription {
  text: string;
  segments?: Array<{ text: string; start: number; end: number }>;
}

/**
 * Groq's free Whisper quota (audio seconds per hour/day) is used up. The
 * ingest worker puts the job back on the queue for later instead of failing it.
 */
export class TranscriptionBusyError extends Error {
  override name = "TranscriptionBusyError";
  constructor(public retryAfterMs: number | null) {
    super("Transcription is busy (free Whisper quota). It will continue automatically.");
  }
}

/** Transcribes audio/video (as audio) with segment-level timestamps for citations. */
export async function transcribeAudio(params: {
  buffer: Buffer;
  filename: string;
  /** Total attempts. Keep low inside the ingest worker's time budget. */
  maxAttempts?: number;
}): Promise<TranscriptSegment[]> {
  const groq = getClient();

  const file = await toFile(params.buffer, params.filename);

  let result: VerboseTranscription;
  try {
    result = await withRetry(
      () =>
        groq.audio.transcriptions.create({
          file,
          model: "whisper-large-v3-turbo",
          response_format: "verbose_json",
          timestamp_granularities: ["segment"],
        }) as unknown as Promise<VerboseTranscription>,
      { label: "Groq (transcription)", maxAttempts: params.maxAttempts },
    );
  } catch (err) {
    if (isRateLimit(err)) throw new TranscriptionBusyError(retryAfterMs(err));
    throw err;
  }

  if (result.segments?.length) {
    return result.segments.map((s) => ({ text: s.text.trim(), start: s.start, end: s.end }));
  }

  // Fallback: no segment timestamps came back — treat as one untimed chunk.
  return result.text ? [{ text: result.text.trim(), start: 0, end: 0 }] : [];
}

const VISION_PROMPT = `You are reading a page of engineering course material (a photo of handwritten notes, a diagram, a slide, or a scanned page).

Transcribe everything useful for a student studying this later:
- All legible text, verbatim.
- Any equations, written in plain-text/LaTeX-ish form (e.g. "F = m * a", "\\int_0^1 x^2 dx").
- A plain-language description of any diagram, circuit, graph, or figure — what it shows, labeled parts, and how they relate.
- Table contents, reproduced as a simple text table.

Output plain text only — no preamble, no "here is the transcription", just the content itself.`;

// gemini-2.5-flash was retired for new keys (404 "no longer available to new users").
const GEMINI_VISION_MODEL = process.env.GEMINI_VISION_MODEL?.trim() || "gemini-3.5-flash-lite";

const GROQ_VISION_MODEL =
  process.env.GROQ_VISION_MODEL?.trim() || "meta-llama/llama-4-scout-17b-16e-instruct";

/** Reads a page image (handwriting, diagrams, slides, textbook photos) via Gemini Vision / Groq. */
export async function describeImage(params: {
  base64: string;
  mediaType: string;
  /** Defaults to the course-material transcription prompt. */
  prompt?: string;
  /** Total attempts including the first. Default 4. */
  maxAttempts?: number;
}): Promise<string> {
  const prompt = params.prompt ?? VISION_PROMPT;
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const res = await withRetry(
      async () => {
        // Key goes in a header, not the query string, so it never lands in
        // URL logs or error messages.
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_VISION_MODEL}:generateContent`,
          {
            method: "POST",
            // Key in a header, not the query string, so it stays out of URL logs.
            headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: prompt },
                    {
                      inline_data: {
                        mime_type: params.mediaType,
                        data: params.base64,
                      },
                    },
                  ],
                },
              ],
            }),
          },
        );

        if (!response.ok) {
          const err = await response.text();
          // Attach the status so withRetry retries 429/5xx and friendlyMessage can classify it.
          throw Object.assign(
            new Error(`Gemini Vision error (${response.status}): ${err.slice(0, 500)}`),
            { status: response.status },
          );
        }

        const json = await response.json();
        const parts: Array<{ text?: string }> = json.candidates?.[0]?.content?.parts ?? [];
        return parts
          .map((p) => p.text ?? "")
          .join("")
          .trim();
      },
      { label: "Gemini (vision)", maxAttempts: params.maxAttempts },
    );

    return res;
  }

  // Fallback: Groq. llama-3.2-11b-vision-preview was decommissioned; Llama 4
  // Scout accepts images. GROQ_VISION_MODEL overrides it if Groq retires this one.
  const groq = getClient();
  const completion = await withRetry(
    () =>
      groq.chat.completions.create({
        model: GROQ_VISION_MODEL,
        max_tokens: 2048,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:${params.mediaType};base64,${params.base64}` },
              },
            ],
          },
        ],
      }),
    { label: "Groq (vision)", maxAttempts: params.maxAttempts },
  );

  return completion.choices[0]?.message?.content?.trim() ?? "";
}
