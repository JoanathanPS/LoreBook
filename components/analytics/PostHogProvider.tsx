"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { createClient } from "@/lib/supabase/client";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const UID_KEY = "lb-ph-uid";

let started = false;

/**
 * PostHog (product analytics + web analytics + replay). Events go through the
 * /ingest rewrite in next.config.ts so ad blockers don't drop them.
 * Identifies the signed-in user by Supabase id only (no email or name).
 */
export function PostHogProvider() {
  const pathname = usePathname();

  useEffect(() => {
    if (!KEY || started) return;
    started = true;
    posthog.init(KEY, {
      api_host: "/ingest",
      ui_host: "https://us.posthog.com",
      defaults: "2025-05-24",
      person_profiles: "identified_only",
      session_recording: { maskAllInputs: true },
    });
  }, []);

  // Keep identity in step with the Supabase session on every route change.
  useEffect(() => {
    if (!KEY) return;
    let alive = true;
    createClient()
      .auth.getSession()
      .then(({ data }) => {
        if (!alive) return;
        const user = data.session?.user;
        const known = localStorage.getItem(UID_KEY);
        if (user && !user.is_anonymous) {
          if (known !== user.id) {
            posthog.identify(user.id);
            localStorage.setItem(UID_KEY, user.id);
          }
        } else if (known) {
          posthog.reset();
          localStorage.removeItem(UID_KEY);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pathname]);

  return null;
}
