import type { Metadata } from "next";
import { PlayerGame } from "@/components/live/PlayerGame";

export const metadata: Metadata = {
  title: "Live quiz · LoreBook",
  robots: { index: false },
};

export default async function PlayerPage({ params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  return <PlayerGame gameId={gameId} />;
}
