import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enforceQuota } from "@/lib/quota";
import {
  classifyMediaLink,
  INSTAGRAM_MESSAGE,
  MAX_SOURCE_SECONDS,
  PART_SECONDS,
  SOURCE_TOO_LONG_MESSAGE,
} from "@/lib/media/links";
import { oembedTitle } from "@/lib/media/youtube";
import { LinkNotMediaError, probeMedia, resolveMediaUrl } from "@/lib/media/remote";
import { registerMediaDocument } from "@/lib/media/register";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * Adds a video link as a course source: YouTube (captions), or a direct
 * media URL / public Drive file / Vimeo video (ffmpeg + Whisper). Links are
 * checked here, so a sign-in page or an over-long video fails at once.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { courseId?: string; url?: string };
  if (!body.courseId || !body.url) return NextResponse.json({ error: "Paste a link first." }, { status: 400 });

  const link = classifyMediaLink(body.url);
  if (link.kind === "invalid") return NextResponse.json({ error: link.reason }, { status: 400 });
  if (link.kind === "instagram") return NextResponse.json({ error: INSTAGRAM_MESSAGE }, { status: 400 });

  const origin = new URL(request.url).origin;
  const documentId = crypto.randomUUID();

  try {
    if (link.kind === "youtube") {
      const title = await oembedTitle(link.videoId);
      if (!title) {
        return NextResponse.json(
          { error: "YouTube couldn't find that video, or it's private. Check the link opens without signing in." },
          { status: 400 },
        );
      }
      const limited = await enforceQuota(supabase, "upload");
      if (limited) return limited;
      const document = await registerMediaDocument({
        supabase,
        origin,
        documentId,
        userId: user.id,
        courseId: body.courseId,
        title,
        type: "video",
        storagePath: null,
        source: { source_kind: "youtube", source_url: link.url },
      });
      return NextResponse.json({ document });
    }

    let duration: number;
    try {
      duration = await probeMedia(await resolveMediaUrl(link));
    } catch (err) {
      if (err instanceof LinkNotMediaError) return NextResponse.json({ error: err.message }, { status: 400 });
      console.warn("[link] probe failed:", err);
      return NextResponse.json(
        { error: "Couldn't read a video from that link. Download it and upload the file instead." },
        { status: 400 },
      );
    }
    if (duration > MAX_SOURCE_SECONDS + 60) {
      return NextResponse.json({ error: SOURCE_TOO_LONG_MESSAGE }, { status: 400 });
    }

    const limited =
      (await enforceQuota(supabase, "upload")) ??
      (await enforceQuota(supabase, "transcribe", Math.ceil(duration / PART_SECONDS)));
    if (limited) return limited;

    const document = await registerMediaDocument({
      supabase,
      origin,
      documentId,
      userId: user.id,
      courseId: body.courseId,
      title: linkTitle(link),
      type: "video",
      storagePath: null,
      source: { source_kind: "url", source_url: link.url, duration_s: Math.round(duration) },
    });
    return NextResponse.json({ document });
  } catch (err) {
    console.error("[link] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not add the link" }, { status: 500 });
  }
}

function linkTitle(link: ReturnType<typeof classifyMediaLink>): string {
  if (link.kind === "vimeo") return `Vimeo video ${link.videoId}`;
  if (link.kind === "drive") return "Google Drive video";
  if (link.kind === "direct") {
    const name = decodeURIComponent(new URL(link.url).pathname.split("/").pop() ?? "").trim();
    return name || new URL(link.url).hostname;
  }
  return "Video";
}
