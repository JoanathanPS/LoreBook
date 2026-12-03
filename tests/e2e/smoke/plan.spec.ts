import { expect, test } from "@playwright/test";
import { env, loginAs, requireTestEnv } from "../helpers/login";

/** Hour plan and the decay map (backdated mastery + overdue cards fade stations). */
requireTestEnv();

test("plan shows exams and today's route", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Your exams" })).toBeVisible();
  await expect(page.getByText("CS3491 AI & ML").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /Today.s route/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The week ahead" })).toBeVisible();
});

test("decay map fades stations and shows the examiner", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto(`/map/${env("TEST_COURSE_SYLLABUS_ID")}`);
  await expect(page.locator('[data-memory="faded"], [data-memory="fading"]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: /Your examiner/ })).toBeVisible();
  await expect(page.getByText(/From 2 past papers/)).toBeVisible({ timeout: 60_000 });
});
