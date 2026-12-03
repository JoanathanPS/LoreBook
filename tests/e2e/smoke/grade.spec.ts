import path from "node:path";
import { expect, test } from "@playwright/test";
import { adminClient, env, loginAs, requireTestEnv, userId } from "../helpers/login";

/** /grade: mark a photographed handwritten answer. Spends one AI grading call. */
requireTestEnv();

test("grades a handwritten answer photo", async ({ page }) => {
  test.setTimeout(150_000);
  await loginAs(page, "owner");
  await page.goto(`/grade/${env("TEST_COURSE_PDF_ID")}`);
  await expect(page.getByRole("heading", { name: "Grade a handwritten answer" })).toBeVisible();
  await page.getByLabel("Question").fill("Explain the two stages of photosynthesis.");
  await page.getByLabel(/Marks available/).fill("5");
  await page.locator('input[type="file"]').setInputFiles(path.resolve(__dirname, "../../fixtures/handwritten-answer.png"));
  await page.getByRole("button", { name: "Grade my answer" }).click();
  await expect(page.getByRole("heading", { name: "Your marking" })).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/\/\s*5/).first()).toBeVisible();

  const admin = adminClient();
  const { data } = await admin
    .from("grading_attempts")
    .select("awarded_marks")
    .eq("user_id", await userId(admin, "owner"))
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  expect(Number(data?.awarded_marks)).toBeGreaterThan(0);
});
