/**
 * Regenerates tests/fixtures/sample.pdf (the PDF the e2e upload test uses).
 *   npx tsx scripts/make-e2e-fixture.ts
 *
 * Built with pdf-lib: the hand-written PDF from ./lib/make-pdf is rejected by
 * the pdf.js inside pdf-parse ("bad XRef entry"), so ingestion failed on it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { SAMPLE_LINES } from "./lib/make-pdf";

(async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of SAMPLE_LINES) {
    if (line) page.drawText(line, { x: 72, y, size: 11, font });
    y -= 16;
  }
  const out = resolve(process.cwd(), "tests/fixtures/sample.pdf");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, await doc.save());
  console.log(`wrote ${out}`);
})();
