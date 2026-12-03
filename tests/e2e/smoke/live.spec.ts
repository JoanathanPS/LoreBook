import { expect, test } from "@playwright/test";
import { env, loginAs, requireTestEnv } from "../helpers/login";

/** A finished Live quiz: host results (podium order) and a player's history. Read-only. */
requireTestEnv();

test("teacher sees the finished game's results", async ({ page }) => {
  await loginAs(page, "teacher");
  await page.goto("/live");
  await expect(page.getByText("CS3491 Unit 1 warm-up").first()).toBeVisible();
  await page.goto(`/live/${env("TEST_LIVE_GAME_ID")}/results`);
  await expect(page.getByRole("heading", { level: 1, name: "CS3491 Unit 1 warm-up" })).toBeVisible();
  for (const name of ["Classmate", "Owner", "Senior", "Stranger"]) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
});

test("owner sees it under games played", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/live");
  const played = page.locator("section", { has: page.getByRole("heading", { name: "Games you played" }) });
  await expect(played.getByText("CS3491 Unit 1 warm-up")).toBeVisible();
});
