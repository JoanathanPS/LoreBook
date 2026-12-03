import { expect, test } from "@playwright/test";
import { env, loginAs, requireTestEnv } from "../helpers/login";

/** Study rooms: a course member gets a LiveKit token; an outsider is refused. */
requireTestEnv();

test("classmate (member) mints a room token", async ({ page }) => {
  const courseId = env("TEST_COURSE_PDF_ID");
  await loginAs(page, "classmate");
  await page.goto("/rooms");
  await expect(page.getByRole("heading", { name: "Study rooms" })).toBeVisible();
  await expect(page.getByText("Biology (PDF)").first()).toBeVisible();

  const list = await page.request.get(`/api/rooms/${courseId}`);
  expect(list.ok()).toBeTruthy();
  const { channels } = (await list.json()) as { channels: Array<{ id: string }> };
  expect(channels.length).toBeGreaterThan(0);

  const res = await page.request.post("/api/rooms/token", { data: { channelId: channels[0].id } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { token: string; serverUrl: string };
  expect(body.token.split(".")).toHaveLength(3);
  expect(body.serverUrl).toMatch(/^wss:\/\//);
});

test("stranger is refused", async ({ page }) => {
  await loginAs(page, "stranger");
  const res = await page.request.get(`/api/rooms/${env("TEST_COURSE_PDF_ID")}`);
  expect(res.ok()).toBeFalsy();
});
