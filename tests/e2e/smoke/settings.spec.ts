import { expect, test } from "@playwright/test";
import { adminClient, loginAs, pageAs, requireTestEnv, userId } from "../helpers/login";

/** Settings buttons finish, and the cards show the result without a reload. */
requireTestEnv();

test("save profile finishes every time", async ({ page }) => {
  await loginAs(page, "senior");
  await page.goto("/settings");
  const save = page.getByRole("button", { name: "Save profile" });
  // The stuck button this guards against didn't happen on every click.
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await save.click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(save).toBeEnabled();
  }
});

test("send and cancel a friend request", async ({ browser }) => {
  const admin = adminClient();
  const [senior, stranger] = await Promise.all([userId(admin, "senior"), userId(admin, "stranger")]);
  const between = `and(requester.eq.${senior},addressee.eq.${stranger}),and(requester.eq.${stranger},addressee.eq.${senior})`;
  await admin.from("friendships").delete().or(between);
  try {
    const page = await pageAs(browser, "senior");
    await page.goto("/settings");
    const friends = page.locator("#friends");
    await friends.getByLabel("Friend's username").fill("lbt_stranger");
    await friends.getByRole("button", { name: "Add" }).click();
    await expect(friends.getByText("Request sent.")).toBeVisible();
    const cancel = friends.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeEnabled();
    await cancel.click();
    await expect(cancel).toHaveCount(0);
  } finally {
    await admin.from("friendships").delete().or(between);
  }
});
