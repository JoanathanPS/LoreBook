import { NextResponse } from "next/server";
import { AccessToken, RoomConfiguration, TrackSource } from "livekit-server-sdk";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { liveKitEnv, notConfigured } from "@/lib/voice/start";
import { membersInChannels, resolveCallInvite, roomCourse } from "@/lib/rooms/server";
import { MAX_PEOPLE_PER_CHANNEL, roomName, type ChannelKind } from "@/lib/rooms/types";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Join a study-room channel and get a LiveKit token.
 * Course members join as themselves. A signed-in user holding a call link
 * (a course invite id) joins as a guest; they can join the course later.
 */
export async function POST(request: Request) {
  const env = liveKitEnv();
  if (!env) return notConfigured();

  const body = (await request.json().catch(() => ({}))) as { channelId?: string; invite?: string };
  if (!body.channelId || !UUID.test(body.channelId)) {
    return NextResponse.json({ error: "Pick a channel." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to join the call." }, { status: 401 });

  const admin = createAdminClient();
  const { data: channel } = await admin
    .from("room_channels")
    .select("id, course_id, name, kind")
    .eq("id", body.channelId)
    .maybeSingle<{ id: string; course_id: string; name: string; kind: ChannelKind }>();
  if (!channel) return NextResponse.json({ error: "Channel not found" }, { status: 404 });

  const course = await roomCourse(supabase, channel.course_id, user.id);
  let guest = false;
  if (!course) {
    const invite = body.invite && UUID.test(body.invite) ? await resolveCallInvite(admin, body.invite) : null;
    if (!invite || invite.courseId !== channel.course_id) {
      return NextResponse.json({ error: "You're not in this course." }, { status: 403 });
    }
    if (invite.expired) return NextResponse.json({ error: "This call link has expired. Ask for a new one." }, { status: 410 });
    // Guests can only join a call that's happening: an empty channel stays closed.
    const here = await membersInChannels(env, [channel.id]);
    if (!here[channel.id]) {
      return NextResponse.json(
        { error: "Nobody from the course is in this call right now. The link works while someone is in it." },
        { status: 409 },
      );
    }
    guest = true;
  }

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const { data: profile } = await admin
    .from("profiles")
    .select("display_name")
    .eq("user_id", user.id)
    .maybeSingle<{ display_name: string | null }>();
  const name =
    profile?.display_name?.trim() ||
    [meta.full_name, meta.name].find((v): v is string => typeof v === "string" && v.trim() !== "") ||
    "Student";

  const sources =
    channel.kind === "focus"
      ? [TrackSource.MICROPHONE]
      : [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];

  const token = new AccessToken(env.apiKey, env.apiSecret, {
    identity: user.id,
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
