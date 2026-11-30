import pdfParse from "pdf-parse";
import type { ExtractedSegment } from "../types";

/** Pages shorter than this are merged into the next one (title pages, figure-only pages). */
const MIN_PAGE_CHARS = 300;

interface TextItem {
  str: string;
  transform: number[];
}

/**
 * One segment per PDF page, so every chunk carries the page it came from and
 * citations can open the PDF at that page. Page numbers are the PDF's own
 * (1-based), which is what the viewer's #page=N uses.
 */
export async function extractPdf(buffer: Buffer): Promise<ExtractedSegment[]> {
  const pages: string[] = [];
  // The old pdf.js inside pdf-parse misreads Node Buffers on newer Node (a
  // small Buffer is also a view into a shared pool), so valid PDFs came back
  // as "bad XRef entry". A plain Uint8Array over its own copy reads correctly.
  const own = new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  try {
    // pdf-parse types say Buffer; any Uint8Array works at runtime.
    await pdfParse(own as unknown as Buffer, {
      // pdf-parse calls this once per page, in order.
      pagerender: async (page: { getTextContent: () => Promise<{ items: TextItem[] }> }) => {
        const content = await page.getTextContent();
        let lastY: number | null = null;
        let text = "";
        for (const item of content.items) {
          const y = item.transform[5];
          if (lastY !== null && Math.abs(y - lastY) > 2) text += "\n";
          else if (text && !text.endsWith(" ")) text += " ";
          text += item.str;
          lastY = y;
        }
        pages.push(text);
        return text;
      },
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const lower = raw.toLowerCase();
    if (
      lower.includes("bad xref entry") ||
      lower.includes("formaterror") ||
      lower.includes("invalidpdf") ||
      lower.includes("invalid pdf")
    ) {
      throw new Error(
        "This PDF appears corrupted or uses an unsupported internal structure (bad cross-reference table). Please re-save or print it as a new PDF, then upload again.",
      );
    }
    throw new Error(`Failed to extract PDF text: ${raw}`);
  }

  // Line breaks inside a paragraph become spaces; blank lines stay paragraph breaks.
  const clean = (t: string) =>
    t
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

  const segments: ExtractedSegment[] = [];
  let carryText = "";
  let carryPage = 0;
  for (let i = 0; i < pages.length; i++) {
    const text = clean(pages[i]);
    const merged = carryText ? [carryText, text].join("\n\n").trim() : text;
    const pageRef = carryText ? carryPage : i + 1;
    if (!merged) continue;
    if (merged.length < MIN_PAGE_CHARS && i < pages.length - 1) {
      carryText = merged;
      carryPage = pageRef;
      continue;
    }
    carryText = "";
    segments.push({ text: merged, pageRef });
  }
  if (carryText) segments.push({ text: carryText, pageRef: carryPage });
  return segments;
}
