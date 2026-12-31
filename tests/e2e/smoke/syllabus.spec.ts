import { expect, test } from "@playwright/test";
import { adminClient, loginAs, requireTestEnv, userId } from "../helpers/login";

/** Upload once: the Depot asks for a syllabus, reads it, and adds the picked courses. */
requireTestEnv();

// The layout of a course page copied out of vstudy.
const PASTE = `ZZA0110 - SMOKE TEST NETWORKS
Syllabus
4 topics
1
Reference models, topologies and transmission media
CO1
0 sub-topics
2
Framing, error detection
CO1
0 sub-topics
3
IP addressing, subnetting and routing
CO2
0 sub-topics
4
TCP, congestion control
CO3
0 sub-topics`;

async function clean() {
  const admin = adminClient();
  const uid = await userId(admin, "stranger");
  await admin.from("courses").delete().eq("user_id", uid).like("name", "ZZA%");
  await admin.from("course_templates").delete().eq("created_by", uid).like("code", "ZZA%");
  await admin.auth.admin.updateUserById(uid, { user_metadata: { syllabus_asked: false } });
}

test.beforeEach(clean);
test.afterEach(clean);

test("paste a syllabus once and get the course", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto("/library");
  await expect(page.getByRole("heading", { name: "Upload your syllabus once" })).toBeVisible();

  await page.getByLabel("University").fill("saveetha");
  await page.getByLabel("Regulation").fill("R-2025");
  await page.getByRole("button", { name: "Paste text instead" }).click();
  await page.getByLabel("Syllabus text").fill(PASTE);
  await page.getByRole("button", { name: "Read this" }).click();
  await expect(page.getByRole("heading", { name: "Found 1 course" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add course" }).click();

  const course = page.getByRole("main").getByRole("link", { name: /ZZA01 Smoke/ }).first();
  // The class code ZZA0110 is course ZZA01.
  await expect(course).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Upload your syllabus once" })).toHaveCount(0);

  await course.click();
  await expect(page.getByText("Subnetting", { exact: false }).first()).toBeAttached({ timeout: 20_000 });
});

test("not now stops the question for good", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto("/library");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("heading", { name: "Upload your syllabus once" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upload your syllabus once" })).toHaveCount(0);
});
