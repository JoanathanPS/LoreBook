import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enforceQuota } from "@/lib/quota";
import { MAX_SOURCE_SECONDS, PART_SECONDS, SOURCE_TOO_LONG_MESSAGE } from "@/lib/media/links";
import { registerMediaDocument } from "@/lib/media/register";

export const maxDuration = 60;
export const runtime = "nodejs";

interface Part {
  path: string;
  offset: number;
}

/**
 * Registers media the browser already cut into ~10-minute audio parts and
 * uploaded to Storage: a long video/audio file, or a lecture recording.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    documentId?: string;
    courseId?: string;
    title?: string;
    kind?: "upload" | "recording";
    type?: "audio" | "video";
    parts?: Part[];
    durationS?: number;
  };
  const { documentId, courseId, title, parts, durationS } = body;
  const kind = body.kind === "recording" ? "recording" : "upload";
  if (!documentId || !courseId || !title || !Array.isArray(parts) || !parts.length) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) return NextResponse.json({ error: "Bad document id" }, { status: 400 });

  const folder = `${user.id}/${documentId}/`;
  const maxParts = Math.ceil(MAX_SOURCE_SECONDS / PART_SECONDS) + 1;
  const valid =
    parts.length <= maxParts &&
    parts.every(
      (p, i) =>
        typeof p.path === "string" &&
        p.path.startsWith(folder) &&
        !p.path.includes("..") &&
        Number.isFinite(p.offset) &&
        p.offset >= 0 &&
        (i === 0 ? p.offset === 0 : p.offset > parts[i - 1].offset),
    );
  if (!valid) return NextResponse.json({ error: "Invalid audio parts" }, { status: 400 });

  const duration = Number(durationS) || parts[parts.length - 1].offset + PART_SECONDS;
  if (duration > MAX_SOURCE_SECONDS + 60) {
    await supabase.storage.from("documents").remove(parts.map((p) => p.path));
    return NextResponse.json({ error: SOURCE_TOO_LONG_MESSAGE }, { status: 400 });
  }

  const limited =
    (await enforceQuota(supabase, "upload")) ?? (await enforceQuota(supabase, "transcribe", parts.length));
  if (limited) {
    await supabase.storage.from("documents").remove(parts.map((p) => p.path));
    return limited;
  }

  try {
    const document = await registerMediaDocument({
      supabase,
      origin: new URL(request.url).origin,
      documentId,
      userId: user.id,
      courseId,
      title,
      type: body.type === "audio" || kind === "recording" ? "audio" : "video",
      storagePath: parts[0].path,
      source: {
        source_kind: kind,
        duration_s: Math.round(duration),
        media_parts: parts.map((p) => ({ path: p.path, offset: Math.round(p.offset * 1000) / 1000 })),
      },
    });
    return NextResponse.json({ document });
  } catch (err) {
    console.error("[media] register failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status: 500 });
  }
}
