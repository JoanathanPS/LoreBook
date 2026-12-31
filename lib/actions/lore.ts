"use server";

import { revalidatePath } from "next/cache";
import { groq } from "@ai-sdk/groq";
import { generateText } from "ai";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { embedQuery } from "@/lib/ai/embeddings";
import { withRetry } from "@/lib/ai/retry";
import { canonicalCollege } from "@/lib/colleges";
import { enforceQuota } from "@/lib/quota";
import { enqueueDocument } from "@/lib/ingest/enqueue";
import { getTemplate, syllabusOutline } from "@/lib/syllabus/templates";
import { GENERAL_KNOWLEDGE_LABEL } from "@/lib/chat/general";
import { findGroup, loadLoreContext } from "@/lib/lore/groups";
import { istDay } from "@/lib/lore/data";

type Result<T = object> = ({ error: string } & Partial<T>) | ({ error?: undefined } & T);

async function session() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Sets the college on the student's profile (the second half of their lore group). */
export async function setLoreCollege(raw: string): Promise<Result> {
  const { supabase, user } = await session();
  if (!user) return { error: "Sign in again." };
  const college = canonicalCollege(raw).slice(0, 80);
  if (college.length < 2) return { error: "Type your college name." };
  await supabase.rpc("ensure_profile");
  const { error } = await supabase.from("profiles").update({ college }).eq("user_id", user.id);
  if (error) return { error: "Couldn't save your college." };
  revalidatePath("/lore");
  return {};
}

// ------------------------------------------------------------------ shares

/** Shares (or unshares) one of your own sources with your lore group. */
export async function setDocumentShared(documentId: string, on: boolean): Promise<Result> {
  const { supabase, user } = await session();
  if (!user) return { error: "Sign in again." };
  const { data: doc } = await supabase
    .from("documents")
    .select("id, title, user_id, course_id, is_exam_paper, courses(template_id)")
    .eq("id", documentId)
    .eq("user_id", user.id)
    .maybeSingle<{ id: string; title: string; user_id: string; course_id: string; is_exam_paper: boolean; courses: { template_id: string | null } | null }>();
  if (!doc) return { error: "Only the person who added a source can share it." };

  const ctx = await loadLoreContext(supabase, user.id);
  const group = ctx.groups.find((g) => g.courseIds.includes(doc.course_id));
  if (!group) return { error: "Link this course to its syllabus and set your college first." };

  const admin = createAdminClient();
  if (on) {
    const { error } = await admin.from("lore_shares").upsert(
      {
        user_id: user.id,
        code: group.code,
        college_key: group.collegeKey,
        document_id: doc.id,
        kind: doc.is_exam_paper ? "past_paper" : "notes",
        title: doc.title,
      },
      { onConflict: "document_id,college_key", ignoreDuplicates: true },
    );
    if (error) return { error: error.message };
  } else {
    await admin.from("lore_shares").delete().eq("document_id", doc.id).eq("user_id", user.id);
  }
  revalidatePath(`/course/${doc.course_id}`);
  revalidatePath("/lore");
  return {};
}

async function shareInMyGroups(shareId: string) {
  const { supabase, user } = await session();
  if (!user) return null;
  const admin = createAdminClient();
  const { data: share } = await admin
    .from("lore_shares")
    .select("id, user_id, code, college_key, document_id, kind, title")
    .eq("id", shareId)
    .maybeSingle();
  if (!share) return null;
  const ctx = await loadLoreContext(supabase, user.id);
  const group = findGroup(ctx, share.code as string);
  if (!group || group.collegeKey !== share.college_key) return null;
  return { supabase, user, admin, share, group };
}

export async function toggleShareVote(shareId: string): Promise<Result<{ voted: boolean }>> {
  const s = await shareInMyGroups(shareId);
  if (!s) return { error: "Not in your lore." };
  const { data: existing } = await s.admin
    .from("lore_votes")
    .select("share_id")
    .eq("share_id", shareId)
    .eq("user_id", s.user.id)
    .maybeSingle();
  if (existing) await s.admin.from("lore_votes").delete().eq("share_id", shareId).eq("user_id", s.user.id);
  else await s.admin.from("lore_votes").insert({ share_id: shareId, user_id: s.user.id });
  revalidatePath("/lore");
  return { voted: !existing };
}

/**
 * Copies a shared source into one of your own courses on that code. The
 * file is copied into your storage folder and goes through normal ingest,
 * so it becomes your source with your page citations.
 */
export async function addShareToMyCourse(shareId: string): Promise<Result<{ courseId: string }>> {
  const s = await shareInMyGroups(shareId);
  if (!s) return { error: "Not in your lore." };
  const courseId = s.group.courseIds[0];
  if (s.share.user_id === s.user.id) return { error: "That's already yours." };

  const limited = await enforceQuota(s.supabase, "upload");
  if (limited) return { error: "You've reached today's upload limit." };

  const { data: source } = await s.admin
    .from("documents")
    .select("type, title, storage_path")
    .eq("id", s.share.document_id)
    .maybeSingle<{ type: string; title: string; storage_path: string | null }>();
  if (!source?.storage_path) return { error: "That source is no longer available." };

  const { data: blob, error: dlError } = await s.admin.storage.from("documents").download(source.storage_path);
  if (dlError || !blob) return { error: "Couldn't copy that file." };
  const documentId = crypto.randomUUID();
  const filename = source.storage_path.split("/").pop() ?? source.title;
  const storagePath = `${s.user.id}/${documentId}/${filename}`;
  const { error: upError } = await s.admin.storage
    .from("documents")
    .upload(storagePath, blob, { contentType: blob.type || undefined });
  if (upError) return { error: "Couldn't copy that file." };

  // Insert as the student, so RLS checks course membership and folder.
  const { error: insertError } = await s.supabase.from("documents").insert({
    id: documentId,
    course_id: courseId,
    user_id: s.user.id,
    type: source.type,
    title: source.title,
    storage_path: storagePath,
    status: "uploaded",
    is_exam_paper: s.share.kind === "past_paper",
  });
  if (insertError) {
    await s.admin.storage.from("documents").remove([storagePath]);
    return { error: "Couldn't add it to your course." };
  }
  await enqueueDocument(s.supabase, documentId);
  revalidatePath(`/course/${courseId}`);
  return { courseId };
}

// ------------------------------------------------------------------ doubts

/** Posts a doubt to the group and answers it straight away (cited from the asker's notes where possible). */
export async function postDoubt(code: string, rawQuestion: string): Promise<Result> {
  const { supabase, user } = await session();
  if (!user) return { error: "Sign in again." };
  const question = rawQuestion.trim().replace(/\s+/g, " ").slice(0, 1000);
  if (question.length < 5) return { error: "Write the doubt as a full question." };
  const ctx = await loadLoreContext(supabase, user.id);
  const group = findGroup(ctx, code);
  if (!group) return { error: "Not in your lore." };

  const limited = await enforceQuota(supabase, "chat");
  if (limited) return { error: "You've reached today's AI limit." };

  const admin = createAdminClient();
  const { data: doubt, error } = await admin
    .from("lore_doubts")
    .insert({ user_id: user.id, code: group.code, college_key: group.collegeKey, question })
    .select("id")
    .single();
  if (error || !doubt) return { error: "Couldn't post that." };

  try {
    const [template, matches] = await Promise.all([
      getTemplate(supabase, group.templateId),
      embedQuery(question)
        .then((embedding) =>
          supabase.rpc("match_document_chunks", {
            query_embedding: embedding,
            match_course_id: group.courseIds[0],
            match_count: 5,
          }),
        )
        .then(({ data }) => (data ?? []) as { content: string; document_title: string; page_ref: number | null }[])
        .catch(() => []),
    ]);
    const excerpts = matches
      .map((m) => `(${m.document_title}${m.page_ref ? `, p. ${m.page_ref}` : ""})\n${m.content.slice(0, 700)}`)
      .join("\n\n");
    const { text } = await withRetry(
      () =>
        generateText({
          model: groq("openai/gpt-oss-120b"),
          providerOptions: { groq: { reasoningEffort: "low" } },
          maxOutputTokens: 900,
          system: `You answer a student's doubt for their whole class, exam-ready and short (under 180 words). ${
            excerpts
              ? `Use the note excerpts first and cite them in round brackets like (Notes.pdf, p. 4). If you go beyond them, put that part in its own paragraph starting with "${GENERAL_KNOWLEDGE_LABEL}".`
              : `There are no notes for this, so start with "${GENERAL_KNOWLEDGE_LABEL}" on its own line.`
          } Plain text, no LaTeX. Classmates will verify or correct you, so be precise.${
            template ? `\n\nSyllabus:\n${syllabusOutline(template, 1500)}` : ""
          }${excerpts ? `\n\nNote excerpts:\n${excerpts}` : ""}`,
          prompt: question,
        }),
      { label: "Lore doubt" },
    );
    await admin.from("lore_doubts").update({ ai_answer: text.trim() }).eq("id", doubt.id);
  } catch (err) {
    console.error("[lore] doubt answer failed:", err);
  }
  revalidatePath("/lore");
  return {};
}

/** Verify the AI answer, correct it, or add an answer. You can't verify your own doubt. */
export async function replyToDoubt(doubtId: string, kind: "verify" | "correct" | "answer", rawBody: string): Promise<Result> {
  const { supabase, user } = await session();
  if (!user) return { error: "Sign in again." };
  const admin = createAdminClient();
  const { data: doubt } = await admin
    .from("lore_doubts")
    .select("id, user_id, code, college_key, status")
    .eq("id", doubtId)
    .maybeSingle();
  if (!doubt) return { error: "That doubt is gone." };
  const ctx = await loadLoreContext(supabase, user.id);
  const group = findGroup(ctx, doubt.code as string);
  if (!group || group.collegeKey !== doubt.college_key) return { error: "Not in your lore." };

  const body = rawBody.trim().slice(0, 2000) || null;
  if (kind !== "verify" && (!body || body.length < 3)) return { error: "Write your answer first." };
  if (kind !== "answer" && doubt.user_id === user.id) return { error: "Someone else has to check the answer to your doubt." };

  const { error } = await admin.from("lore_doubt_replies").insert({ doubt_id: doubtId, user_id: user.id, kind, body });
  if (error) return { error: error.code === "23505" ? "You already verified this." : "Couldn't post that." };

  if (kind === "correct") await admin.from("lore_doubts").update({ status: "corrected" }).eq("id", doubtId);
  else if (kind === "verify" && doubt.status === "open")
    await admin.from("lore_doubts").update({ status: "verified" }).eq("id", doubtId);
  revalidatePath("/lore");
  return {};
}

// ------------------------------------------------------------------- drops

export async function answerDrop(
  dropId: string,
  choice: number,
): Promise<Result<{ correct: boolean; answerIndex: number; explanation: string }>> {
  const { supabase, user } = await session();
  if (!user) return { error: "Sign in again." };
  const admin = createAdminClient();
  const { data: drop } = await admin
    .from("lore_drops")
    .select("id, code, day, answer_index, explanation")
    .eq("id", dropId)
    .maybeSingle();
  if (!drop) return { error: "That drop is gone." };
  const ctx = await loadLoreContext(supabase, user.id);
  if (!findGroup(ctx, drop.code as string)) return { error: "Not in your lore." };
  if (String(drop.day) !== istDay()) return { error: "That drop has closed. Today's is up." };

  const correct = choice === drop.answer_index;
  const { error } = await admin
    .from("lore_drop_answers")
    .insert({ drop_id: dropId, user_id: user.id, day: drop.day, choice, correct });
  if (error && error.code !== "23505") return { error: "Couldn't save your answer." };
  revalidatePath("/lore");
  return { correct, answerIndex: drop.answer_index as number, explanation: drop.explanation as string };
}
