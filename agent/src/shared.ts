// Keep in step with lib/voice/types.ts in the web app.
export const AGENT_NAME = "lorebook-tutor";
export const CARD_TOPIC = "lorebook.card";

export interface Metadata {
  mode?: "tutor" | "viva";
  sessionId: string;
  courseName: string;
  studentName: string | null;
  language: "auto" | "en" | "ta" | "hi";
  maxSeconds: number;
  apiBase: string;
  voiceKey: string;
}

export const LANGUAGE_RULE: Record<Metadata["language"], string> = {
  auto: "Reply in the language the student speaks: English, Tamil, Hindi, or a mix (Tanglish/Hinglish). Match their mix.",
  en: "Speak English (Indian English is fine).",
  ta: "Speak Tamil. Code-mixing with English is fine; keep technical terms in English.",
  hi: "Speak Hindi. Code-mixing with English is fine; keep technical terms in English.",
};

export async function callApi<T>(meta: Metadata, path: string, body: unknown, timeoutMs = 15_000): Promise<T> {
  const res = await fetch(`${meta.apiBase}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${meta.voiceKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export type SendCard = (card: Record<string, unknown>) => Promise<void>;
