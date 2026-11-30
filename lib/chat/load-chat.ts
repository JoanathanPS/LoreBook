import { notFound } from "next/navigation";
import type { UIMessage } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUserId } from "@/lib/supabase/session-user";
import { artifactHref } from "@/lib/study/artifact-links";
import type { MadeItem, MadeKind, PickUp } from "./made";

/** Newest messages a thread opens with; older ones stay in the database. */
const HISTORY_LIMIT = 100;

export interface ChatPageData {
  course: {
    id: string;
    name: string;
    documents: { id: string; title: string; status: string; type: string }[];
  };
  concepts: { id: string; name: string }[];
  thread: { id: string; title: string } | null;
  messages: UIMessage[];
  /** Everything made in this course, newest first. */
  made: MadeItem[];
  /** At most 3 things worth doing next, for the new-chat screen. */
  pickUp: PickUp[];
}

const KIND_NAME: Record<MadeKind, string> = {
  flashcard_deck: "flashcards",
  quiz: "quiz",
  summary: "summary",
  formula_sheet: "formula sheet",
  reel: "reel",
};

/** Strips "Flashcards: " style prefixes so chips stay short. */
function shortTitle(title: string): string {
  return title.replace(/^(flashcards|quiz|summary|formula sheet|reel)\s*:\s*/i, "");
}

/**
 * Due cards first (they decay), then a quiz scored under 80%, then anything
 * made in the last two days that hasn't been suggested yet.
 */
async function buildPickUp(supabase: SupabaseClient, made: MadeItem[]): Promise<PickUp[]> {
  const ready = made.filter((m) => m.status === "ready");
  const decks = ready.filter((m) => m.kind === "flashcard_deck");
  const quizzes = ready.filter((m) => m.kind === "quiz");
  const [dueRes, attemptsRes] = await Promise.all([
    decks.length
      ? supabase
          .from("flashcards")
          .select("deck_id")
          .in("deck_id", decks.map((d) => d.id))
          .lte("due_at", new Date().toISOString())
      : Promise.resolve({ data: [] }),
    quizzes.length
      ? supabase
          .from("quiz_attempts")
          .select("quiz_id, score, taken_at")
          .in("quiz_id", quizzes.map((q) => q.id))
          .order("taken_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  const out: PickUp[] = [];
  const used = new Set<string>();
  const add = (m: MadeItem, label: string) => {
    used.add(m.id);
    out.push({ id: m.id, kind: m.kind, label, href: artifactHref(m.kind, m.id) });
  };

  const due = new Map<string, number>();
  for (const r of (dueRes.data ?? []) as { deck_id: string }[]) due.set(r.deck_id, (due.get(r.deck_id) ?? 0) + 1);
  const topDeck = [...due.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topDeck) {
    const deck = decks.find((d) => d.id === topDeck[0])!;
    add(deck, `Review ${topDeck[1]} due ${topDeck[1] === 1 ? "card" : "cards"}: ${shortTitle(deck.title)}`);
  }

  // Latest attempt per quiz; suggest the most recent one that went badly.
  const latest = new Map<string, number>();
  for (const a of (attemptsRes.data ?? []) as { quiz_id: string; score: number }[]) {
    if (!latest.has(a.quiz_id)) latest.set(a.quiz_id, Number(a.score));
  }
  for (const q of quizzes) {
    const score = latest.get(q.id);
    if (score != null && score < 0.8) {
      add(q, `Retry quiz, you got ${Math.round(score * 100)}%: ${shortTitle(q.title)}`);
      break;
    }
  }

  const fresh = Date.now() - 48 * 3600_000;
  for (const m of ready) {
    if (out.length >= 3) break;
    if (used.has(m.id) || new Date(m.createdAt).getTime() < fresh) continue;
    add(m, `Your new ${KIND_NAME[m.kind]}: ${shortTitle(m.title)}`);
  }
  return out.slice(0, 3);
}

/** Course, concepts and (for an existing chat) the thread's history, in parallel. */
export async function loadChat(
  supabase: SupabaseClient,
  courseId: string,
  threadId: string | null,
): Promise<ChatPageData> {
  const [courseRes, conceptsRes, threadRes, messagesRes, madeRes, userId] = await Promise.all([
    supabase
      .from("courses")
      .select("id, name, documents(id, title, status, type)")
      .eq("id", courseId)
      .single(),
    supabase.from("concepts").select("id, name").eq("course_id", courseId).limit(30),
    threadId
      ? supabase.from("chat_threads").select("id, title, course_id").eq("id", threadId).maybeSingle()
      : Promise.resolve({ data: null }),
    threadId
      ? supabase
          .from("chat_messages")
          .select("id, role, content, metadata, created_at")
          .eq("thread_id", threadId)
          .order("created_at", { ascending: false })
          .limit(HISTORY_LIMIT)
      : Promise.resolve({ data: [] }),
    supabase
      .from("study_artifacts")
      .select("id, kind, title, status, created_at, user_id")
      .eq("course_id", courseId)
      .order("created_at", { ascending: false })
      .limit(60),
    requireUserId(supabase),
  ]);

  const course = courseRes.data as ChatPageData["course"] | null;
  if (!course) notFound();
  const thread = threadRes.data as { id: string; title: string; course_id: string } | null;
  if (threadId && (!thread || thread.course_id !== courseId)) notFound();

  const rows = (messagesRes.data ?? []) as {
    id: string;
    role: string;
    content: string;
    metadata: Record<string, unknown> | null;
  }[];

  const made: MadeItem[] = (
    (madeRes.data ?? []) as { id: string; kind: MadeKind; title: string; status: string; created_at: string; user_id: string }[]
  ).map((a) => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    status: a.status,
    createdAt: a.created_at,
    mine: a.user_id === userId,
  }));
  // Only a new chat shows pick-up chips, so an open thread skips the extra queries.
  const pickUp = threadId ? [] : await buildPickUp(supabase, made).catch(() => []);

  return {
    made,
    pickUp,
    course: { ...course, documents: course.documents ?? [] },
    concepts: (conceptsRes.data ?? []) as ChatPageData["concepts"],
    thread: thread ? { id: thread.id, title: thread.title } : null,
    messages: [...rows].reverse().map((m) => ({
      id: m.id,
      role: m.role as UIMessage["role"],
      parts: [{ type: "text" as const, text: m.content }],
      metadata: m.metadata ?? undefined,
    })),
  };
}
