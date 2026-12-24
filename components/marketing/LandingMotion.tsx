"use client";

import { useEffect } from "react";
import { useReducedMotion } from "@/lib/hooks/useReducedMotion";

/**
 * Loads the scroll motion after the page is up, so GSAP and Lenis are not
 * part of the first download. Never loads under prefers-reduced-motion.
 */
export function LandingMotion() {
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (reducedMotion) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    import("./landingScroll")
      .then(({ startLandingMotion }) => {
        if (!cancelled) stop = startLandingMotion();
      })
      .catch(() => {}); // Offline or blocked: the page works without motion.
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [reducedMotion]);

  return null;
}
