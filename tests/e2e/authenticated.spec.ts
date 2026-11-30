import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * Full study loop against a real backend:
 * sign in -> create course -> upload PDF -> wait for "ready" -> chat -> quiz.
 *
 * Needs an existing, email-confirmed test account:
 *   E2E_EMAIL=... E2E_PASSWORD=... npm run test:e2e
 * Skipped when those aren't set. It spends real AI quota (one embedding
 * batch, one chat answer, one quiz) and deletes the course it creates.
 *
 * Selectors use roles, labels and visible text rather than class names, so
 * they survive restyling of the library and chat pages.
 */

const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const FIXTURE = path.resolve(__dirname, "../fixtures/sample.pdf");

test.skip(!EMAIL || !PASSWORD, "Set E2E_EMAIL and E2E_PASSWORD to run the authenticated flow.");

test.describe.configure({ mode: "serial" });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator("#signin-email").fill(EMAIL!);
  await page.locator("#signin-password").fill(PASSWORD!);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL(/\/library/, { timeout: 30_000 });
}

/** The smallest element that contains both the course name and its file input. */
function courseCard(page: Page, courseName: string) {
  return page
    .getByText(courseName, { exact: true })
    .first()
    .locator("xpath=ancestor::*[.//input[@type='file']][1]");
}

test("upload, chat and quiz on a fresh course", async ({ page }) => {
  test.setTimeout(6 * 60_000);
  const courseName = `E2E Biology ${Date.now()}`;

  await signIn(page);

  // Create a course.
  await page.getByPlaceholder(/new course name/i).fill(courseName);
  await page.getByRole("button", { name: /^create$/i }).click();
  await expect(page.getByText(courseName, { exact: true })).toBeVisible({ timeout: 20_000 });

  try {
    const card = courseCard(page, courseName);

    // Upload the fixture PDF.
    await card.locator('input[type="file"]').setInputFiles(FIXTURE);

    // Wait until the document row says "ready" (the worker runs right after upload).
    // Reloading each round reads the status from the server, so the test
    // doesn't depend on Realtime being enabled.
    await expect(async () => {
      await page.reload();
      const readyRow = courseCard(page, courseName)
        .locator("div", { hasText: "sample.pdf" })
        .filter({ hasText: /\bready\b/i })
        .first();
      await expect(readyRow).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 3 * 60_000, intervals: [5_000, 10_000] });

    // Ask a question in chat and expect a grounded answer.
    await courseCard(page, courseName).getByRole("link", { name: /chat/i }).first().click();
    await page.waitForURL(/\/chat\//);
    const input = page.getByRole("textbox").last();
    await input.fill("Which pigment absorbs light during photosynthesis?");
    const chatResponse = page.waitForResponse(
      (r) => r.url().includes("/api/chat") && r.request().method() === "POST",
      { timeout: 60_000 },
    );
    await input.press("Enter");
    const res = await chatResponse;
    expect(res.status(), "chat API status").toBe(200);
    await expect(page.getByText(/chlorophyll/i).last()).toBeVisible({ timeout: 60_000 });

    // Generate a quiz from the library.
    await page.goto("/library");
    await courseCard(page, courseName).getByRole("button", { name: /^quiz$/i }).click();
    await page.waitForURL(/\/study\/quiz\//, { timeout: 90_000 });
    await expect(page.locator("main")).toBeVisible();
  } finally {
    await deleteCourse(page, courseName);
  }
});

/** Best-effort cleanup through the UI's delete button. */
async function deleteCourse(page: Page, courseName: string) {
  try {
    await page.goto("/library");
    await page.getByRole("button", { name: `Delete ${courseName}` }).click({ timeout: 10_000 });
    await page.getByRole("dialog").getByRole("button", { name: /^delete course$/i }).click();
    await expect(page.getByText(courseName, { exact: true })).toHaveCount(0, { timeout: 15_000 });
  } catch (err) {
    console.warn(`[e2e] could not delete course "${courseName}":`, err);
  }
}
