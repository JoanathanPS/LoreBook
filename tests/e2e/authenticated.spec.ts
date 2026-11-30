import path from "node:path";
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The main study loop against a real backend:
 * sign in -> create course -> upload PDF -> wait for "ready" -> ask (cited
 * answer) -> Make flashcards in chat -> find them in the Made menu.
 *
 * It creates a throwaway, already-onboarded account with the service key
 * and deletes it (and its course) afterwards, so no real password is ever
 * needed. Runs when NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * are set (playwright.config.ts loads .env.local). Spends real AI quota:
 * one embedding batch, one chat answer, one flashcard deck.
 *
 * Selectors use roles, labels and visible text, not class names.
 */

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const FIXTURE = path.resolve(__dirname, "../fixtures/sample.pdf");

test.skip(!URL || !SERVICE, "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to run the study loop.");

test.describe.configure({ mode: "serial" });

let admin: SupabaseClient;
const account = {
  email: `e2e-${randomBytes(4).toString("hex")}@lorebook.test`,
  password: randomBytes(24).toString("base64url"),
  id: "",
};

test.beforeAll(async () => {
  admin = createClient(URL!, SERVICE!, { auth: { persistSession: false } });
  const { data, error } = await admin.auth.admin.createUser({
    email: account.email,
    password: account.password,
    email_confirm: true,
    // Skips the welcome step, which has its own coverage.
    user_metadata: { full_name: "E2E Student", role: "student", onboarded: true },
  });
  if (error || !data.user) throw error ?? new Error("Couldn't create the e2e user");
  account.id = data.user.id;
});

test.afterAll(async () => {
  if (!account.id) return;
  await admin.from("courses").delete().eq("user_id", account.id);
  await admin.auth.admin.deleteUser(account.id);
});

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator("#signin-email").fill(account.email);
  await page.locator("#signin-password").fill(account.password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

test("upload, ask with citations, make flashcards in chat", async ({ page }) => {
  test.setTimeout(6 * 60_000);
  const courseName = `E2E Biology ${Date.now()}`;

  await signIn(page);

  // Create a course in the Depot; it opens the course hub.
  await page.goto("/library");
  await page.getByPlaceholder(/new course name/i).fill(courseName);
  await page.getByRole("button", { name: /new course/i }).click();
  await page.waitForURL(/\/course\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: courseName })).toBeVisible();
  const courseUrl = page.url();

  // Upload the fixture and wait for it to be read. Reloading reads status
  // from the server, so this doesn't depend on Realtime.
  // The upload runs in the page (storage, then /api/documents), so let it
  // finish before reloading; a first dev-server compile also needs hydration.
  await page.waitForLoadState("networkidle");
  const registered = page.waitForResponse(
    (r) => r.url().endsWith("/api/documents") && r.request().method() === "POST",
    { timeout: 60_000 },
  );
  await page.locator('input[type="file"]').first().setInputFiles(FIXTURE);
  expect((await registered).status(), "document register status").toBeLessThan(300);
  await expect(async () => {
    await page.goto(courseUrl);
    await expect(page.getByText("sample.pdf").first()).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText(/^ready$/i).first()).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 4 * 60_000, intervals: [5_000, 10_000] });

  // Ask: the answer must come from the PDF and cite it.
  await page.getByRole("link", { name: /ask this course/i }).click();
  await page.waitForURL(/\/chat\//);
  const box = page.getByPlaceholder(/ask anything about/i);
  await box.fill("Which pigment absorbs light during photosynthesis?");
  const chat = page.waitForResponse((r) => r.url().includes("/api/chat") && r.request().method() === "POST", {
    timeout: 60_000,
  });
  await box.press("Enter");
  expect((await chat).status(), "chat API status").toBe(200);
  await expect(page.getByText(/chlorophyll/i).last()).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("list", { name: /sources for this answer/i }).last()).toBeVisible({ timeout: 30_000 });

  // Make flashcards from the chat: a card lands in the thread.
  await page.getByRole("button", { name: /^make$/i }).click();
  await page.getByRole("menuitem", { name: /flashcards/i }).click();
  await expect(page.getByRole("link", { name: /flashcards ready/i })).toBeVisible({ timeout: 120_000 });

  // And it's listed under Flashcards in the Made menu.
  await page.getByRole("button", { name: /^made/i }).click();
  const made = page.getByRole("dialog", { name: /made in this course/i });
  await expect(made.getByRole("region", { name: "Flashcards" })).toBeVisible();
});
