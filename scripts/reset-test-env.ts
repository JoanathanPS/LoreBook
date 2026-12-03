/**
 * Deletes every @lorebook.test user and their data (seeded roles and any
 * throwaway e2e accounts). Nothing on another domain is touched.
 *
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/reset-test-env.ts
 *
 * Rows cascade from auth.users; storage files are removed per user folder.
 * Shared Lore drops (one per course code per day) are left alone.
 */
import { createClient } from "@supabase/supabase-js";
import { TEST_DOMAIN, listTestUsers } from "./lib/test-env";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url || !service) throw new Error("Missing Supabase env vars (run with --env-file=.env.local).");
const admin = createClient(url, service, { auth: { persistSession: false } });

async function removeFolder(prefix: string) {
  const { data: entries } = await admin.storage.from("documents").list(prefix, { limit: 1000 });
  for (const e of entries ?? []) {
    const path = `${prefix}/${e.name}`;
    if (e.id) await admin.storage.from("documents").remove([path]);
    else await removeFolder(path);
  }
}

async function main() {
  const users = await listTestUsers(admin);
  for (const u of users) {
    if (!u.email?.toLowerCase().endsWith(TEST_DOMAIN)) continue; // belt and braces
    await removeFolder(u.id);
    // Hosted games keep course_id SET NULL; delete them explicitly with the host.
    await admin.from("live_games").delete().eq("host_id", u.id);
    const { error } = await admin.auth.admin.deleteUser(u.id);
    if (error) throw new Error(`delete ${u.email}: ${error.message}`);
    console.log(`deleted ${u.email}`);
  }
  console.log(`${users.length} test user(s) removed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
