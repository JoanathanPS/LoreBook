/**
 * Ingest load test: upload N documents through the real queue and wait until
 * every one is ready or failed.
 *
 *   npx tsx scripts/load-test-ingest.ts --user <uuid> --course <uuid> [options]
 *   npm run load-test:ingest -- --user <uuid> --course <uuid> -n 200
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from the
 * environment, or from .env.local in the current directory). The user and
 * course must already exist and the user must own the course.
 *
 * Options
 *   -n, --count <N>        documents to upload (default 20)
 *   --dedupe               upload identical copies, to exercise the sha256
 *                          dedupe path (default: every document is unique)
 *   --concurrency <N>      parallel uploads (default 6)
 *   --base-url <url>       app URL; with CRON_SECRET set, the script pings
 *                          /api/ingest/tick to start the worker (otherwise
 *                          processing waits for your cron / pg_cron ping)
 *   --timeout-min <N>      give up after N minutes (default 30)
 *   --cleanup              delete the uploaded documents and files afterwards
 *
 * Mixes three formats: generated PDFs, Markdown notes and plain-text notes.
 * Exits 1 if any document errors or the run times out.
 */
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { makePdf } from "./lib/make-pdf";

// ------------------------------------------------------------------ config

function loadEnvLocal() {
  if (!existsSync(".env.local")) return;
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

interface Options {
  userId: string;
  courseId: string;
  count: number;
  dedupe: boolean;
  concurrency: number;
  baseUrl: string | null;
  timeoutMs: number;
  cleanup: boolean;
}

function usage(msg?: string): never {
  if (msg) console.error(`error: ${msg}\n`);
  console.error(
    "usage: npx tsx scripts/load-test-ingest.ts --user <uuid> --course <uuid> " +
      "[-n 20] [--dedupe] [--concurrency 6] [--base-url https://app] [--timeout-min 30] [--cleanup]",
  );
  process.exit(2);
}

function parseArgs(argv: string[]): Options {
  const opts: Partial<Options> = {
    userId: process.env.LOAD_TEST_USER_ID,
    courseId: process.env.LOAD_TEST_COURSE_ID,
    count: 20,
    dedupe: false,
    concurrency: 6,
    baseUrl: process.env.LOAD_TEST_BASE_URL ?? null,
    timeoutMs: 30 * 60_000,
    cleanup: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i] ?? usage(`${a} needs a value`);
    if (a === "--user") opts.userId = next();
    else if (a === "--course") opts.courseId = next();
    else if (a === "-n" || a === "--count") opts.count = Number(next());
    else if (a === "--dedupe") opts.dedupe = true;
    else if (a === "--concurrency") opts.concurrency = Number(next());
    else if (a === "--base-url") opts.baseUrl = next().replace(/\/$/, "");
    else if (a === "--timeout-min") opts.timeoutMs = Number(next()) * 60_000;
    else if (a === "--cleanup") opts.cleanup = true;
    else if (a === "-h" || a === "--help") usage();
    else usage(`unknown option ${a}`);
  }
  if (!opts.userId) usage("--user is required");
  if (!opts.courseId) usage("--course is required");
  if (!Number.isInteger(opts.count) || opts.count! < 1) usage("--count must be a positive integer");
  if (!Number.isInteger(opts.concurrency) || opts.concurrency! < 1) usage("--concurrency must be >= 1");
  return opts as Options;
}

// --------------------------------------------------------------- documents

const TOPICS = [
  ["Thermodynamics", "The first law says energy is conserved: the change in internal energy equals heat added minus work done by the system.", "Entropy of an isolated system never decreases, which is the second law.", "A Carnot engine sets the upper bound on efficiency: 1 - Tc/Th."],
  ["Signals and systems", "A linear time-invariant system is fully described by its impulse response.", "Convolution in time is multiplication in frequency, which is why the Fourier transform is so useful.", "The Nyquist rate is twice the highest frequency present in the signal."],
  ["Data structures", "A hash table gives expected constant-time lookup when the load factor stays bounded.", "Balanced binary search trees such as red-black trees keep height logarithmic in the number of keys.", "A binary heap supports insert and extract-min in logarithmic time."],
  ["Organic chemistry", "SN2 reactions proceed with inversion of configuration in a single concerted step.", "SN1 reactions go through a carbocation intermediate and favour tertiary substrates.", "Markovnikov's rule predicts that the proton adds to the carbon with more hydrogens."],
  ["Microeconomics", "Demand curves slope downward because of income and substitution effects.", "In perfect competition firms produce where price equals marginal cost.", "Price elasticity of demand measures the percentage change in quantity for a percentage change in price."],
] as const;

type Kind = "pdf" | "md" | "txt";
const KINDS: Kind[] = ["pdf", "md", "txt"];

function documentLines(index: number, nonce: string): string[] {
  const [title, ...facts] = TOPICS[index % TOPICS.length];
  const lines = [`${title}: load test notes ${nonce}`, ""];
  for (let section = 1; section <= 4; section++) {
    lines.push(`Section ${section}`);
    for (const fact of facts) lines.push(`${fact} (ref ${nonce}-${section})`);
    lines.push("");
  }
  return lines;
}

function buildDocument(index: number, dedupe: boolean): { name: string; body: Buffer; contentType: string } {
  const kind = KINDS[index % KINDS.length];
  // With --dedupe every document of a kind is byte-identical, so the worker's
  // sha256 check should copy chunks instead of re-embedding.
  const nonce = dedupe ? "shared" : `${index}-${randomUUID().slice(0, 8)}`;
  const lines = documentLines(dedupe ? 0 : index, nonce);
  const base = `loadtest-${String(index).padStart(4, "0")}`;
  if (kind === "pdf") return { name: `${base}.pdf`, body: makePdf(lines), contentType: "application/pdf" };
  if (kind === "md") {
    const md = [`# ${lines[0]}`, ...lines.slice(1).map((l) => (l.startsWith("Section") ? `## ${l}` : l))].join("\n");
    return { name: `${base}.md`, body: Buffer.from(md), contentType: "text/markdown" };
  }
  return { name: `${base}.txt`, body: Buffer.from(lines.join("\n")), contentType: "text/plain" };
}

const TYPE_BY_KIND: Record<string, string> = { pdf: "pdf", md: "note", txt: "note" };

// ------------------------------------------------------------------ helpers

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pingTick(baseUrl: string | null) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!baseUrl || !secret) return;
  try {
    const res = await fetch(`${baseUrl}/api/ingest/tick?background=1`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.warn(`  tick ping answered ${res.status}`);
  } catch (err) {
    console.warn("  tick ping failed:", err instanceof Error ? err.message : err);
  }
}

interface Uploaded {
  id: string;
  name: string;
  storagePath: string;
  enqueuedAt: number;
}

interface DocState {
  id: string;
  status: string;
  stage: string | null;
  progress: number | null;
  error_message: string | null;
}

async function fetchStates(admin: SupabaseClient, ids: string[]): Promise<DocState[]> {
  const out: DocState[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("documents")
      .select("id, status, stage, progress, error_message")
      .in("id", ids.slice(i, i + 100));
    if (error) throw new Error(`poll failed: ${error.message}`);
    out.push(...((data ?? []) as DocState[]));
  }
  return out;
}

// --------------------------------------------------------------------- main

async function main() {
  loadEnvLocal();
  const opts = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) usage("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: course, error: courseErr } = await admin
    .from("courses")
    .select("id, user_id, name")
    .eq("id", opts.courseId)
    .single();
  if (courseErr || !course) usage(`course ${opts.courseId} not found`);
  if (course.user_id !== opts.userId) usage("the user does not own that course");

  console.log(
    `Uploading ${opts.count} documents to "${course.name}" ` +
      `(${opts.dedupe ? "identical copies" : "unique content"}, concurrency ${opts.concurrency})`,
  );

  const uploaded: Uploaded[] = [];
  const uploadFailures: { name: string; error: string }[] = [];
  const startedAt = Date.now();

  await pool(
    Array.from({ length: opts.count }, (_, i) => i),
    opts.concurrency,
    async (i) => {
      const doc = buildDocument(i, opts.dedupe);
      const id = randomUUID();
      const storagePath = `${opts.userId}/${id}/${doc.name}`;
      try {
        const { error: upErr } = await admin.storage
          .from("documents")
          .upload(storagePath, doc.body, { contentType: doc.contentType, upsert: true });
        if (upErr) throw new Error(`storage: ${upErr.message}`);

        const { error: insErr } = await admin.from("documents").insert({
          id,
          course_id: opts.courseId,
          user_id: opts.userId,
          type: TYPE_BY_KIND[doc.name.split(".").pop()!],
          title: doc.name,
          storage_path: storagePath,
          status: "uploaded",
        });
        if (insErr) throw new Error(`insert: ${insErr.message}`);

        // Same RPC the upload route uses (service role is allowed to call it).
        const { error: rpcErr } = await admin.rpc("enqueue_ingest_job", { p_document_id: id });
        if (rpcErr) throw new Error(`enqueue: ${rpcErr.message}`);

        uploaded.push({ id, name: doc.name, storagePath, enqueuedAt: Date.now() });
      } catch (err) {
        uploadFailures.push({ name: doc.name, error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  const uploadSecs = (Date.now() - startedAt) / 1000;
  console.log(
    `Queued ${uploaded.length}/${opts.count} in ${uploadSecs.toFixed(1)}s` +
      (uploadFailures.length ? `, ${uploadFailures.length} failed to upload` : ""),
  );
  if (!uploaded.length) process.exit(1);

  if (opts.baseUrl && process.env.CRON_SECRET) {
    console.log(`Pinging ${opts.baseUrl}/api/ingest/tick to start the worker`);
  } else {
    console.log("No --base-url/CRON_SECRET: waiting for the cron or pg_cron tick to pick jobs up");
  }
  await pingTick(opts.baseUrl);

  const ids = uploaded.map((u) => u.id);
  const enqueuedAt = new Map(uploaded.map((u) => [u.id, u.enqueuedAt]));
  const doneAt = new Map<string, number>();
  let last: DocState[] = [];
  let lastProgressAt = Date.now();
  let lastDone = 0;

  while (Date.now() - startedAt < opts.timeoutMs) {
    last = await fetchStates(admin, ids);
    for (const s of last) {
      if ((s.status === "ready" || s.status === "error") && !doneAt.has(s.id)) doneAt.set(s.id, Date.now());
    }
    const ready = last.filter((s) => s.status === "ready").length;
    const errored = last.filter((s) => s.status === "error").length;
    const done = ready + errored;
    const stages = last
      .filter((s) => s.status === "processing")
      .reduce<Record<string, number>>((acc, s) => ((acc[s.stage ?? "?"] = (acc[s.stage ?? "?"] ?? 0) + 1), acc), {});
    const stageText = Object.entries(stages).map(([k, v]) => `${k}:${v}`).join(" ");
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
    console.log(`  [${elapsed}s] ready ${ready}  error ${errored}  pending ${ids.length - done}  ${stageText}`);
    if (done === ids.length) break;

    if (done > lastDone) {
      lastDone = done;
      lastProgressAt = Date.now();
    } else if (Date.now() - lastProgressAt > 60_000) {
      // Nothing finished for a minute: nudge the worker in case the chain stopped.
      await pingTick(opts.baseUrl);
      lastProgressAt = Date.now();
    }
    await sleep(5_000);
  }

  const totalSecs = (Date.now() - startedAt) / 1000;
  const ready = last.filter((s) => s.status === "ready");
  const errored = last.filter((s) => s.status === "error");
  const pending = last.filter((s) => s.status !== "ready" && s.status !== "error");
  const latencies = ready
    .map((s) => ((doneAt.get(s.id) ?? Date.now()) - (enqueuedAt.get(s.id) ?? startedAt)) / 1000)
    .sort((a, b) => a - b);

  console.log("\n== Result");
  console.log(`  documents       ${ids.length}`);
  console.log(`  ready           ${ready.length}`);
  console.log(`  error           ${errored.length}`);
  console.log(`  still pending   ${pending.length}${pending.length ? " (timed out)" : ""}`);
  console.log(`  upload failures ${uploadFailures.length}`);
  console.log(`  wall time       ${totalSecs.toFixed(1)}s`);
  console.log(`  throughput      ${((ready.length / totalSecs) * 60).toFixed(1)} docs/min`);
  console.log(
    `  time to ready   p50 ${pct(latencies, 50).toFixed(0)}s  p95 ${pct(latencies, 95).toFixed(0)}s  ` +
      `max ${(latencies.at(-1) ?? 0).toFixed(0)}s (5s poll resolution)`,
  );

  if (errored.length || uploadFailures.length) {
    console.log("\n== Failures");
    const name = new Map(uploaded.map((u) => [u.id, u.name]));
    for (const f of uploadFailures) console.log(`  ${f.name}: upload: ${f.error}`);
    for (const s of errored) console.log(`  ${name.get(s.id)}: ${s.error_message ?? "unknown error"}`);
  }

  if (opts.cleanup) {
    console.log("\nCleaning up...");
    for (let i = 0; i < uploaded.length; i += 100) {
      const batch = uploaded.slice(i, i + 100);
      await admin.storage.from("documents").remove(batch.map((u) => u.storagePath));
      await admin.from("documents").delete().in("id", batch.map((u) => u.id));
    }
    console.log(`  removed ${uploaded.length} documents`);
  }

  process.exit(errored.length || pending.length || uploadFailures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
