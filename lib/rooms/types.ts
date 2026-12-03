/** Study rooms: shapes shared by the API and the room UI. */

export type ChannelKind = "talk" | "focus";

export interface RoomChannel {
  id: string;
  name: string;
  kind: ChannelKind;
  position: number;
}

export interface RoomPerson {
  identity: string;
  name: string;
  presenting: boolean;
  hand: boolean;
  micOn: boolean;
  guest: boolean;
}

/** channel id → people in it right now. */
export type RoomPresence = Record<string, RoomPerson[]>;

export const MAX_CHANNELS = 12;
export const MAX_PEOPLE_PER_CHANNEL = 25;

export const DEFAULT_CHANNELS: { name: string; kind: ChannelKind }[] = [
  { name: "Study hall", kind: "talk" },
  { name: "Doubts", kind: "talk" },
  { name: "Focus", kind: "focus" },
];

export const roomName = (channelId: string) => `room-${channelId}`;
