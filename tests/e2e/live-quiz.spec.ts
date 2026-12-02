import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Live quiz, end to end: a host and three guest players in separate
 * browser contexts play a full live game, then the host downloads marks.
 *
 * Needs migration 0028 applied and Anonymous sign-ins switched on in
 * Supabase. Runs when NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
 * and SUPABASE_SERVICE_ROLE_KEY are set. Spends no AI quota: the questions
 * are written here, not generated. Cleans up its host and guest users.
 */

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

test.skip(!URL || !ANON || !SERVICE, "Set the Supabase URL, anon key and service key to run the live quiz test.");
test.describe.configure({ mode: "serial" });

let admin: SupabaseClient;
const host = {
  email: `e2e-host-${randomBytes(4).toString("hex")}@lorebook.test`,
  password: randomBytes(24).toString("base64url"),
  id: "",
};
const guestIds: string[] = [];

const QUESTIONS = [
  { prompt: "2 + 2 = ?", choices: ["3", "4", "5", "22"], correct: 1, explanation: "Two and two make four.", citation: null, time_limit: 20 },
  { prompt: "Capital of France?", choices: ["Paris", "Rome", "Madrid", "Berlin"], correct: 0, explanation: "Paris.", citation: null, time_limit: 20 },
];

test.beforeAll(async () => {
  admin = createClient(URL!, SERVICE!, { auth: { persistSession: false } });
  const { data, error } = await admin.auth.admin.createUser({
    email: host.email,
    password: host.password,
    email_confirm: true,
    user_metadata: { full_name: "E2E Teacher", role: "teacher", onboarded: true },
  });
  if (error || !data.user) throw error ?? new Error("Couldn't create the host");
  host.id = data.user.id;
});

test.afterAll(async () => {
  if (host.id) {
    await admin.from("live_games").delete().eq("host_id", host.id);
    await admin.auth.admin.deleteUser(host.id);
  }
  for (const id of guestIds) await admin.auth.admin.deleteUser(id).catch(() => undefined);
});

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator("#signin-email").fill(host.email);
  await page.locator("#signin-password").fill(host.password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function joinAs(browser: Browser, pin: string, nickname: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/play?pin=${pin}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: /^join$/i }).click();
  await page.waitForURL(/\/play\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByText(/you're in/i)).toBeVisible();
  const id = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.includes("auth-token"));
    return key ? (JSON.parse(localStorage.getItem(key) ?? "{}").user?.id as string | undefined) : undefined;
  });
  if (id) guestIds.push(id);
  return page;
}

test("host runs a live game for three players and downloads marks", async ({ page, browser }) => {
  test.setTimeout(4 * 60_000);
  await signIn(page);

  // A draft game, made the way /api/live makes one but without the AI step.
  const hostClient = createClient(URL!, ANON!, { auth: { persistSession: false } });
  await hostClient.auth.signInWithPassword({ email: host.email, password: host.password });
  const { data: game, error } = await hostClient.from("live_games").insert({ host_id: host.id, title: "E2E live" }).select("id").single();
  expect(error).toBeNull();
  const { error: saveError } = await hostClient.rpc("save_live_questions", {
    p_game_id: game!.id,
    p_title: "E2E live",
    p_questions: QUESTIONS,
  });
  expect(saveError).toBeNull();

  // Edit screen: open the lobby.
  await page.goto(`/live/${game!.id}/edit`);
  await page.getByRole("button", { name: /open the lobby/i }).click();
  await page.waitForURL(/\/host$/);
  const pinText = await page.getByLabel(/^PIN /).getAttribute("aria-label");
  const pin = (pinText ?? "").replace(/\D/g, "");
  expect(pin).toHaveLength(6);

  const players = await Promise.all([
    joinAs(browser, pin, "Ada"),
    joinAs(browser, pin, "Grace"),
    joinAs(browser, pin, "Linus"),
  ]);
  await expect(page.getByRole("button", { name: /remove linus/i })).toBeVisible({ timeout: 15_000 });

  // Question 1: Ada and Grace right, Linus wrong.
  await page.getByRole("button", { name: /^start/i }).click();
  for (const [p, letter] of [[players[0], "B"], [players[1], "B"], [players[2], "A"]] as const) {
    await p.getByRole("button", { name: new RegExp(`^${letter}`) }).click();
    await expect(p.getByText(/answer in/i)).toBeVisible();
  }
  // Everyone answered: the host reveals on its own.
  await expect(page.getByRole("button", { name: /next question/i })).toBeVisible({ timeout: 15_000 });
  await expect(players[0].getByText(/^correct$/i)).toBeVisible({ timeout: 15_000 });
  await expect(players[2].getByText(/not quite/i)).toBeVisible({ timeout: 15_000 });

  // Question 2: only Ada answers (right); reveal by hand.
  await page.getByRole("button", { name: /next question/i }).click();
  await players[0].getByRole("button", { name: /^A/ }).click();
  await page.getByRole("button", { name: /reveal answer/i }).click();
  await page.getByRole("button", { name: /podium/i }).click();
  await expect(page.getByRole("heading", { name: "Podium" })).toBeVisible();
  await expect(players[0].getByText("1st")).toBeVisible({ timeout: 15_000 });

  // Marks: Ada 2/2, Grace 1/2, Linus 0/2, and a CSV with the same.
  await page.getByRole("link", { name: /download marks/i }).click();
  await page.waitForURL(/\/results$/);
  const table = page.getByRole("table");
  await expect(table.getByRole("row", { name: /Ada.*2\/2/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Grace.*1\/2/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Linus.*0\/2/ })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /download marks \(csv\)/i }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv).toContain("Name,Marks,Total,Percent,Score,Rank,Q1,Q2");
  expect(csv).toMatch(/Ada,2,2,100,\d+,1,correct,correct/);
  expect(csv).toMatch(/Linus,0,2,0,0,3,incorrect,no answer/);
});

test("class list + shuffled answers: only listed names join, scoring follows the text tapped", async ({ page, browser }) => {
  test.setTimeout(3 * 60_000);
  await signIn(page);
  const hostClient = createClient(URL!, ANON!, { auth: { persistSession: false } });
  await hostClient.auth.signInWithPassword({ email: host.email, password: host.password });
  const { data: game } = await hostClient.from("live_games").insert({ host_id: host.id, title: "E2E roster" }).select("id").single();
  await hostClient.rpc("save_live_questions", { p_game_id: game!.id, p_title: "E2E roster", p_questions: QUESTIONS.slice(0, 1) });

  // Editor: class list + shuffle, then open.
  await page.goto(`/live/${game!.id}/edit`);
  await page.getByText("My class list").click();
  await page.getByLabel(/class list \(one name per line\)/i).fill("Aarav Shah\nDiya Nair");
  await page.getByText(/shuffle answers on each phone/i).click();
  await page.getByRole("button", { name: /open the lobby/i }).click();
  await page.waitForURL(/\/host$/);
  await expect(page.getByText(/class list \(2 names\)/i)).toBeVisible();
  const pin = ((await page.getByLabel(/^PIN /).getAttribute("aria-label")) ?? "").replace(/\D/g, "");

  // A name not on the list is turned away.
  const ctx = await browser.newContext();
  const stranger = await ctx.newPage();
  await stranger.goto(`/play?pin=${pin}`);
  await stranger.getByLabel("Nickname").fill("Random Kid");
  await stranger.getByRole("button", { name: /^join$/i }).click();
  await expect(stranger.getByText(/not on the class list/i)).toBeVisible({ timeout: 15_000 });
  const strangerId = await stranger.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.includes("auth-token"));
    return key ? (JSON.parse(localStorage.getItem(key) ?? "{}").user?.id as string | undefined) : undefined;
  });
  if (strangerId) guestIds.push(strangerId);
  await ctx.close();

  const diya = await joinAs(browser, pin, "diya nair");
  await expect(diya.getByText("Diya Nair")).toBeVisible();

  // Projector hides the choices; the phone taps the text "4" wherever it landed.
  await page.getByRole("button", { name: /^start/i }).click();
  await expect(page.getByText(/answers are on your phones/i)).toBeVisible();
  await diya.getByRole("button", { name: /\b4$/ }).click();
  await expect(page.getByRole("button", { name: /next question|podium/i })).toBeVisible({ timeout: 15_000 });
  await expect(diya.getByText(/^correct$/i)).toBeVisible({ timeout: 15_000 });
});
