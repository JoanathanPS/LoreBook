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

  test("the Android app downloads from the hero and the footer", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.locator('main a[href="/download"]')).toBeVisible();
    await expect(page.locator('footer a[href="/download"]')).toBeVisible();

    const res = await request.get("/download", { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()["location"]).toMatch(/\/releases\/download\/.+\.apk$/);
  });

  test("unknown routes show the not-found page", async ({ page }) => {
    const response = await page.goto("/this-page-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/isn.t in the book/i);
  });

  test("the try-it demo shows the line map with its exam forecast", async ({ page }) => {
    await page.goto("/try");
    await page.getByRole("button", { name: "Line map and exam" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Line map" })).toBeVisible();
    await expect(page.getByText(/study first/i)).toBeVisible();
    await expect(page.getByText(/% likely/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mock paper" })).toBeVisible();
  });

  test("demo home lists every section and Back returns to it", async ({ page }) => {
    await page.goto("/try");
    await expect(page.getByRole("heading", { name: "Try these" })).toBeVisible();
    await page.getByRole("button", { name: /Look inside a study room/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Study room" })).toBeVisible();
    await expect(page).toHaveURL(/#room$/);
    await page.goBack();
    await expect(page.getByText("1 of 8 done")).toBeVisible();
  });

  test("a right quiz answer in the demo fills its station on the line map", async ({ page }) => {
    await page.goto("/try");
    await page.getByRole("button", { name: /Take a 5-question quiz/ }).click();
    for (const choice of ["+300 J", "It stays at 0 °C", "40%", "It doubles", "It stops all radiation"]) {
      await page.getByRole("button", { name: choice, exact: true }).click();
    }
    await page.getByRole("button", { name: /submit|check/i }).click();
    await expect(page.getByText(/4 \/ 5 correct/)).toBeVisible();
    await expect(page.getByText("4 stations filled on your line map.")).toBeVisible();
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByText("4 of 7 stations mastered")).toBeVisible();
  });

  test("demo flashcards can be graded to the end without saving", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (r) => r.method() !== "GET" && r.url().includes("/api/") && writes.push(r.url()));
    await page.goto("/try#practise");
    await expect(page.getByText("0 / 6 reviewed")).toBeVisible();
    for (let i = 0; i < 6; i++) {
      await page.getByRole("button", { name: /Showing question/ }).first().click();
      await page.getByRole("button", { name: /^good$/i }).first().click();
    }
    await expect(page.getByText(/That.s the deck/)).toBeVisible();
    expect(writes).toEqual([]);
  });

  test("the demo reel plays and closes", async ({ page }) => {
    await page.goto("/try#reels");
    await page.getByRole("button", { name: /Play the reel/ }).click();
    const reel = page.getByRole("dialog");
    await expect(reel.getByText("This lawn mower wastes 75% of its heat")).toBeVisible();
    await reel.getByRole("button", { name: /Back to the demo/ }).click();
    await expect(reel).toBeHidden();
  });

  test("the demo marks a handwritten answer and shows a viva report", async ({ page }) => {
    await page.goto("/try#marking");
    await page.getByRole("button", { name: "Show the marking" }).click();
    await expect(page.getByText("Why real engines can't do better", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /full-marks answer/ }).click();
    await expect(page.getByText(/no engine between two reservoirs/)).toBeVisible();
    await page.getByRole("button", { name: "Viva", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Viva report" })).toBeVisible();
    await expect(page.getByText("12 / 20 marks")).toBeVisible();
  });

  test("demo answers show the page they cite, whichever brackets the model used", async ({ page }) => {
    for (const cite of ["[1]", "【1】", "【1†L4-L9】"]) {
      await page.route("**/api/demo/chat", (route) => {
        const events = [
          { type: "start" },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: `Some heat is always rejected${cite}.` },
          { type: "text-end", id: "t" },
          {
            type: "finish",
            messageMetadata: { sources: [{ index: 1, documentTitle: "Sample book", pageRef: 9147 }], questionsLeft: 1 },
          },
        ];
        return route.fulfill({
          headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
          body: `${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")}data: [DONE]\n\n`,
        });
      });
      await page.goto("/try#ask");
      await page.reload();
      // A visitor who already used today's questions gets the sign-up wall instead of the box.
      const box = page.getByLabel("Your question");
      if (!(await box.isVisible())) test.skip(true, "no demo questions left today");
      await box.fill("Why?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByText("p. 9147")).toBeVisible();
      await page.unroute("**/api/demo/chat");
    }
  });

  test("protected routes redirect to login when signed out", async ({ page }) => {
    await page.goto("/library");
    await expect(page).toHaveURL(/\/login/);
  });
});
