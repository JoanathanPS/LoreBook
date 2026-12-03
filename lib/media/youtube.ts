import type { ExtractedSegment } from "@/lib/ingest/types";

/**
 * YouTube captions, free first:
 *  1. YouTube's own player API (Android client), which lists caption tracks
 *     without an API key. Works from many servers, but YouTube sometimes
 *     blocks datacenter IPs.
 *  2. Supadata (free plan, SUPADATA_API_KEY), native captions only, so it
 *     never spends AI-generation credits.
 * No captions anywhere: the caller tells the student to upload the file.
 */

export interface YouTubeTranscript {
  title: string | null;
  durationS: number | null;
  segments: ExtractedSegment[];
  via: "youtube" | "supadata";
}

export class NoCaptionsError extends Error {
  override name = "NoCaptionsError";
}

/** Supadata said the free quota is used up for the month. */
export class CaptionQuotaError extends Error {
  override name = "CaptionQuotaError";
}

const ANDROID_VERSION = "20.10.38";

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
}

interface PlayerResponse {
  playabilityStatus?: { status?: string; reason?: string };
  videoDetails?: { title?: string; lengthSeconds?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
}

export async function fetchYouTubeTranscript(videoId: string): Promise<YouTubeTranscript> {
  let meta: { title: string | null; durationS: number | null } = { title: null, durationS: null };
  try {
    const own = await viaPlayerApi(videoId);
    meta = { title: own.title, durationS: own.durationS };
    if (own.segments.length) return { ...own, via: "youtube" };
  } catch (err) {
    if (err instanceof NoCaptionsError) throw err;
    console.warn("[youtube] player API failed, trying Supadata:", err instanceof Error ? err.message : err);
  }

  const key = process.env.SUPADATA_API_KEY?.trim();
  if (!key) {
    throw new NoCaptionsError(
      "Couldn't read captions for this video. Download the video and upload the file instead.",
    );
  }
  const segments = await viaSupadata(videoId, key);
  const title = meta.title ?? (await oembedTitle(videoId));
  const last = segments[segments.length - 1]?.timestampRef ?? 0;
  return { title, durationS: meta.durationS ?? Math.ceil(last), segments, via: "supadata" };
}

async function viaPlayerApi(videoId: string): Promise<Omit<YouTubeTranscript, "via">> {
  const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": `com.google.android.youtube/${ANDROID_VERSION} (Linux; U; Android 14) gzip`,
    },
    body: JSON.stringify({
      context: { client: { clientName: "ANDROID", clientVersion: ANDROID_VERSION, androidSdkVersion: 34, hl: "en" } },
      videoId,
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`player API ${res.status}`);
  const data = (await res.json()) as PlayerResponse;
  const status = data.playabilityStatus?.status;
  if (status === "ERROR" || status === "LOGIN_REQUIRED" && /private/i.test(data.playabilityStatus?.reason ?? "")) {
    throw new NoCaptionsError(
      `YouTube says: ${data.playabilityStatus?.reason ?? "this video is unavailable"}. Check that the video is public.`,
    );
  }
  if (status !== "OK") throw new Error(`playability ${status}: ${data.playabilityStatus?.reason ?? ""}`);

  const title = data.videoDetails?.title ?? null;
  const durationS = data.videoDetails?.lengthSeconds ? Number(data.videoDetails.lengthSeconds) : null;
  const tracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  if (!tracks.length) return { title, durationS, segments: [] };

  const pick =
    tracks.find((t) => t.languageCode.startsWith("en") && t.kind !== "asr") ??
    tracks.find((t) => t.languageCode.startsWith("en")) ??
    tracks.find((t) => t.kind !== "asr") ??
    tracks[0];
  const trackUrl = pick.baseUrl.replace(/&fmt=[^&]*/, "");
  const xmlRes = await fetch(trackUrl, { signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (!xmlRes.ok) throw new Error(`caption track ${xmlRes.status}`);
  const segments = parseCaptionXml(await xmlRes.text());
  return { title, durationS, segments };
}

/** Handles both timedtext formats: <text start dur> (seconds) and srv3 <p t d> (ms). */
export function parseCaptionXml(xml: string): ExtractedSegment[] {
  const out: ExtractedSegment[] = [];
  const textRe = /<text[^>]*\bstart="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
  for (const m of xml.matchAll(textRe)) {
    const text = decodeEntities(m[2]);
    if (text) out.push({ text, timestampRef: Number(m[1]) });
  }
  if (out.length) return out;
  const pRe = /<p[^>]*\bt="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
  for (const m of xml.matchAll(pRe)) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, ""));
    if (text) out.push({ text, timestampRef: Number(m[1]) / 1000 });
  }
  return out;
}

function decodeEntities(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

interface SupadataResponse {
  content?: Array<{ text: string; offset: number; duration: number }> | string;
  jobId?: string;
  status?: "queued" | "active" | "completed" | "failed";
  error?: string | { message?: string } | null;
  message?: string;
}

async function viaSupadata(videoId: string, key: string): Promise<ExtractedSegment[]> {
  const params = new URLSearchParams({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    lang: "en",
    text: "false",
    mode: "native",
  });
  const headers = { "x-api-key": key };
  const res = await fetch(`https://api.supadata.ai/v1/transcript?${params}`, {
    headers,
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  let body = (await res.json().catch(() => ({}))) as SupadataResponse;

  if (res.status === 206 || body.error === "transcript-unavailable") {
    throw new NoCaptionsError(
      "This video has no captions. Download the video and upload the file instead; LoreBook will transcribe it.",
    );
  }
  if (res.status === 429 || res.status === 402) {
    throw new CaptionQuotaError("The free YouTube captions quota is used up for this month. Upload the video file instead.");
  }
  if (res.status === 202 || body.jobId) {
    // Long videos come back as a job. Poll briefly; the ingest step retries if it isn't done.
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      const poll = await fetch(`https://api.supadata.ai/v1/transcript/${body.jobId}`, { headers, cache: "no-store" });
      body = (await poll.json().catch(() => ({}))) as SupadataResponse;
      if (body.status === "completed") break;
      if (body.status === "failed") throw new NoCaptionsError("This video has no readable captions. Upload the video file instead.");
    }
    if (body.status !== "completed") throw new Error("Supadata transcript job still running");
  } else if (!res.ok) {
    throw new Error(`Supadata ${res.status}: ${body.message ?? JSON.stringify(body.error)}`);
  }

  if (!Array.isArray(body.content) || body.content.length === 0) {
    throw new NoCaptionsError("This video has no captions. Download the video and upload the file instead.");
  }
  return body.content
    .map((c) => ({ text: decodeEntities(c.text), timestampRef: c.offset / 1000 }))
    .filter((s) => s.text);
}

export async function oembedTitle(videoId: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`,
      { signal: AbortSignal.timeout(8_000), cache: "no-store" },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string };
    return data.title?.slice(0, 300) ?? null;
  } catch {
    return null;
  }
}
