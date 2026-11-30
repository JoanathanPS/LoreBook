/**
 * Turns an error from an API call into text a person can read.
 *
 * Some clients (the AI SDK chat transport, for one) put the raw response body
 * in `error.message`, so a 429 shows up as `{"error":"...","retryAfter":60}`.
 * This pulls the `error` field out when the message is our JSON shape.
 */
export function readableApiError(message: string | undefined | null, fallback = "Something went wrong."): string {
  if (!message) return fallback;
  const trimmed = message.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error) return parsed.error;
    } catch {
      // Not JSON after all; fall through to the raw message.
    }
  }
  return trimmed;
}
