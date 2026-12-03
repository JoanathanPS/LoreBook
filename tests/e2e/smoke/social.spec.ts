import { expect, test } from "@playwright/test";
import { loginAs, requireTestEnv } from "../helpers/login";

/** Settings: friends, a pending request, referral, leaderboard; public profile. Read-only. */
requireTestEnv();

test("owner sees friends, a request, an invite and the leaderboard", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/settings");

  await expect(page.getByText("2 friends")).toBeVisible();
  await expect(page.getByText("Test Classmate").first()).toBeVisible();
  await expect(page.getByText("Requests")).toBeVisible();
  await expect(page.getByText("Test Stranger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();

  const invite = page.locator("#invite");
  await expect(invite.getByText("joined with your link")).toBeVisible();
  await expect(invite.getByText("bonus active until")).toBeVisible();

  const board = page.locator("#leaderboard");
  await expect(board.getByRole("link", { name: /Test Senior/ })).toBeVisible();
  await expect(board.getByRole("link", { name: /Test Owner \(you\)/ })).toBeVisible();
  await board.getByRole("tab", { name: /college/i }).first().click();
  await expect(board.getByRole("link", { name: /Test Classmate/ })).toBeVisible();
});

test("public profile renders", async ({ page }) => {
  await page.goto("/u/lbt_owner");
  await expect(page.getByText("Test Owner").first()).toBeVisible();
});
