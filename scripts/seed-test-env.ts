/**
 * Seeds (or resets) the LoreBook test environment on whatever Supabase
 * project .env.local points at. Idempotent: run it as often as you like.
 *
 *   unset GEMINI_API_KEY
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/seed-test-env.ts
 *
 * Accounts (all onboarded, all on @lorebook.test):
 *   owner      student with two courses, past papers, flashcards, plan, friends
 *   classmate  same college + CS3491; member of owner's Biology course; referred by owner
 *   senior     same college + CS3491; shares a past paper with the lore
 *   teacher    owns "CS3491 Class" (class mode: code, class list, classmate joined,
 *              an assignment, a mock answer + viva to re-mark); hosted a finished Live quiz
 *   stranger   other college, no shared course (access-control checks)
 *
 * Passwords are kept in .env.test.local (gitignored) and reused on later
 * runs; they are never printed. Course and game ids go there too, for the
 * Playwright specs. Uploaded PDFs go through the production ingest worker,
 * so a first run waits a few minutes; later runs reuse the read documents.
 * Everything else (cards, friends, lore, live game, plan) is wiped and
 * rewritten on every run.
 */
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { buildLineMap, loadLineMap } from "../lib/study/line-map";
import { buildExaminerProfile, loadExaminer } from "../lib/study/examiner";
import { ROLES, emailFor, listTestUsers, readEnvFile, writeEnvFile, type Role } from "./lib/test-env";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url || !anon || !service) throw new Error("Missing Supabase env vars (run with --env-file=.env.local).");

const admin = createClient(url, service, { auth: { persistSession: false } });

const COLLEGE = "Lorebook Test Institute of Technology";
const OTHER_COLLEGE = "Elsewhere Test College";
const CS3491 = { code: "CS3491", university: "Anna University", regulation: "R2021" };
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const dateIn = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

const PROFILE: Record<Role, { name: string; username: string; college: string; role: string }> = {
  owner: { name: "Test Owner", username: "lbt_owner", college: COLLEGE, role: "student" },
  classmate: { name: "Test Classmate", username: "lbt_classmate", college: COLLEGE, role: "student" },
  senior: { name: "Test Senior", username: "lbt_senior", college: COLLEGE, role: "student" },
  teacher: { name: "Test Teacher", username: "lbt_teacher", college: COLLEGE, role: "teacher" },
  stranger: { name: "Test Stranger", username: "lbt_stranger", college: OTHER_COLLEGE, role: "student" },
};

interface Account {
  role: Role;
  id: string;
  email: string;
  password: string;
  client: SupabaseClient;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function must<T = any>(res: { data: unknown; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

// ------------------------------------------------------------------ accounts

async function ensureAccounts(saved: Record<string, string>): Promise<Record<Role, Account>> {
  const existing = new Map((await listTestUsers(admin)).map((u) => [u.email!.toLowerCase(), u]));
  const out = {} as Record<Role, Account>;
  for (const role of ROLES) {
    const email = emailFor(role);
    const key = `TEST_${role.toUpperCase()}_PASSWORD`;
    const password = saved[key] || randomBytes(18).toString("base64url");
    const p = PROFILE[role];
    const user_metadata = { full_name: p.name, role: p.role, onboarded: true };
    let id = existing.get(email)?.id;
    if (id) {
      must(await admin.auth.admin.updateUserById(id, { password, user_metadata, email_confirm: true }), `update ${role}`);
    } else {
      const data = must(
        await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata }),
        `create ${role}`,
      );
      id = data.user!.id as string;
    }
    const client = createClient(url, anon, { auth: { persistSession: false } });
    must(await client.auth.signInWithPassword({ email, password }), `sign in ${role}`);
    must(await client.rpc("ensure_profile"), `ensure_profile ${role}`);
    must(
      await admin
        .from("profiles")
        .update({ username: p.username, display_name: p.name, college: p.college, visibility: "public" })
        .eq("user_id", id),
      `profile ${role}`,
    );
    out[role] = { role, id: id!, email, password, client };
    console.log(`account ${role}: ready`);
  }
  return out;
}

// ------------------------------------------------------------------ wipe mutable state

async function wipe(ids: string[], courseIds: string[]) {
  const inIds = `(${ids.join(",")})`;
  await admin.from("friendships").delete().or(`requester.in.${inIds},addressee.in.${inIds}`);
  await admin.from("referrals").delete().or(`referrer.in.${inIds},referee.in.${inIds}`);
  await admin.from("live_games").delete().in("host_id", ids);
  await admin.from("live_players").delete().in("user_id", ids);
  await admin.from("lore_votes").delete().in("user_id", ids);
  await admin.from("lore_doubts").delete().in("user_id", ids);
  await admin.from("lore_doubt_replies").delete().in("user_id", ids);
  await admin.from("lore_drop_answers").delete().in("user_id", ids);
  await admin.from("concept_links").delete().in("user_id", ids);
  await admin.from("study_artifacts").delete().in("user_id", ids);
  await admin.from("mastery_scores").delete().in("user_id", ids);
  await admin.from("plan_sessions").delete().in("user_id", ids);
  await admin.from("grading_attempts").delete().in("user_id", ids);
  await admin.from("voice_sessions").delete().in("user_id", ids);
  await admin.from("viva_sessions").delete().in("user_id", ids);
  await admin.from("usage_events").delete().in("user_id", ids);
  if (courseIds.length) await admin.from("course_members").delete().in("course_id", courseIds);
}

// ------------------------------------------------------------------ courses + documents

async function cs3491Template(): Promise<string> {
  const { data } = await admin
    .from("course_templates")
    .select("id")
    .eq("code", CS3491.code)
    .eq("university", CS3491.university)
    .eq("regulation", CS3491.regulation)
    .maybeSingle();
  if (!data) throw new Error("CS3491 R2021 template missing (migration 0033 + scripts/import-syllabus.ts).");
  return data.id as string;
}

async function ensureCourse(
  acc: Account,
  name: string,
  fields: { template_id?: string | null; exam_date?: string | null },
): Promise<string> {
  const { data: found } = await admin.from("courses").select("id").eq("user_id", acc.id).eq("name", name).maybeSingle();
  const row = { college: PROFILE[acc.role].college, ...fields };
  if (found) {
    must(await admin.from("courses").update(row).eq("id", found.id), `update course ${name}`);
    return found.id as string;
  }
  const ins = must(
    await acc.client.from("courses").insert({ name, user_id: acc.id, ...row }).select("id").single(),
    `create course ${name}`,
  );
  return (ins as { id: string }).id;
}

async function textPdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([595, 842]);
  let y = 790;
  for (const raw of lines) {
    if (y < 60) {
      page = doc.addPage([595, 842]);
      y = 790;
    }
    const isHead = raw.startsWith("#");
    const line = raw.replace(/^#\s*/, "");
    if (line) page.drawText(line, { x: 50, y, size: isHead ? 12 : 10.5, font: isHead ? bold : font, maxWidth: 495 });
    y -= isHead ? 20 : 16;
  }
  return doc.save();
}

function pastPaperLines(session: string, partA: string[], partB: string[]): string[] {
  return [
    "# Reg. No.: ____________",
    "# B.E./B.Tech. DEGREE EXAMINATIONS, " + session,
    "# Fourth Semester",
    "# Computer Science and Engineering",
    "# CS3491 - ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING",
    "# (Regulations 2021)",
    "Time: Three hours                                  Maximum: 100 marks",
    "Answer ALL questions.",
    "",
    "# PART A - (10 x 2 = 20 marks)",
    ...partA.map((q, i) => `${i + 1}. ${q}`),
    "",
    "# PART B - (5 x 13 = 65 marks)",
    ...partB.map((q, i) => `${11 + i}. ${q} (13)`),
    "",
    "# PART C - (1 x 15 = 15 marks)",
    "16. Design a decision tree for a loan approval problem using information gain. Show every split. (15)",
  ];
}

const PAPER_2023 = pastPaperLines(
  "NOVEMBER/DECEMBER 2023",
  [
    "Define artificial intelligence. List two applications.",
    "What is a rational agent?",
    "Differentiate informed and uninformed search.",
    "State the admissibility condition of a heuristic.",
    "What is Bayes' theorem?",
    "Define a Bayesian network.",
    "What is overfitting in machine learning?",
    "Differentiate supervised and unsupervised learning.",
    "What is a perceptron?",
    "Define the bias-variance trade-off.",
  ],
  [
    "(a) Explain the A* search algorithm with an example. Prove that A* is optimal when the heuristic is admissible.",
    "(a) Explain constraint satisfaction problems with the map colouring example and backtracking search.",
    "(a) Explain inference in Bayesian networks with an example of exact inference by enumeration.",
    "(a) Explain linear regression and the gradient descent method used to fit it.",
    "(a) Explain the backpropagation algorithm for training a multilayer perceptron.",
  ],
);

const PAPER_2024 = pastPaperLines(
  "APRIL/MAY 2024",
  [
    "What is the Turing test?",
    "List the properties of a task environment.",
    "What is a heuristic function?",
    "Define alpha-beta pruning.",
    "What is conditional probability?",
    "What is naive Bayes classification?",
    "Define a support vector.",
    "What is k-means clustering?",
    "What is an activation function?",
    "What is ensemble learning?",
  ],
  [
    "(a) Explain the A* search algorithm and compare it with greedy best-first search.",
    "(a) Explain the minimax algorithm with alpha-beta pruning using a game tree.",
    "(a) Explain naive Bayes classification with a worked example.",
    "(a) Explain support vector machines with the kernel trick.",
    "(a) Explain bagging, boosting and random forests.",
  ],
);

const PAPER_2022 = pastPaperLines(
  "NOVEMBER/DECEMBER 2022",
  [
    "What is an intelligent agent?",
    "Define the state space of a problem.",
    "What is hill climbing?",
    "What is a constraint satisfaction problem?",
    "Define joint probability distribution.",
    "What is Hidden Markov Model?",
    "What is logistic regression?",
    "Define precision and recall.",
    "What is dropout in neural networks?",
    "What is the vanishing gradient problem?",
  ],
  [
    "(a) Explain breadth-first and depth-first search with their complexity.",
    "(a) Explain local search algorithms: hill climbing and simulated annealing.",
    "(a) Explain Bayesian networks and how they represent conditional independence.",
    "(a) Explain decision tree learning with the ID3 algorithm.",
    "(a) Explain the architecture of a multilayer feed-forward network and backpropagation.",
  ],
);

async function ensureDocument(
  acc: Account,
  courseId: string,
  title: string,
  filename: string,
  bytes: Uint8Array,
  isExamPaper: boolean,
): Promise<string> {
  const { data: found } = await admin
    .from("documents")
    .select("id, status")
    .eq("course_id", courseId)
    .eq("title", title)
    .maybeSingle();
  if (found && found.status !== "error") return found.id as string;
  if (found) await admin.from("documents").delete().eq("id", found.id);

  const id = randomUUID();
  const path = `${acc.id}/${id}/${filename}`;
  must(await acc.client.storage.from("documents").upload(path, bytes, { contentType: "application/pdf" }), `upload ${title}`);
  must(
    await acc.client.from("documents").insert({
      id,
      course_id: courseId,
      user_id: acc.id,
      type: "pdf",
      title,
      storage_path: path,
      status: "uploaded",
      is_exam_paper: isExamPaper,
    }),
    `insert ${title}`,
  );
  must(await acc.client.rpc("enqueue_ingest_job", { p_document_id: id }), `enqueue ${title}`);
  console.log(`uploaded ${title}`);
  return id;
}

/** The production worker (pg_cron, every minute) reads the files. */
async function waitReady(ids: string[]) {
  for (let i = 0; i < 80; i++) {
    const { data } = await admin.from("documents").select("id, title, status, error_message").in("id", ids);
    const rows = data ?? [];
    const failed = rows.find((r) => r.status === "error");
    if (failed) throw new Error(`Ingest failed for ${failed.title}: ${failed.error_message}`);
    const pending = rows.filter((r) => r.status !== "ready");
    if (!pending.length) return;
    if (i % 4 === 0) console.log(`  waiting for ingest: ${pending.map((r) => r.title).join(", ")}`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  throw new Error("Ingest took over 20 minutes.");
}

// ------------------------------------------------------------------ study data

/** Line map + backdated mastery and flashcards, so decay-map stations fade. */
async function seedMemory(acc: Account, courseId: string, label: string) {
  let stations = await loadLineMap(acc.client, courseId, acc.id);
  if (!stations.length) {
    console.log(`drawing line map for ${label}`);
    await buildLineMap(acc.client, courseId, acc.id);
    stations = await loadLineMap(acc.client, courseId, acc.id);
  }
  if (!stations.length) throw new Error(`No line map for ${label}`);

  // Checked 3..20 days ago with middling mastery: older ones fade further.
  const span = Math.max(1, stations.length - 1);
  const mastery = stations.map((s, i) => ({
    user_id: acc.id,
    concept_id: s.id,
    score: Number((0.85 - (0.35 * i) / span).toFixed(2)),
    updated_at: daysAgo(Math.round(3 + (17 * i) / span)),
  }));
  must(await admin.from("mastery_scores").upsert(mastery, { onConflict: "user_id,concept_id" }), "mastery");

  const deck = must(
    await admin
      .from("study_artifacts")
      .insert({ course_id: courseId, user_id: acc.id, kind: "flashcard_deck", title: `${label}: revision cards`, status: "ready", content: {} })
      .select("id")
      .single(),
    "deck",
  ) as { id: string };
  const cards = stations.flatMap((s, i) => {
    const due = Math.round(3 + (17 * i) / span);
    return [0, 1].map((k) => ({
      deck_id: deck.id,
      user_id: acc.id,
      front: k ? `What is the key idea of ${s.name}?` : `Name one exam question on ${s.name}.`,
      back: s.description || s.name,
      topic: s.name,
      ease: 2.3,
      interval_days: 4,
      repetitions: 2,
      due_at: daysAgo(due + k),
    }));
  });
  must(await admin.from("flashcards").insert(cards), "flashcards");
  must(await admin.from("study_artifacts").update({ content: { cardCount: cards.length } }).eq("id", deck.id), "deck count");
  must(
    await admin.from("concept_links").insert(stations.map((s) => ({ concept_id: s.id, artifact_id: deck.id, user_id: acc.id }))),
    "concept links",
  );
  return stations;
}

// ------------------------------------------------------------------ teacher view

/**
 * The teacher's class: CS3491 Class with a join code, a class list, the
 * classmate as a member (owner and stranger are not), one assignment, and a
 * mock-paper answer + viva by the classmate for the teacher to re-mark.
 */
async function seedClass(acc: Record<Role, Account>, courseId: string): Promise<string> {
  const { data: existing } = await admin.from("classes").select("join_code").eq("course_id", courseId).maybeSingle();
  let code = (existing?.join_code as string | undefined) ?? "";
  if (!code) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    code = Array.from(randomBytes(6), (b) => alphabet[b % alphabet.length]).join("");
    must(await admin.from("classes").insert({ course_id: courseId, teacher_id: acc.teacher.id, join_code: code }), "class");
  }
  must(await admin.from("classes").update({ roster_required: false }).eq("course_id", courseId), "class settings");
  must(await admin.from("class_assignments").delete().eq("course_id", courseId), "clear assignments");
  must(await admin.from("class_roster").delete().eq("course_id", courseId), "clear roster");
  must(
    await admin.from("class_roster").insert([
      { course_id: courseId, name: "Test Classmate", roll_no: "21CS001", user_id: acc.classmate.id },
      { course_id: courseId, name: "Test Owner", roll_no: "21CS002" },
    ]),
    "roster",
  );
  must(await admin.from("course_members").insert({ course_id: courseId, user_id: acc.classmate.id, created_at: daysAgo(4) }), "class member");
  must(
    await admin.from("class_assignments").insert({
      course_id: courseId,
      teacher_id: acc.teacher.id,
      kind: "flashcards",
      title: "Review 10 flashcards",
      min_cards: 10,
      due_at: new Date(Date.now() + 3 * DAY).toISOString(),
      created_at: daysAgo(2),
    }),
    "assignment",
  );
  must(
    await admin.from("grading_attempts").insert({
      user_id: acc.classmate.id,
      course_id: courseId,
      source: "mock",
      question: "Explain A* search with an example. (5 marks)",
      answer_transcript: "A* picks the node with the lowest f(n) = g(n) + h(n). With an admissible heuristic it finds the shortest path.",
      awarded_marks: 3,
      max_marks: 5,
      summary: "Correct formula and optimality; no worked example.",
      created_at: daysAgo(2),
    }),
    "graded answer",
  );
  const viva = must(
    await admin
      .from("viva_sessions")
      .insert({
        user_id: acc.classmate.id,
        course_id: courseId,
        style: "friendly",
        minutes: 5,
        status: "done",
        score: 5,
        max_score: 10,
        created_at: daysAgo(1),
        ended_at: daysAgo(1),
      })
      .select("id")
      .single(),
    "viva",
  ) as { id: string };
  must(
    await admin.from("viva_turns").insert([
      { viva_id: viva.id, seq: 0, plan_id: "q1", question: "What makes a heuristic admissible?", answer: "It never overestimates the cost to the goal.", score: 4, max_score: 5 },
      { viva_id: viva.id, seq: 1, plan_id: "q2", question: "Why is alpha-beta pruning faster than minimax?", answer: "It skips branches.", score: 1, max_score: 5 },
    ]),
    "viva turns",
  );
  return code;
}

// ------------------------------------------------------------------ main

async function main() {
  const saved = readEnvFile();
  const acc = await ensureAccounts(saved);
  const ids = ROLES.map((r) => acc[r].id);
  const templateId = await cs3491Template();

  const ownerAI = await ensureCourse(acc.owner, "CS3491 AI & ML", { template_id: templateId, exam_date: dateIn(21) });
  const ownerBio = await ensureCourse(acc.owner, "Biology (PDF)", { template_id: null, exam_date: dateIn(35) });
  const classmateAI = await ensureCourse(acc.classmate, "CS3491 AI & ML", { template_id: templateId, exam_date: dateIn(21) });
  const seniorAI = await ensureCourse(acc.senior, "CS3491 (last year)", { template_id: templateId, exam_date: null });
  const teacherClass = await ensureCourse(acc.teacher, "CS3491 Class", { template_id: templateId, exam_date: dateIn(28) });
  const courseIds = [ownerAI, ownerBio, classmateAI, seniorAI, teacherClass];

  await wipe(ids, courseIds);

  // Documents (reused when already read).
  const sample = await readFile(resolve(process.cwd(), "tests/fixtures/sample.pdf"));
  const docIds = [
    await ensureDocument(acc.owner, ownerBio, "Lecture 3: Photosynthesis", "photosynthesis.pdf", sample, false),
    await ensureDocument(acc.owner, ownerAI, "CS3491 Nov-Dec 2023 question paper", "CS3491-ND2023-question-paper.pdf", await textPdf(PAPER_2023), true),
    await ensureDocument(acc.owner, ownerAI, "CS3491 Apr-May 2024 question paper", "CS3491-AM2024-question-paper.pdf", await textPdf(PAPER_2024), true),
  ];
  const seniorPaper = await ensureDocument(
    acc.senior,
    seniorAI,
    "CS3491 Nov-Dec 2022 question paper",
    "CS3491-ND2022-question-paper.pdf",
    await textPdf(PAPER_2022),
    true,
  );
  await waitReady([...docIds, seniorPaper]);
  console.log("documents ready");

  // Line maps, decay, examiner.
  const aiStations = await seedMemory(acc.owner, ownerAI, "CS3491");
  await seedMemory(acc.owner, ownerBio, "Biology");
  const examiner = await loadExaminer(acc.owner.client, ownerAI);
  if (!examiner.profile || examiner.stale) {
    console.log("building examiner profile");
    await buildExaminerProfile(acc.owner.client, ownerAI, acc.owner.id, aiStations);
  }

  // Hour plan: exam dates are set on the courses; hours + a few logged sessions.
  must(
    await admin.from("study_availability").upsert({
      user_id: acc.owner.id,
      weekday_minutes: 120,
      weekend_minutes: 240,
      session_minutes: 45,
      break_minutes: 10,
      time_zone: "Asia/Kolkata",
      updated_at: new Date().toISOString(),
    }),
    "availability",
  );
  must(
    await admin.from("plan_sessions").insert(
      aiStations.slice(0, 3).map((s, i) => ({
        user_id: acc.owner.id,
        course_id: ownerAI,
        concept_id: s.id,
        label: s.name,
        day: daysAgo(i + 1).slice(0, 10),
        minutes: 45,
        outcome: (["good", "ok", "hard"] as const)[i],
      })),
    ),
    "plan sessions",
  );

  // Social: friends, a pending request, a referral, streak/xp for leaderboards.
  must(
    await admin.from("friendships").insert([
      { requester: acc.owner.id, addressee: acc.classmate.id, status: "accepted", responded_at: daysAgo(5) },
      { requester: acc.senior.id, addressee: acc.owner.id, status: "accepted", responded_at: daysAgo(9) },
      { requester: acc.stranger.id, addressee: acc.owner.id, status: "pending" },
    ]),
    "friendships",
  );
  must(
    await admin.from("referrals").insert({ referrer: acc.owner.id, referee: acc.classmate.id, created_at: daysAgo(6), rewarded_at: daysAgo(6) }),
    "referral",
  );
  must(await admin.from("profiles").update({ quota_bonus_until: new Date(Date.now() + 7 * DAY).toISOString() }).eq("user_id", acc.owner.id), "bonus");
  const streak: Record<Role, [number, number, number]> = {
    owner: [5, 9, 900],
    classmate: [12, 12, 1400],
    senior: [0, 30, 2600],
    teacher: [1, 3, 150],
    stranger: [2, 4, 300],
  };
  must(
    await admin.from("streaks").upsert(
      ROLES.map((r) => ({
        user_id: acc[r].id,
        current_streak: streak[r][0],
        longest_streak: streak[r][1],
        xp: streak[r][2],
        last_active_at: streak[r][0] ? istDay() : daysAgo(10).slice(0, 10),
      })),
    ),
    "streaks",
  );

  // Shared course: classmate joins owner's Biology course (rooms, voice).
  must(await admin.from("course_members").insert({ course_id: ownerBio, user_id: acc.classmate.id }), "member");

  // The Lore (CS3491 at COLLEGE).
  const collegeKey = COLLEGE.toLowerCase();
  must(
    await admin.from("lore_shares").upsert(
      {
        user_id: acc.senior.id,
        code: CS3491.code,
        college_key: collegeKey,
        document_id: seniorPaper,
        kind: "past_paper",
        title: "CS3491 Nov-Dec 2022 question paper",
      },
      { onConflict: "document_id,college_key" },
    ),
    "share",
  );
  const { data: share } = await admin.from("lore_shares").select("id").eq("document_id", seniorPaper).eq("college_key", collegeKey).single();
  must(await admin.from("lore_votes").insert({ share_id: share!.id, user_id: acc.owner.id }), "upvote");

  const verified = must(
    await admin
      .from("lore_doubts")
      .insert({
        user_id: acc.owner.id,
        code: CS3491.code,
        college_key: collegeKey,
        question: "Why is A* optimal only when the heuristic is admissible?",
        ai_answer:
          "If the heuristic never overestimates, A* never expands a goal through a costlier path before the cheapest one, so the first goal it pops is optimal.",
        status: "verified",
        created_at: daysAgo(2),
      })
      .select("id")
      .single(),
    "doubt",
  ) as { id: string };
  must(await admin.from("lore_doubt_replies").insert({ doubt_id: verified.id, user_id: acc.senior.id, kind: "verify", body: null }), "verify");
  const open = must(
    await admin
      .from("lore_doubts")
      .insert({
        user_id: acc.senior.id,
        code: CS3491.code,
        college_key: collegeKey,
        question: "What is the difference between bagging and boosting?",
        ai_answer:
          "Bagging trains models in parallel on bootstrap samples and averages them; boosting trains them one after another, each focusing on the previous one's mistakes.",
        status: "open",
      })
      .select("id")
      .single(),
    "open doubt",
  ) as { id: string };

  // Lore drops for the last 3 days (kept if the app already wrote them) and owner's answers: a 3-day drop streak.
  for (let i = 1; i <= 3; i++) {
    await admin.from("lore_drops").upsert(
      {
        code: CS3491.code,
        day: istDay(new Date(Date.now() - i * DAY)),
        topic: "Search strategies",
        question: "Which search is complete and optimal with an admissible heuristic?",
        options: ["Greedy best-first", "A*", "Depth-first", "Hill climbing"],
        answer_index: 1,
        explanation: "A* with an admissible heuristic is complete and optimal.",
      },
      { onConflict: "code,day", ignoreDuplicates: true },
    );
  }
  const { data: drops } = await admin
    .from("lore_drops")
    .select("id, day, answer_index")
    .eq("code", CS3491.code)
    .in("day", [1, 2, 3].map((i) => istDay(new Date(Date.now() - i * DAY))));
  must(
    await admin.from("lore_drop_answers").insert(
      (drops ?? []).map((d) => ({ drop_id: d.id, user_id: acc.owner.id, day: d.day, choice: d.answer_index, correct: true })),
    ),
    "drop answers",
  );

  // Finished Live quiz hosted by the teacher.
  const game = must(
    await admin
      .from("live_games")
      .insert({
        host_id: acc.teacher.id,
        course_id: teacherClass,
        title: "CS3491 Unit 1 warm-up",
        mode: "live",
        status: "finished",
        pin: String(100000 + Math.floor(Math.random() * 900000)),
        current_index: 2,
        join_policy: "accounts",
        created_at: daysAgo(1),
        started_at: daysAgo(1),
        finished_at: daysAgo(1),
      })
      .select("id")
      .single(),
    "live game",
  ) as { id: string };
  const questions = [
    { prompt: "Which search uses f(n) = g(n) + h(n)?", choices: ["BFS", "A*", "DFS", "Uniform cost"], correct: 1 },
    { prompt: "A heuristic that never overestimates is…", choices: ["Admissible", "Consistent", "Greedy", "Optimal"], correct: 0 },
    { prompt: "Alpha-beta pruning is used in…", choices: ["Clustering", "Regression", "Game trees", "CSPs"], correct: 2 },
  ];
  must(
    await admin.from("live_questions").insert(
      questions.map((q, idx) => ({ game_id: game.id, idx, ...q, explanation: `Answer: ${q.choices[q.correct]}.`, time_limit: 20 })),
    ),
    "live questions",
  );
  const playersSpec: Array<[Role, string, boolean[]]> = [
    ["classmate", "Classmate", [true, true, true]],
    ["owner", "Owner", [true, true, false]],
    ["senior", "Senior", [true, false, true]],
    ["stranger", "Stranger", [false, false, true]],
  ];
  for (const [role, nickname, rights] of playersSpec) {
    const points = rights.map((ok, i) => (ok ? 900 - i * 50 - nickname.length * 10 : 0));
    const player = must(
      await admin
        .from("live_players")
        .insert({
          game_id: game.id,
          user_id: acc[role].id,
          nickname,
          score: points.reduce((a, b) => a + b, 0),
          correct_count: rights.filter(Boolean).length,
          answered_count: 3,
          joined_at: daysAgo(1),
          finished_at: daysAgo(1),
        })
        .select("id")
        .single(),
      "live player",
    ) as { id: string };
    must(
      await admin.from("live_answers").insert(
        rights.map((ok, idx) => ({
          game_id: game.id,
          player_id: player.id,
          idx,
          choice: ok ? questions[idx].correct : (questions[idx].correct + 1) % 4,
          correct: ok,
          elapsed_ms: 3000 + idx * 1000,
          points: points[idx],
        })),
      ),
      "live answers",
    );
  }

  const classCode = await seedClass(acc, teacherClass);

  writeEnvFile({
    ...Object.fromEntries(ROLES.flatMap((r) => [[`TEST_${r.toUpperCase()}_EMAIL`, acc[r].email], [`TEST_${r.toUpperCase()}_PASSWORD`, acc[r].password]])),
    TEST_COURSE_SYLLABUS_ID: ownerAI,
    TEST_COURSE_PDF_ID: ownerBio,
    TEST_COURSE_CLASSMATE_ID: classmateAI,
    TEST_LIVE_GAME_ID: game.id,
    TEST_OPEN_DOUBT_ID: open.id,
    TEST_SENIOR_SHARE_ID: share!.id as string,
    TEST_CLASS_COURSE_ID: teacherClass,
    TEST_CLASS_CODE: classCode,
  });
  console.log("test env seeded; credentials + ids in .env.test.local");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
