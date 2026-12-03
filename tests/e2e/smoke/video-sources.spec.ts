import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, env, loginAs, requireTestEnv, userId } from "../helpers/login";

/**
 * Video/audio sources: YouTube captions, a .mov cut into audio parts in the
 * browser, a direct media link and the lecture recorder (fake microphone
 * playing tests/fixtures/lecture.wav). Each must become a ready source whose
 * transcript links open the player at the cited second.
 *
 * Spends: Whisper on ~1.5 min of audio, a few embeddings. Deletes what it adds.
 */
requireTestEnv();

const FIXTURES = path.resolve(__dirname, "../../fixtures");
const YOUTUBE = "https://www.youtube.com/watch?v=aircAruvnKk"; // 3Blue1Brown, English captions

test.describe.configure({ mode: "serial" });
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${path.join(FIXTURES, "lecture.wav")}`,
    ],
  },
});

const created: string[] = [];
const courseId = () => env("TEST_COURSE_PDF_ID");

async function waitReady(admin: SupabaseClient, id: string, timeoutMs = 240_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const { data } = await admin.from("documents").select("status, error_message, stage").eq("id", id).single();
    if (data?.status === "ready") return;
    if (data?.status === "error") throw new Error(`Document failed: ${data.error_message}`);
    if (Date.now() > until) throw new Error(`Timed out at stage ${data?.stage}`);
    await new Promise((r) => setTimeout(r, 4_000));
  }
}

async function latestDoc(admin: SupabaseClient, after: string, kind: string) {
  const owner = await userId(admin, "owner");
  for (let i = 0; i < 30; i++) {
    const { data } = await admin
      .from("documents")
      .select("id, source_kind")
      .eq("user_id", owner)
      .eq("source_kind", kind)
      .gt("created_at", after)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      created.push(data.id);
      return data.id as string;
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  throw new Error(`No ${kind} document appeared`);
}

async function expectTimestamps(admin: SupabaseClient, id: string, phrase: RegExp) {
  const { data } = await admin
    .from("document_chunks")
    .select("content, timestamp_ref")
    .eq("document_id", id)
    .order("chunk_index");
  expect(data?.length ?? 0).toBeGreaterThan(0);
  expect(data!.every((c) => c.timestamp_ref !== null)).toBe(true);
  expect(data!.map((c) => c.content).join(" ")).toMatch(phrase);
}

async function openCourse(page: Page) {
  await page.goto(`/course/${courseId()}`);
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
}

test.afterAll(async () => {
  const admin = adminClient();
  for (const id of created) {
    const { data } = await admin.from("documents").select("storage_path, media_parts").eq("id", id).maybeSingle();
    const paths = [data?.storage_path, ...((data?.media_parts as Array<{ path: string }> | null) ?? []).map((p) => p.path)];
    const unique = [...new Set(paths.filter(Boolean) as string[])];
    if (unique.length) await admin.storage.from("documents").remove(unique);
    await admin.from("documents").delete().eq("id", id);
  }
});

test("instagram reel links explain what to do instead", async ({ page }) => {
  await loginAs(page, "owner");
  await openCourse(page);
  await page.getByLabel("Video link").fill("https://www.instagram.com/reel/C1a2b3c4d5e/");
  await page.getByRole("button", { name: "Add video" }).click();
  await expect(page.getByText(/save the reel to your phone/i)).toBeVisible();
});

test("youtube link becomes a source with timestamp citations", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const started = new Date().toISOString();
  await loginAs(page, "owner");
  await openCourse(page);
  await page.getByLabel("Video link").fill(YOUTUBE);
  await page.getByRole("button", { name: "Add video" }).click();
  await expect(page.getByText(/transcript is on its way/i)).toBeVisible({ timeout: 30_000 });
  const id = await latestDoc(admin, started, "youtube");
  await waitReady(admin, id);
  await expectTimestamps(admin, id, /neural network/i);

  // A transcript line opens the embed at its second.
  await page.goto(`/document/${id}`);
  const stamp = page.getByRole("link", { name: /^\d+:\d{2}$/ }).nth(1);
  const href = (await stamp.getAttribute("href")) ?? "";
  const second = Number(new URL(href, "https://x").searchParams.get("t"));
  expect(second).toBeGreaterThan(0);
  await stamp.click();
  await expect(page.getByTestId("youtube-embed")).toHaveAttribute("src", new RegExp(`start=${second}\\b`));
});

test(".mov upload is cut into audio in the browser and transcribed", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const started = new Date().toISOString();
  await loginAs(page, "owner");
  await openCourse(page);
  await page.locator('input[type="file"]').first().setInputFiles(path.join(FIXTURES, "lecture.mov"));
  const id = await latestDoc(admin, started, "upload");
  await waitReady(admin, id);
  await expectTimestamps(admin, id, /calvin cycle/i);
  await page.goto(`/document/${id}?t=10`);
  await expect(page.locator("audio")).toBeVisible();
});

test("direct media link is read server-side", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  // A public https link to an mp3 (a signed Storage URL stands in for any host).
  const owner = await userId(admin, "owner");
  const fixturePath = `${owner}/e2e-direct-link/lecture.mp3`;
  await admin.storage.from("documents").upload(fixturePath, readFileSync(path.join(FIXTURES, "lecture.mp3")), {
    contentType: "audio/mpeg",
    upsert: true,
  });
  const { data: signed } = await admin.storage.from("documents").createSignedUrl(fixturePath, 900);
  const started = new Date().toISOString();
  try {
    await loginAs(page, "owner");
    await openCourse(page);
    await page.getByLabel("Video link").fill(signed!.signedUrl);
    await page.getByRole("button", { name: "Add video" }).click();
    await expect(page.getByText(/transcript is on its way/i)).toBeVisible({ timeout: 45_000 });
    const id = await latestDoc(admin, started, "url");
    await waitReady(admin, id);
    await expectTimestamps(admin, id, /photosynthesis/i);
  } finally {
    await admin.storage.from("documents").remove([fixturePath]);
  }
});

test("a sign-in page link fails clearly", async ({ page }) => {
  await loginAs(page, "owner");
  await openCourse(page);
  await page.getByLabel("Video link").fill("https://lorebook.joanathan.in/login");
  await page.getByRole("button", { name: "Add video" }).click();
  await expect(page.getByText(/opens a web page, not a video file/i)).toBeVisible({ timeout: 45_000 });
});

test("lecture recorder records, pauses and saves a transcribed source", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const started = new Date().toISOString();
  await loginAs(page, "owner");
  await openCourse(page);
  await page.getByRole("button", { name: "Record lecture" }).click();
  await page.getByRole("button", { name: "Start recording" }).click();
  await page.waitForTimeout(6_000);
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("button", { name: "Resume" }).click();
  await page.waitForTimeout(12_000);
  await page.getByRole("button", { name: "Stop and save" }).click();
  const id = await latestDoc(admin, started, "recording");
  await waitReady(admin, id);
  const { data } = await admin.from("document_chunks").select("timestamp_ref").eq("document_id", id);
  expect(data?.length ?? 0).toBeGreaterThan(0);
});
