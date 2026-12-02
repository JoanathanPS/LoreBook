/**
 * Shared shapes between the web app and the LiveKit voice agent (`agent/`).
 * The agent keeps its own copy of these types (it is a separate package);
 * change both together.
 */

export const VOICE_AGENT_NAME = "lorebook-tutor";

/** Text-stream topic the agent uses to put cards on the student's screen. */
export const VOICE_CARD_TOPIC = "lorebook.card";

export type VoiceLanguage = "auto" | "en" | "ta" | "hi";

/** Sent to the agent as dispatch metadata. */
export interface VoiceAgentMetadata {
  mode: "tutor" | "viva";
  sessionId: string;
  courseName: string;
  studentName: string | null;
  language: VoiceLanguage;
  maxSeconds: number;
  /** Where the agent calls back: /api/voice/* and /api/viva/*. */
  apiBase: string;
  /** Signed key for those routes (lib/voice/session-key.ts). */
  voiceKey: string;
}

export interface VoiceSource {
  index: number;
  documentId: string;
  documentTitle: string;
  pageRef: number | null;
  timestampRef: number | null;
}

/** A card the agent shows on screen while it talks. */
export type VoiceCard =
  | { kind: "sources"; id: string; query: string; sources: VoiceSource[] }
  | { kind: "board"; id: string; title: string; body: string }
  | { kind: "question"; id: string; number: number; total: number; question: string; followUp: boolean }
  | { kind: "graded"; id: string; number: number; score: number; max: number; verdict: string };
