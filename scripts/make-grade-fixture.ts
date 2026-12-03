/**
 * Regenerates tests/fixtures/handwritten-answer.png: a photo-like page of a
 * handwritten answer on photosynthesis (matches tests/fixtures/sample.pdf),
 * for the /grade smoke test.
 *   node node_modules/tsx/dist/cli.mjs scripts/make-grade-fixture.ts
 */
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const LINES = [
  "Q. Explain the two stages of photosynthesis. (5 marks)",
  "",
  "Photosynthesis turns light energy into chemical energy",
  "in the chloroplasts.  6CO2 + 6H2O + light -> C6H12O6 + 6O2",
  "",
  "1) Light-dependent reactions - in the thylakoid membranes.",
  "   Chlorophyll absorbs light, water is split, O2 is released",
  "   and ATP + NADPH are made.",
  "",
  "2) Calvin cycle - in the stroma. The enzyme RuBisCO fixes CO2",
  "   and ATP + NADPH from stage 1 are used to build glucose.",
  "",
  "Limiting factors: light, CO2 and temperature.",
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#d9d4c7;display:inline-block;padding:10px">
    <div id="sheet" style="display:inline-block;margin:30px;padding:40px 50px;background:#fdfcf6;transform:rotate(-0.8deg);
      background-image:repeating-linear-gradient(transparent 0 43px,#b8cbe0 43px 44px);
      font:26px/44px 'Segoe Print','Bradley Hand','Comic Sans MS',cursive;color:#1f2a6b;
      box-shadow:0 6px 18px rgba(0,0,0,.25);white-space:pre">${LINES.map((l) => l || " ").join("\n")}</div>
  </body></html>`);
  const out = resolve(process.cwd(), "tests/fixtures/handwritten-answer.png");
  await page.locator("body").screenshot({ path: out });
  await browser.close();
  console.log(`wrote ${out}`);
})();
