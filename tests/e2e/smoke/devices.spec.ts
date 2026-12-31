import { expect, test } from "@playwright/test";
import { loginAs, requireTestEnv } from "../helpers/login";

/** Settings lists signed-in devices and can sign one out. */
requireTestEnv();

const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

test("sign another device out", async ({ page, browser }) => {
  const other = await (await browser.newContext({ userAgent: FIREFOX })).newPage();
  await loginAs(other, "stranger");
  await other.goto("/settings");
  await expect(other.locator("#devices").getByText("This device")).toBeVisible();

  await loginAs(page, "stranger");
  await page.goto("/settings");
  const devices = page.locator("#devices");
  await expect(devices.getByText("Chrome on Windows").first()).toBeVisible();
  const buttons = devices.getByRole("button", { name: "Sign out Firefox on Windows" });
  const before = await buttons.count();
  await buttons.first().click();
  await expect(buttons).toHaveCount(before - 1);

  await other.goto("/library");
  await expect(other).toHaveURL(/\/login\?ended=1/);
  await expect(other.getByText("signed out from another device")).toBeVisible();

  // The device that did it stays signed in.
  await page.goto("/library");
  await expect(page).toHaveURL(/\/library/);
});

test("the account menu offers devices and the Android app", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto("/library");
  await page.locator("summary[title*='lorebook.test']").first().click();
  await expect(page.getByRole("link", { name: "Manage devices" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Install on Android" })).toHaveAttribute("href", "/download");
});
