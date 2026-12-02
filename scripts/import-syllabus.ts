/**
 * Imports official syllabus PDFs into course templates (migration 0033).
 *
 *   npx tsx --env-file=.env.local scripts/import-syllabus.ts \
 *     --university "Anna University" --regulation R2021 \
 *     --department "B.E. CSE" path/to/B.E.CSE.pdf [more.pdf ...] [--dry]
 *
 * Every course in the PDFs becomes a 'draft' template with origin
 * 'official'; the admin approves them at /admin/templates. A code that
 * already has a template for this university + regulation is skipped, so
 * re-running (or importing several departments that share GE/MA courses)
 * never duplicates. Layouts the rule parser can't read are skipped and
 * listed (use the model parser on them from the admin page later).
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { extractPdf } from "../lib/ingest/extractors/pdf";
import { parseCourseRules, splitCourses } from "../lib/syllabus/parse";
import { defaultPattern } from "../lib/syllabus/types";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const university = arg("university") ?? "Anna University";
  const regulation = arg("regulation") ?? "R2021";
  const department = arg("department") ?? null;
  const dry = process.argv.includes("--dry");
  const flagValues = new Set(["university", "regulation", "department"].map(arg));
  const files = process.argv.slice(2).filter((a) => a.toLowerCase().endsWith(".pdf") && !flagValues.has(a));
  if (!files.length) throw new Error("Pass at least one syllabus PDF.");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!dry && (!url || !key)) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  const db = dry ? null : createClient(url!, key!, { auth: { persistSession: false } });

  const existing = new Set<string>();
  if (db) {
    const { data, error } = await db
      .from("course_templates")
      .select("code")
      .ilike("university", university)
      .ilike("regulation", regulation)
      .neq("status", "rejected");
    if (error) throw new Error(`Reading templates failed (is migration 0033 applied?): ${error.message}`);
    for (const r of data ?? []) existing.add(String(r.code).toUpperCase());
  }

  const pattern = defaultPattern(university, regulation);
  let added = 0;
  const skipped: string[] = [];
  for (const file of files) {
    const segments = await extractPdf(readFileSync(file));
    const blocks = splitCourses(segments.map((s) => s.text).join("\n"));
    const rows = [];
    for (const block of blocks) {
      if (existing.has(block.code)) continue;
      const parsed = parseCourseRules(block);
      if (!parsed) {
        skipped.push(`${block.code} ${block.heading.slice(0, 40)}`);
        continue;
      }
      existing.add(block.code);
      rows.push({
        university,
        regulation,
        code: parsed.code,
        title: parsed.title,
        department,
        credits: parsed.credits,
        units: parsed.units,
        exam_pattern: pattern,
        textbooks: parsed.textbooks,
        status: "draft",
        origin: "official",
      });
    }
    console.log(`${file}: ${blocks.length} courses found, ${rows.length} new`);
    if (db && rows.length) {
      for (let i = 0; i < rows.length; i += 100) {
        const { error } = await db.from("course_templates").insert(rows.slice(i, i + 100));
        if (error) throw new Error(`Insert failed: ${error.message}`);
      }
    }
    added += rows.length;
  }
  console.log(`${dry ? "Would add" : "Added"} ${added} draft templates.`);
  if (skipped.length) console.log(`Skipped (layout not readable by rules): ${skipped.join(" | ")}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
