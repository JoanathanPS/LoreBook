import type { Metadata } from "next";
import { JoinForm } from "@/components/live/JoinForm";

export const metadata: Metadata = {
  title: "Join a live quiz · LoreBook",
  description: "Enter the game PIN on the screen and pick a nickname. No account needed.",
};

export default async function PlayPage({ searchParams }: { searchParams: Promise<{ pin?: string }> }) {
  const { pin } = await searchParams;
  return <JoinForm initialPin={/^\d{6}$/.test(pin ?? "") ? pin! : ""} />;
}
