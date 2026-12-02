"use client";

import posthog from "posthog-js";

/** Sends a product event to PostHog. No-op when analytics isn't configured. */
export function track(event: string, props?: Record<string, unknown>) {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  try {
    posthog.capture(event, props);
  } catch {
    // Analytics must never break the app.
  }
}
