/**
 * Shared by scripts/seed-test-env.ts and scripts/reset-test-env.ts.
 * Test accounts live on @lorebook.test only; nothing else is ever touched.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient, User } from "@supabase/supabase-js";

export const TEST_DOMAIN = "@lorebook.test";
export const ENV_FILE = resolve(process.cwd(), ".env.test.local");

export const ROLES = ["owner", "classmate", "senior", "teacher", "stranger"] as const;
export type Role = (typeof ROLES)[number];

export const emailFor = (role: Role) => `${role}${TEST_DOMAIN}`;

/** Every auth user on the test domain (seeded roles and throwaway e2e users). */
export async function listTestUsers(admin: SupabaseClient): Promise<User[]> {
  const out: User[] = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    out.push(...data.users.filter((u) => u.email?.toLowerCase().endsWith(TEST_DOMAIN)));
    if (data.users.length < 1000) break;
  }
  return out;
}

export function readEnvFile(): Record<string, string> {
  if (!existsSync(ENV_FILE)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function writeEnvFile(values: Record<string, string>) {
  const body = [
    "# Written by scripts/seed-test-env.ts. Test accounts on @lorebook.test only. Never commit.",
    ...Object.entries(values).map(([k, v]) => `${k}=${v}`),
    "",
  ].join("\n");
  writeFileSync(ENV_FILE, body);
}
