/**
 * One-off: sets up the signed-out "Try it" demo.
 *
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/seed-demo.ts <pdf> [firstPage-lastPage]
 *
 * 1. Creates (or reuses) the demo account demo@lorebook.joanathan.in. Its
 *    password is random, set fresh on each run and never stored.
 * 2. Creates the "Thermodynamics" course and uploads the PDF (optionally only
 *    a page range, e.g. 1-210 for Unit 1 of OpenStax University Physics Vol. 2).
 * 3. Waits for the production ingest worker to read it.
 * 4. Draws the line map, writes two sample Q&As, and records it all in
 *    demo_settings (migration 0027).
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { groq } from "@ai-sdk/groq";
import { generateText } from "ai";
import { embedQuery } from "../lib/ai/embeddings";
import { buildLineMap } from "../lib/study/line-map";

const DEMO_EMAIL = "demo@lorebook.joanathan.in";
const COURSE_NAME = "Thermodynamics";
const SAMPLE_QUESTIONS = [
  "Why does entropy increase in an irreversible process?",
  "What does the first law of thermodynamics say?",
];

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url || !anon || !service) throw new Error("Missing Supabase env vars (run with --env-file=.env.local).");

const args = process.argv.slice(2);
const reprocess = args.includes("--reprocess");
const [pdfPath, range] = args.filter((a) => !a.startsWith("--"));
const DOC_TITLE = "OpenStax University Physics Vol. 2: Thermodynamics (Ch. 1-4)";
if (!pdfPath) throw new Error("Usage: seed-demo.ts <pdf> [first-last]");

const admin = createClient(url, service, { auth: { persistSession: false } });

async function demoUser() {
  const password = randomBytes(24).toString("base64url");
  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const existing = list?.users.find((u) => u.email === DEMO_EMAIL);
  if (existing) {
    await admin.auth.admin.updateUserById(existing.id, { password });
  } else {
    const { error } = await admin.auth.admin.createUser({
      email: DEMO_EMAIL,
      password,
      email_confirm: true,
      user_metadata: { full_name: "LoreBook Demo" },
    });
    if (error) throw new Error(`Couldn't create the demo user: ${error.message}`);
  }
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email: DEMO_EMAIL, password });
  if (error || !data.user) throw new Error(`Couldn't sign in as the demo user: ${error?.message}`);
  return { client, userId: data.user.id };
}

async function pdfBytes(): Promise<{ bytes: Uint8Array; name: string }> {
  const raw = await readFile(pdfPath);
  const name = basename(pdfPath).replace(/\.pdf$/i, "");
  if (!range) return { bytes: raw, name: `${name}.pdf` };
  const [first, last] = range.split("-").map(Number);
  const src = await PDFDocument.load(raw);
  const out = await PDFDocument.create();
  const idx = Array.from({ length: last - first + 1 }, (_, i) => first - 1 + i).filter((i) => i < src.getPageCount());
  for (const p of await out.copyPages(src, idx)) out.addPage(p);
  return { bytes: await out.save(), name: `${name}-pages-${first}-${last}.pdf` };
}

async function main() {
  const { client, userId } = await demoUser();
  console.log("demo user:", userId);

  let { data: course } = await client.from("courses").select("id").eq("name", COURSE_NAME).eq("user_id", userId).maybeSingle();
  if (!course) {
    const res = await client.from("courses").insert({ name: COURSE_NAME, user_id: userId }).select("id").single();
    if (res.error) throw res.error;
    course = res.data;
  }
  const courseId = course!.id as string;
  console.log("course:", courseId);

  const { data: docs } = await client.from("documents").select("id, status").eq("course_id", courseId);
  let docId = docs?.[0]?.id as string | undefined;
  if (docId && reprocess) {
    console.log("re-reading the existing document");
    await client.from("documents").update({ title: DOC_TITLE }).eq("id", docId);
    const q = await client.rpc("enqueue_ingest_job", { p_document_id: docId });
    if (q.error) throw q.error;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  if (!docId) {
    const { bytes, name } = await pdfBytes();
    console.log(`uploading ${name} (${(bytes.length / 1e6).toFixed(1)} MB)`);
    docId = randomUUID();
    const path = `${userId}/${docId}/${name}`;
    const up = await client.storage.from("documents").upload(path, bytes, { contentType: "application/pdf" });
    if (up.error) throw up.error;
    const ins = await client.from("documents").insert({
      id: docId,
      course_id: courseId,
      user_id: userId,
      type: "pdf",
      title: DOC_TITLE,
      storage_path: path,
      status: "uploaded",
    });
    if (ins.error) throw ins.error;
    const q = await client.rpc("enqueue_ingest_job", { p_document_id: docId });
    if (q.error) throw q.error;
  }

  // The production worker (pinged every minute by pg_cron) does the reading.
  for (let i = 0; i < 120; i++) {
    const { data } = await client.from("documents").select("status, stage, progress, error_message").eq("id", docId).single();
    console.log(`  ${data?.status} ${data?.stage ?? ""} ${data?.progress ?? 0}%`);
    if (data?.status === "ready") break;
    if (data?.status === "error") throw new Error(`Ingest failed: ${data.error_message}`);
    await new Promise((r) => setTimeout(r, 15_000));
  }

  console.log("drawing the line map…");
  await buildLineMap(client, courseId, userId);

  console.log("writing sample answers…");
  const samples = [];
  for (const question of SAMPLE_QUESTIONS) {
    const embedding = await embedQuery(question);
    const { data } = await client.rpc("match_document_chunks", {
      query_embedding: embedding,
      match_course_id: courseId,
      match_count: 6,
    });
    const chunks = (data ?? []) as Array<{ content: string; page_ref: number | null; document_title: string }>;
    const { text } = await generateText({
      model: groq("openai/gpt-oss-120b"),
      maxOutputTokens: 700,
      system:
        "Answer using ONLY the excerpts. Under 150 words. Cite excerpts inline like [1] where used. Wrap math in \\( \\).",
      prompt: `${chunks.map((c, i) => `[${i + 1}] (p. ${c.page_ref ?? "?"})\n${c.content}`).join("\n\n")}\n\nQuestion: ${question}`,
    });
    samples.push({
      question,
      answer: text,
      sources: chunks.map((c, i) => ({ index: i + 1, documentTitle: c.document_title, pageRef: c.page_ref })),
    });
  }

  const { error } = await admin
    .from("demo_settings")
    .upsert({ id: true, course_id: courseId, user_id: userId, samples, updated_at: new Date().toISOString() });
  if (error) throw error;
  console.log("demo ready: /try");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
