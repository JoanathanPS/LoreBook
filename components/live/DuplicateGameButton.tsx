"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CopyPlus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

/** Run the same questions again: copies them into a new draft. */
export function DuplicateGameButton({ gameId }: { gameId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function duplicate() {
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await createClient().rpc("duplicate_live_game", { p_game_id: gameId });
    if (rpcError || !data) {
      setError(rpcError?.message ?? "Couldn't copy the game.");
      setBusy(false);
      return;
    }
    router.push(`/live/${data as string}/edit`);
  }

  return (
    <>
      <Button variant="outline" onClick={duplicate} disabled={busy}>
        <CopyPlus /> {busy ? "Copying…" : "Play again"}
      </Button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
