import { RoomServiceClient, TrackSource } from "livekit-server-sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveKitEnv } from "@/lib/voice/start";
import { DEFAULT_CHANNELS, roomName, type RoomChannel, type RoomPresence } from "./types";

/**
 * The course behind a study room, if the user owns it or joined it.
 * Uses the caller's RLS client, so it only returns courses they can see.
 */
export async function roomCourse(
  supabase: SupabaseClient,
  courseId: string,
  userId: string,
): Promise<{ id: string; name: string; isOwner: boolean } | null> {
  const { data } = await supabase
    .from("courses")
    .select("id, name, user_id")
    .eq("id", courseId)
    .maybeSingle<{ id: string; name: string; user_id: string }>();
  if (!data) return null;
  return { id: data.id, name: data.name, isOwner: data.user_id === userId };
}

/** Channels for a course, creating the defaults the first time anyone opens it. */
export async function loadChannels(admin: SupabaseClient, courseId: string, userId: string): Promise<RoomChannel[]> {
  const read = () =>
    admin
      .from("room_channels")
      .select("id, name, kind, position")
      .eq("course_id", courseId)
      .order("position")
      .order("created_at")
      .returns<RoomChannel[]>();
  const { data } = await read();
  if (data && data.length > 0) return data;
  await admin.from("room_channels").insert(
    DEFAULT_CHANNELS.map((c, i) => ({ course_id: courseId, name: c.name, kind: c.kind, position: i, created_by: userId })),
  );
  return (await read()).data ?? [];
}

export function roomService(env: LiveKitEnv): RoomServiceClient {
  return new RoomServiceClient(env.url.replace(/^ws/, "http"), env.apiKey, env.apiSecret);
}

/** Who is in each channel right now, straight from LiveKit. */
export async function roomPresence(env: LiveKitEnv, channels: RoomChannel[]): Promise<RoomPresence> {
  const out: RoomPresence = Object.fromEntries(channels.map((c) => [c.id, []]));
  if (channels.length === 0) return out;
  const svc = roomService(env);
  try {
    const live = await svc.listRooms(channels.map((c) => roomName(c.id)));
    await Promise.all(
      live
        .filter((r) => r.numParticipants > 0)
        .map(async (r) => {
          const id = r.name.replace(/^room-/, "");
          const people = await svc.listParticipants(r.name);
          // Privacy mode: people who asked not to be listed stay off the channel list.
          out[id] = people
            .filter((p) => p.attributes?.private !== "1")
            .map((p) => ({
              identity: p.identity,
              name: p.name || "Student",
              presenting: p.tracks.some((t) => t.source === TrackSource.SCREEN_SHARE && !t.muted),
              hand: p.attributes?.hand === "1",
              micOn: p.tracks.some((t) => t.source === TrackSource.MICROPHONE && !t.muted),
              guest: p.metadata.includes('"guest":true'),
            }));
        }),
    );
  } catch (err) {
    console.error("[rooms] presence failed:", err instanceof Error ? err.message : err);
  }
  return out;
}

/** Head count per channel for the rooms list, leaving out people in privacy mode. */
export async function roomCounts(env: LiveKitEnv, channelIds: string[]): Promise<Record<string, number>> {
  if (channelIds.length === 0) return {};
  const svc = roomService(env);
  try {
    const live = (await svc.listRooms(channelIds.map(roomName))).filter((r) => r.numParticipants > 0);
    const counted = await Promise.all(
      live.map(async (r) => {
        const people = await svc.listParticipants(r.name);
        return [r.name.replace(/^room-/, ""), people.filter((p) => p.attributes?.private !== "1").length] as const;
      }),
    );
    return Object.fromEntries(counted);
  } catch {
    return {};
  }
}

/**
 * A course invite used as a call link. Anyone holding it can join the
 * course's channels as a guest; joining the course itself stays a separate
 * step (/join/<id>).
 */
export async function resolveCallInvite(
  admin: SupabaseClient,
  inviteId: string,
): Promise<{ id: string; courseId: string; courseName: string; ownerId: string; expired: boolean } | null> {
  const { data } = await admin
    .from("course_invites")
    .select("id, course_id, expires_at, courses(name, user_id)")
    .eq("id", inviteId)
    .maybeSingle<{ id: string; course_id: string; expires_at: string; courses: { name: string; user_id: string } | null }>();
  if (!data?.courses) return null;
  return {
    id: data.id,
    courseId: data.course_id,
    courseName: data.courses.name,
    ownerId: data.courses.user_id,
    expired: new Date(data.expires_at).getTime() <= Date.now(),
  };
}

/** Call links expire quickly: they're for "come join us now", not standing invites. */
export const CALL_LINK_HOURS = 6;

/**
 * Course members (not guests) in each channel right now, counting people in
 * privacy mode. A call link only works while one of them is in the call, so
 * an empty channel never hands out tokens.
 */
export async function membersInChannels(env: LiveKitEnv, channelIds: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = Object.fromEntries(channelIds.map((id) => [id, 0]));
  if (channelIds.length === 0) return out;
  const svc = roomService(env);
  try {
    const live = (await svc.listRooms(channelIds.map(roomName))).filter((r) => r.numParticipants > 0);
    await Promise.all(
      live.map(async (r) => {
        const people = await svc.listParticipants(r.name);
        out[r.name.replace(/^room-/, "")] = people.filter((p) => !p.metadata.includes('"guest":true')).length;
      }),
    );
  } catch (err) {
    console.error("[rooms] member count failed:", err instanceof Error ? err.message : err);
  }
  return out;
}
