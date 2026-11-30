/**
 * Regenerates tests/fixtures/sample.pdf (the PDF the e2e upload test uses).
 *   npx tsx scripts/make-e2e-fixture.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { SAMPLE_LINES, makePdf } from "./lib/make-pdf";

const out = resolve(process.cwd(), "tests/fixtures/sample.pdf");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, makePdf(SAMPLE_LINES));
console.log(`wrote ${out}`);
