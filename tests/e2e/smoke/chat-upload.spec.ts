import { expect, test, type Page } from "@playwright/test";
import { adminClient, loginAs, requireTestEnv, userId } from "../helpers/login";

/** Files and pasted text handed to the chat: it says what they are and asks before acting. */
requireTestEnv();

// No college named: the code shape and the file name say which one.
const LIST = `B.Tech program
${["Smoke Networks", "Smoke Compilers", "Smoke Databases", "Smoke Graphics", "Smoke Robotics", "Smoke Security", "Smoke Statistics"]
  .map((t, i) => `${i + 1} ZZA0${i + 1} ${t} 3 0 2 4`)
  .join("\n")}
Every course on this list is open to every program in the college, and each one carries four credits.`;

let courseId = "";

async function clean() {
  const admin = adminClient();
  const uid = await userId(admin, "stranger");
  await admin.from("courses").delete().eq("user_id", uid).like("name", "ZZA%");
  await admin.from("course_templates").delete().eq("created_by", uid).like("code", "ZZA%");
  return { admin, uid };
}

test.beforeEach(async () => {
  const { admin, uid } = await clean();
  const { data } = await admin.from("courses").insert({ user_id: uid, name: "ZZA99 Smoke chat" }).select("id").single();
  courseId = data!.id as string;
});
test.afterEach(async () => {
  await clean();
});

const card = (page: Page) => page.getByTestId("chat-upload");
const attach = (page: Page, name: string, text: string) =>
  page.getByTestId("chat-file").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

test("a program's course list is offered to the college, then picked from", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto(`/chat/${courseId}`);
  await attach(page, "R-2025 list.txt", LIST);

  await expect(card(page).getByText(/course list with 7 courses\. Add it to SIMATS Engineering R2025/)).toBeVisible({ timeout: 30_000 });
  await card(page).getByRole("button", { name: "Add the list" }).click();
  await expect(card(page).getByText(/7 courses are new to SIMATS Engineering/)).toBeVisible({ timeout: 30_000 });
  await card(page).getByLabel(/Smoke Compilers/).check();
  await card(page).getByLabel(/Smoke Graphics/).check();
  await card(page).getByRole("button", { name: "Add 2 courses" }).click();
  await card(page).getByRole("link", { name: "Open ZZA02 Smoke Compilers" }).click();
  await expect(page).toHaveURL(/\/course\//);
  await expect(page.getByText("Nobody has added the topics for this course yet", { exact: false })).toBeVisible({ timeout: 20_000 });
});

test("a pasted question is still a question, a pasted list is not", async ({ page }) => {
  await loginAs(page, "stranger");
  await page.goto(`/chat/${courseId}`);
  const box = page.locator("#chat-input");
  await box.fill(LIST);
  await box.press("Enter");
  await expect(card(page).getByText(/course list with 7 courses/)).toBeVisible({ timeout: 30_000 });
  await card(page).getByRole("button", { name: /^Close/ }).click();
  await expect(card(page)).toHaveCount(0);
});

test("notes for another course are offered to that course", async ({ page }) => {
  const { admin, uid } = { admin: adminClient(), uid: await userId(adminClient(), "stranger") };
  await admin.from("courses").insert({ user_id: uid, name: "ZZA55 Smoke other" });
  await loginAs(page, "stranger");
  await page.goto(`/chat/${courseId}`);
  await attach(page, "ZZA5512 lecture.txt", "Lecture one. A smoke test is a quick check that the main parts of a system work before deeper testing starts.");
  await expect(card(page).getByText(/looks like it.s for ZZA55 Smoke other/)).toBeVisible({ timeout: 30_000 });
  await expect(card(page).getByRole("button", { name: "Keep it here" })).toBeVisible();
  await card(page).getByRole("button", { name: /^Close/ }).click();
});

test("adding courses mid-chat keeps the conversation and the card", async ({ page }) => {
  test.setTimeout(100_000);
  await loginAs(page, "stranger");
  await page.goto(`/chat/${courseId}`);
  // The first message gives the chat its own address, so a data refresh remounts it.
  await page.locator("#chat-input").fill("Reply with the word ready.");
  await page.locator("#chat-input").press("Enter");
  await expect(page).toHaveURL(new RegExp(`/chat/${courseId}/`));
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible({ timeout: 40_000 });

  await attach(page, "R-2025 list.txt", LIST);
  await card(page).getByRole("button", { name: "Add the list" }).click({ timeout: 30_000 });
  await card(page).getByLabel(/Smoke Robotics/).check({ timeout: 30_000 });
  await card(page).getByRole("button", { name: "Add course" }).click();
  const link = card(page).getByRole("link", { name: "Open ZZA05 Smoke Robotics" });
  await expect(link).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2500);
  await expect(link).toBeVisible();
  await expect(page.getByText("Reply with the word ready.").first()).toBeVisible();
});
