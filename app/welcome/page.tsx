import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { WelcomeForm } from "@/components/onboarding/WelcomeForm";

export const metadata: Metadata = { title: "Welcome · LoreBook" };

/** First visit after sign-up: who you are, so LoreBook (and classmates) know you. */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safeNext =
    next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/welcome") ? next : "/dashboard";

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");
  if (user.onboarded) redirect(safeNext);

  return <WelcomeForm defaultName={user.name ?? ""} email={user.email} next={safeNext} />;
}
