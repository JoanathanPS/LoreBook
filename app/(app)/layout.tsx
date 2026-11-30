import { LazyCommandPalette } from "@/components/app/LazyCommandPalette";
import { AppShell } from "@/components/app/AppShell";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadShell } from "@/lib/shell/load-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  // Middleware already redirects signed-out visitors on protected routes;
  // anything left here (e.g. /join preview) renders without the rail data.
  const shell = user ? await loadShell(supabase, user.id) : { courses: [], threads: [] };

  return (
    <AppShell courses={shell.courses} threads={shell.threads} email={user?.email ?? null}>
      {children}
      <LazyCommandPalette />
    </AppShell>
  );
}
