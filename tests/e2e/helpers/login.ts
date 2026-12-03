import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Sign in as a seeded test role (scripts/seed-test-env.ts writes
 * .env.test.local; playwright.config.ts loads it).
 */
export type Role = "owner" | "classmate" | "senior" | "teacher" | "stranger";

export const env = (name: string) => process.env[name] ?? "";

export const hasTestEnv = () => !!env("TEST_OWNER_EMAIL") && !!env("TEST_OWNER_PASSWORD");

/** Skips the file when the test env hasn't been seeded. */
export function requireTestEnv() {
  test.skip(!hasTestEnv(), "Run scripts/seed-test-env.ts first (writes .env.test.local).");
}

export function credentials(role: Role) {
  const key = role.toUpperCase();
  return { email: env(`TEST_${key}_EMAIL`), password: env(`TEST_${key}_PASSWORD`) };
}

export async function loginAs(page: Page, role: Role) {
  const { email, password } = credentials(role);
  if (!email || !password) throw new Error(`No credentials for ${role}: run scripts/seed-test-env.ts`);
  await page.goto("/login");
  await page.locator("#signin-email").fill(email);
  await page.locator("#signin-password").fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await expect(page).not.toHaveURL(/\/welcome/);
}

/** A fresh browser context signed in as `role` (for two-person tests). */
export async function pageAs(browser: Browser, role: Role): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, role);
  return page;
}

/** Service-role client for arranging state before a test. */
export function adminClient(): SupabaseClient {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
}

export async function userId(admin: SupabaseClient, role: Role): Promise<string> {
  const { data } = await admin.from("profiles").select("user_id").eq("username", `lbt_${role}`).single();
  if (!data) throw new Error(`No profile for ${role}`);
  return data.user_id as string;
}
