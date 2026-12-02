import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LazyCommandPalette } from "@/components/app/LazyCommandPalette";
import { AppShell } from "@/components/app/AppShell";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadShell } from "@/lib/shell/load-shell";
import { ReferralClaimer } from "@/components/social/ReferralClaimer";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  // First visit: ask who they are before anything else.
  if (user && !user.onboarded) {
    const here = (await headers()).get("x-pathname") ?? "/dashboard";
    redirect(`/welcome?next=${encodeURIComponent(here)}`);
  }
  // Middleware already redirects signed-out visitors on protected routes;
  // anything left here (e.g. /join preview) renders without the rail data.
  const shell = user ? await loadShell(supabase, user.id) : { courses: [], threads: [] };

  return (
    <AppShell courses={shell.courses} threads={shell.threads} email={user?.email ?? null}>
      {children}
      <LazyCommandPalette />
      {user && <ReferralClaimer />}
    </AppShell>
  );
}
