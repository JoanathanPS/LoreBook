"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ShareImageButton } from "./ShareImageButton";

/** "Share podium" story image after a live quiz. Hidden for guest (anonymous) players. */
export function PodiumShare({ gameId, className }: { gameId: string; className?: string }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    void createClient()
      .auth.getSession()
      .then(({ data }) => setShow(!!data.session && data.session.user.is_anonymous !== true));
  }, []);

  if (!show) return null;
  return (
    <ShareImageButton
      src={`/api/share/podium/${gameId}`}
      filename="lorebook-live-quiz.png"
      card="podium"
      label="Share podium"
      className={className}
    />
  );
}
