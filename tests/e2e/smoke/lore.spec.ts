import { expect, test } from "@playwright/test";
import { adminClient, env, loginAs, requireTestEnv, userId } from "../helpers/login";

/** The Lore as the classmate: verify an open doubt, upvote a senior's paper. */
requireTestEnv();

test("classmate verifies a doubt and upvotes a senior's paper", async ({ page }) => {
  const admin = adminClient();
  const me = await userId(admin, "classmate");
  const doubtId = env("TEST_OPEN_DOUBT_ID");
  const shareId = env("TEST_SENIOR_SHARE_ID");
  // Undo a previous run.
  await admin.from("lore_doubt_replies").delete().eq("doubt_id", doubtId).eq("user_id", me);
  await admin.from("lore_doubts").update({ status: "open" }).eq("id", doubtId);
  await admin.from("lore_votes").delete().eq("share_id", shareId).eq("user_id", me);

  await loginAs(page, "classmate");
  await page.goto("/lore?code=CS3491");
  await expect(page.getByRole("heading", { level: 1, name: "The Lore" })).toBeVisible();
  await expect(page.getByText(/Lorebook Test Institute of Technology/i).first()).toBeVisible();

  const doubt = page.locator("li, article, div").filter({ hasText: "difference between bagging and boosting" }).last();
  await doubt.getByRole("button", { name: "Looks right" }).click();
  await expect(doubt.getByRole("button", { name: "Looks right" })).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(async () => (await admin.from("lore_doubt_replies").select("kind").eq("doubt_id", doubtId).eq("user_id", me)).data?.length)
    .toBe(1);

  const vote = page.getByRole("button", { name: /^Helpful, 1 vote$/ }).first();
  await vote.click();
  await expect(page.getByRole("button", { name: /^Helpful, 2 votes$/ }).first()).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await admin.from("lore_votes").select("share_id").eq("share_id", shareId).eq("user_id", me)).data?.length)
    .toBe(1);
});

test("stranger at another college has no CS3491 lore", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto("/lore?code=CS3491");
  await expect(page.getByRole("heading", { name: "Link a course to its syllabus" })).toBeVisible();
});
