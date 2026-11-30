import { expect, test } from "@playwright/test";

// Runs without any secrets: only public, unauthenticated pages.

test.describe("public pages", () => {
  test("landing page renders and the hero CTA points to sign-up", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBeLessThan(400);

    const main = page.locator("main");
    await expect(main.getByRole("img", { name: "LoreBook" }).first()).toBeVisible();

    // The hero CTA is an <a> styled as a button, so match on its text and href.
    const cta = main.getByText("Start your first chapter").first();
    await expect(cta).toBeVisible();
    const href = await cta.evaluate((el) => el.closest("a")?.getAttribute("href"));
    expect(href).toContain("/login?mode=signup");
  });

  test("login page renders the sign-in form", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator('input[type="email"]').first()).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^sign in$/i })).toBeVisible();
  });

  test("privacy and terms pages render and are linked from the footer", async ({ page }) => {
    await page.goto("/");
    const footer = page.locator("footer");
    await expect(footer.locator('a[href="/privacy"]')).toBeVisible();
    await expect(footer.locator('a[href="/terms"]')).toBeVisible();

    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
    await page.goto("/terms");
    await expect(page.getByRole("heading", { level: 1, name: /terms/i })).toBeVisible();
  });

  test("unknown routes show the not-found page", async ({ page }) => {
    const response = await page.goto("/this-page-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/isn.t in the book/i);
  });

  test("the try-it demo shows the line map with its exam forecast", async ({ page }) => {
    await page.goto("/try");
    await page.getByRole("button", { name: "Line map" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Line map" })).toBeVisible();
    await expect(page.getByText(/study first/i)).toBeVisible();
    await expect(page.getByText(/% likely/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mock paper" })).toBeVisible();
  });

  test("protected routes redirect to login when signed out", async ({ page }) => {
    await page.goto("/library");
    await expect(page).toHaveURL(/\/login/);
  });
});
