import { NextResponse } from "next/server";
import { TrackSource } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { liveKitEnv, notConfigured } from "@/lib/voice/start";
import { CALL_LINK_HOURS, loadChannels, roomCourse, roomPresence, roomService } from "@/lib/rooms/server";
import { MAX_CHANNELS, roomName, type ChannelKind } from "@/lib/rooms/types";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function access(courseId: string) {
  if (!UUID.test(courseId)) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const course = await roomCourse(supabase, courseId, user.id);
  return course ? { user, course } : null;
}

/** Channels and who is in them right now. Polled by the room page. */
export async function GET(_req: Request, { params }: { params: Promise<{ courseId: string }> }) {
  const env = liveKitEnv();
  if (!env) return notConfigured();
  const { courseId } = await params;
  const ok = await access(courseId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const channels = await loadChannels(createAdminClient(), courseId, ok.user.id);
  return NextResponse.json({ channels, presence: await roomPresence(env, channels) });
}

type Body =
  | { action: "addChannel"; name?: string; kind?: string }
  | { action: "callLink" }
  | { action: "deleteChannel"; channelId?: string }
  | { action: "mute" | "stopPresenting" | "lowerHand" | "remove"; channelId?: string; identity?: string };

/** Course owner only: manage channels and moderate people in a call. */
export async function POST(request: Request, { params }: { params: Promise<{ courseId: string }> }) {
  const env = liveKitEnv();
  if (!env) return notConfigured();
  const { courseId } = await params;
  const ok = await access(courseId);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!ok.course.isOwner) return NextResponse.json({ error: "Only the course owner can do that." }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as Body;
  const admin = createAdminClient();

  if (body.action === "callLink") {
    const { data: invite, error } = await admin
      .from("course_invites")
      .insert({
        course_id: courseId,
        created_by: ok.user.id,
        expires_at: new Date(Date.now() + CALL_LINK_HOURS * 3600 * 1000).toISOString(),
      })
      .select("id")
      .single();
    if (error || !invite) return NextResponse.json({ error: "Couldn't make a link." }, { status: 500 });
    return NextResponse.json({ id: invite.id, hours: CALL_LINK_HOURS });
  }

  if (body.action === "addChannel") {
    const name = (body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) return NextResponse.json({ error: "Give the channel a name." }, { status: 400 });
    const kind: ChannelKind = body.kind === "focus" ? "focus" : "talk";
    const existing = await loadChannels(admin, courseId, ok.user.id);
    if (existing.length >= MAX_CHANNELS) {
      return NextResponse.json({ error: `A room can have up to ${MAX_CHANNELS} channels.` }, { status: 400 });
    }
    const position = Math.max(-1, ...existing.map((c) => c.position)) + 1;
    const { error } = await admin
      .from("room_channels")
      .insert({ course_id: courseId, name, kind, position, created_by: ok.user.id });
    if (error) return NextResponse.json({ error: "Couldn't add the channel." }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const channelId = body.channelId;
  if (!channelId || !UUID.test(channelId)) return NextResponse.json({ error: "Pick a channel." }, { status: 400 });
  const { data: channel } = await admin
    .from("room_channels")
    .select("id")
    .eq("id", channelId)
    .eq("course_id", courseId)
    .maybeSingle();
  if (!channel) return NextResponse.json({ error: "Channel not found" }, { status: 404 });

  const svc = roomService(env);
  const room = roomName(channelId);

  if (body.action === "deleteChannel") {
    await svc.deleteRoom(room).catch(() => undefined);
    await admin.from("room_channels").delete().eq("id", channelId);
    return NextResponse.json({ ok: true });
  }

  const identity = "identity" in body ? body.identity : undefined;
  if (!identity) return NextResponse.json({ error: "Pick someone." }, { status: 400 });

  try {
    if (body.action === "remove") {
      await svc.removeParticipant(room, identity);
    } else if (body.action === "lowerHand") {
      await svc.updateParticipant(room, identity, { attributes: { hand: "" } });
    } else if (body.action === "mute") {
      const p = await svc.getParticipant(room, identity);
      const mic = p.tracks.find((t) => t.source === TrackSource.MICROPHONE);
      if (mic) await svc.mutePublishedTrack(room, identity, mic.sid, true);
    } else if (body.action === "stopPresenting") {
      // Taking away screen share unpublishes it. They keep their mic.
      await svc.updateParticipant(room, identity, {
        permission: {
          canSubscribe: true,
          canPublish: true,
          canPublishData: true,
          canUpdateMetadata: true,
          canPublishSources: [TrackSource.MICROPHONE],
        },
      });
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "They already left." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
