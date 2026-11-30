/**
 * Builds a small, valid, text-only PDF (Helvetica, US Letter) from lines of
 * text. No dependencies, so tests and scripts can make fixtures on the fly.
 * Text is ASCII; anything else is replaced with "?".
 */

const LINES_PER_PAGE = 46;

function escapePdfText(line: string): string {
  return line
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function pageStream(lines: string[]): string {
  const body = lines.map((l) => `(${escapePdfText(l)}) Tj T*`).join("\n");
  return `BT\n/F1 11 Tf\n14 TL\n72 740 Td\n${body}\nET`;
}

export function makePdf(lines: string[]): Buffer {
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(lines.length, 1); i += LINES_PER_PAGE) {
    pages.push(lines.slice(i, i + LINES_PER_PAGE));
  }

  // Object numbers: 1 catalog, 2 pages, 3 font, then (page, content) pairs.
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  pages.forEach((pageLines, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    const stream = pageStream(pageLines);
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
  });

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(out, "latin1");
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** The study text used by the e2e fixture. Questions in tests rely on it. */
export const SAMPLE_LINES = [
  "Lecture 3: Photosynthesis",
  "",
  "Photosynthesis is the process plants use to turn light energy into chemical energy.",
  "It takes place in the chloroplasts of leaf cells.",
  "The green pigment chlorophyll absorbs mostly red and blue light and reflects green light.",
  "",
  "Overall equation: 6 CO2 + 6 H2O + light -> C6H12O6 + 6 O2",
  "",
  "Stage 1, the light-dependent reactions, happens in the thylakoid membranes.",
  "Water is split, oxygen is released, and ATP and NADPH are produced.",
  "",
  "Stage 2, the Calvin cycle, happens in the stroma.",
  "The enzyme RuBisCO fixes carbon dioxide, and ATP and NADPH are used to build glucose.",
  "",
  "Limiting factors: light intensity, carbon dioxide concentration and temperature.",
  "Above about 40 degrees Celsius the enzymes start to denature and the rate falls.",
];
