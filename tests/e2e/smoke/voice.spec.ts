import { expect, test } from "@playwright/test";
import { adminClient, env, loginAs, requireTestEnv } from "../helpers/login";

/**
 * Voice tutor: the page loads and the token route mints a LiveKit token.
 * Nobody joins the room, so the agent never starts; the session row is
 * deleted so the daily minutes aren't used up.
 */
requireTestEnv();

test("owner mints a voice tutor token", async ({ page }) => {
  await loginAs(page, "owner");
  await page.goto("/voice");
  await expect(page.getByRole("heading", { name: "Voice tutor" })).toBeVisible();

  const res = await page.request.post("/api/voice/token", { data: { courseId: env("TEST_COURSE_PDF_ID") } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { sessionId: string; token: string; maxSeconds: number };
  expect(body.token.split(".")).toHaveLength(3);
  expect(body.maxSeconds).toBeGreaterThan(0);
  await adminClient().from("voice_sessions").delete().eq("id", body.sessionId);
});

test("stranger can't start a call on someone else's course", async ({ page }) => {
  await loginAs(page, "stranger");
  const res = await page.request.post("/api/voice/token", { data: { courseId: env("TEST_COURSE_PDF_ID") } });
  expect(res.status()).toBe(404);
});
