import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { AccessToken, RoomConfiguration, TrackSource } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { liveKitEnv, notConfigured } from "@/lib/voice/start";
import { resolveCallInvite, roomCourse } from "@/lib/rooms/server";
import { MAX_PEOPLE_PER_CHANNEL, roomName, type ChannelKind } from "@/lib/rooms/types";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Join a study-room channel and get a LiveKit token.
 * Course members join as themselves. Anyone with a call link (a course
 * invite id) joins as a guest, signed in or not; anonymous guests give a
 * name and can only use their mic.
 */
export async function POST(request: Request) {
  const env = liveKitEnv();
  if (!env) return notConfigured();

  const body = (await request.json().catch(() => ({}))) as { channelId?: string; invite?: string; guestName?: string };
  if (!body.channelId || !UUID.test(body.channelId)) {
    return NextResponse.json({ error: "Pick a channel." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const admin = createAdminClient();
  const { data: channel } = await admin
    .from("room_channels")
    .select("id, course_id, name, kind")
    .eq("id", body.channelId)
    .maybeSingle<{ id: string; course_id: string; name: string; kind: ChannelKind }>();
  if (!channel) return NextResponse.json({ error: "Channel not found" }, { status: 404 });

  const course = user ? await roomCourse(supabase, channel.course_id, user.id) : null;
  let guest = false;
  if (!course) {
    const invite = body.invite && UUID.test(body.invite) ? await resolveCallInvite(admin, body.invite) : null;
    if (!invite || invite.courseId !== channel.course_id) {
      return NextResponse.json({ error: user ? "You're not in this course." : "Not signed in" }, { status: user ? 403 : 401 });
    }
    if (invite.expired) return NextResponse.json({ error: "This call link has expired. Ask for a new one." }, { status: 410 });
    guest = true;
  }

  let name = "Student";
  if (user) {
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name")
      .eq("user_id", user.id)
      .maybeSingle<{ display_name: string | null }>();
    name =
      profile?.display_name?.trim() ||
      [meta.full_name, meta.name].find((v): v is string => typeof v === "string" && v.trim() !== "") ||
      "Student";
  } else {
    const typed = (body.guestName ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
    if (!typed) return NextResponse.json({ error: "Type your name to join." }, { status: 400 });
    name = typed;
  }

  // Anonymous guests can talk but not share a screen.
  const sources =
    channel.kind === "focus" || !user
      ? [TrackSource.MICROPHONE]
      : [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];

  const token = new AccessToken(env.apiKey, env.apiSecret, {
    identity: user?.id ?? `guest-${randomBytes(6).toString("hex")}`,
    name,
    metadata: JSON.stringify({ owner: course?.isOwner ?? false, guest }),
    ttl: 6 * 60 * 60,
  });
  token.addGrant({
    room: roomName(channel.id),
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: true,
    canPublishSources: sources,
  });
  token.roomConfig = new RoomConfiguration({ maxParticipants: MAX_PEOPLE_PER_CHANNEL, emptyTimeout: 60 });

  return NextResponse.json({
    serverUrl: env.url,
    token: await token.toJwt(),
    channel: { id: channel.id, name: channel.name, kind: channel.kind },
    guest,
    canPresent: sources.includes(TrackSource.SCREEN_SHARE),
  });
}
