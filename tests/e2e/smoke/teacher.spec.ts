import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { adminClient, env, loginAs, pageAs, requireTestEnv, userId } from "../helpers/login";

/**
 * Teacher view (seed: teacher owns "CS3491 Class", classmate joined).
 * Writes: one viva assignment and one re-mark (both removed at the end), and
 * the stranger joins by code then is removed again.
 */
requireTestEnv();

const courseId = () => env("TEST_CLASS_COURSE_ID");
const code = () => env("TEST_CLASS_CODE");

test.describe.configure({ timeout: 120_000 });

test.beforeAll(() => {
  test.skip(!courseId() || !code(), "Re-run scripts/seed-test-env.ts (class not seeded).");
});

test.afterAll(async () => {
  const admin = adminClient();
  await admin.from("class_assignments").delete().eq("course_id", courseId()).eq("title", "E2E viva check");
  await admin.from("grading_attempts").update({ teacher_marks: null, teacher_id: null, teacher_note: null, teacher_at: null }).eq("course_id", courseId());
  await admin.from("course_members").delete().eq("course_id", courseId()).eq("user_id", await userId(admin, "stranger"));
});

test("teacher dashboard: roster, results, CSV", async ({ page }) => {
  await loginAs(page, "teacher");
  await page.goto(`/class/${courseId()}`);
  await expect(page.getByRole("heading", { level: 1, name: "CS3491 Class" })).toBeVisible();
  const students = page.getByTestId("students-table");
  await expect(students.getByText("Test Classmate")).toBeVisible();
  await expect(students.getByText("21CS001")).toBeVisible();
  // Only class members are listed: the owner is on the class list but hasn't joined.
  await expect(students.getByText("Test Owner")).toHaveCount(0);
  await expect(page.getByTestId("results-table").locator('th[title="CS3491 Unit 1 warm-up"]')).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText(/download marks/i).click()]);
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("Roll no,Name");
  expect(csv).toMatch(/21CS001,Test Classmate/);
  expect(csv).toContain("Live: CS3491 Unit 1 warm-up (/3)");
});

test("assign a viva; the classmate sees it with the privacy panel", async ({ browser }) => {
  const teacher = await pageAs(browser, "teacher");
  await teacher.goto(`/class/${courseId()}#assignments`);
  await teacher.locator('select[name="kind"]').selectOption("viva");
  await teacher.getByLabel("Title (optional)").fill("E2E viva check");
  await teacher.getByRole("button", { name: "Assign to class" }).click();
  await expect(teacher.getByTestId("assignments-table").getByText("E2E viva check")).toBeVisible();

  const student = await pageAs(browser, "classmate");
  await student.goto(`/course/${courseId()}`);
  const panel = student.getByTestId("class-panel");
  await expect(panel.getByText("E2E viva check")).toBeVisible();
  await expect(panel.getByText("Review 10 flashcards")).toBeVisible();
  await panel.getByText("What your teacher sees").click();
  await expect(panel.getByText(/your chats with lorebook/i)).toBeVisible();
  await teacher.context().close();
  await student.context().close();
});

test("teacher re-marks a mock answer; the classmate sees the new mark", async ({ browser }) => {
  const teacher = await pageAs(browser, "teacher");
  await teacher.goto(`/class/${courseId()}#overrides`);
  const item = teacher.locator("details", { hasText: "Mock paper" }).first();
  await item.locator("summary").click();
  await item.getByLabel("Your mark").fill("4");
  await item.getByLabel("Note").fill("Good, add an example next time");
  await item.getByRole("button", { name: "Save" }).click();
  await expect(item.getByText("Saved.")).toBeVisible();

  const student = await pageAs(browser, "classmate");
  await student.goto(`/course/${courseId()}`);
  const panel = student.getByTestId("class-panel");
  await expect(panel.getByText("Re-marked by your teacher")).toBeVisible();
  await expect(panel.getByText("4/5")).toBeVisible();
  await teacher.context().close();
  await student.context().close();
});

test("a student joins with the class code; outsiders can't open the dashboard", async ({ page }) => {
  await loginAs(page, "stranger");
  // notFound() streams (loading.tsx), so check the content rather than the status.
  await page.goto(`/class/${courseId()}`);
  await expect(page.getByText(/not found|404|doesn.t exist/i).first()).toBeVisible();
  await expect(page.getByTestId("students-table")).toHaveCount(0);
  const csv = await page.request.get(`/api/class/${courseId()}/csv`);
  expect(csv.status()).toBe(403);

  await page.goto(`/c/${code()}`);
  await expect(page.getByRole("heading", { name: /join cs3491 class/i })).toBeVisible();
  await page.getByRole("button", { name: "Join class" }).click();
  await page.waitForURL(new RegExp(`/course/${courseId()}`));
  await expect(page.getByTestId("class-panel")).toBeVisible();
});
