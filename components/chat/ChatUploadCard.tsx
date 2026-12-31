"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { AlertCircle, FileText, ListChecks, X } from "lucide-react";
import type { ScannedCourse } from "@/app/api/syllabus/scan/route";
import type { Inspection } from "@/app/api/uploads/inspect/route";
import { rejectReason } from "@/components/library/UploadDropzone";
import { CoursePicker } from "@/components/syllabus/CoursePicker";
import { addCoursesFromSyllabus, linkCourseTemplate } from "@/lib/actions/syllabus";
import { track } from "@/lib/analytics/track";
import { detectDocumentType } from "@/lib/ingest/detect-type";
import { needsSplitting, splitMediaFile } from "@/lib/media/split-audio";
import { uploadMediaParts } from "@/lib/media/upload-parts";
import { createClient } from "@/lib/supabase/client";
import form from "@/components/syllabus/Syllabus.module.css";
import styles from "./ChatUploadCard.module.css";

/** Something handed to the chat: a file, or a long paste that reads like a syllabus. */
export interface ChatUpload {
  key: string;
  file?: File;
  text?: string;
}

interface Course {
  id: string;
  name: string;
}

type Phase =
  | { at: "working"; label: string }
  | { at: "ask"; found: Inspection }
  | { at: "code" }
  | { at: "pick"; courses: ScannedCourse[]; unread: string[]; added: number; university: string }
  | { at: "reading"; documentId: string; course: Course }
  | { at: "done"; message: string; courses: Course[] }
  | { at: "error"; message: string };

/**
 * Card state lives outside React: adding courses refreshes the page data,
 * which remounts a chat whose address changed after its first message. The
 * card, and any upload still running in it, carries on.
 */
const phases = new Map<string, Phase>();
const stored = new Map<string, { documentId: string; path: string }>();
const cards = new Map<string, ChatUpload[]>();
const listeners = new Set<() => void>();
const FIRST: Phase = { at: "working", label: "Having a look" };

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The cards open in one chat, kept until they are closed or the page reloads. */
export function useChatUploads(threadId: string) {
  const [uploads, setUploads] = useState<ChatUpload[]>(() => cards.get(threadId) ?? []);
  useEffect(() => {
    if (uploads.length) cards.set(threadId, uploads);
    else cards.delete(threadId);
  }, [threadId, uploads]);
  return [uploads, setUploads] as const;
}

const PROCESS_POLL_MS = 4000;
const PROCESS_POLL_LIMIT = 150;

async function post<T>(url: string, body: unknown): Promise<T & { error?: string; needsCode?: boolean; status: number }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; needsCode?: boolean };
  return { ...json, error: res.ok ? undefined : (json.error ?? "That didn't work. Try again."), status: res.status };
}

/**
 * Works out what the student handed over and asks before acting on it:
 * a syllabus or a program's course list can set up courses, a file for
 * another course can go there, and the rest becomes a source of this course.
 */
export function ChatUploadCard({
  upload,
  course,
  onSource,
  onSendAsMessage,
  onDismiss,
}: {
  upload: ChatUpload;
  course: Course;
  /** A file finished reading and can be asked about in this chat. */
  onSource: (doc: { id: string; title: string; type: string }) => void;
  onSendAsMessage: (text: string) => void;
  onDismiss: () => void;
}) {
  const { file, text } = upload;
  const name = file?.name ?? "Pasted text";
  const phase = useSyncExternalStore(
    subscribe,
    () => phases.get(upload.key) ?? FIRST,
    () => FIRST,
  );
  const [university, setUniversity] = useState(phase.at === "ask" ? phase.found.university : "");
  const [regulation, setRegulation] = useState(phase.at === "ask" ? phase.found.regulation : "");
  const [code, setCode] = useState("");
  const [saving, startSave] = useTransition();

  function setPhase(next: Phase) {
    phases.set(upload.key, next);
    listeners.forEach((l) => l());
  }

  const fail = (err: unknown) =>
    setPhase({ at: "error", message: err instanceof Error && err.message ? err.message : "Something went wrong. Try again." });

  /** Puts the file in the student's own folder. Nothing else happens to it until they choose. */
  async function store(f: File) {
    const already = stored.get(upload.key);
    if (already) return already;
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error("Sign in again.");
    const documentId = crypto.randomUUID();
    const path = `${user.id}/${documentId}/${f.name}`;
    const { error } = await supabase.storage.from("documents").upload(path, f, { contentType: f.type || undefined, upsert: true });
    if (error) throw new Error(`Couldn't upload that: ${error.message}`);
    stored.set(upload.key, { documentId, path });
    return { documentId, path };
  }

  async function addSource(target: Course, isExamPaper = false) {
    if (!file) return;
    try {
      const type = detectDocumentType(file.name);
      if ((type === "audio" || type === "video") && needsSplitting(file)) {
        setPhase({ at: "working", label: "Getting the audio ready" });
        const split = await splitMediaFile(file, (f) =>
          setPhase({ at: "working", label: `Getting the audio ready, ${Math.round(f * 100)}%` }),
        );
        const documentId = await uploadMediaParts({
          courseId: target.id,
          title: file.name,
          kind: "upload",
          type,
          parts: split.parts,
          offsets: split.offsets,
          durationS: split.durationS,
        });
        return setPhase({ at: "reading", documentId, course: target });
      }
      setPhase({ at: "working", label: "Adding it" });
      const { documentId, path } = await store(file);
      const res = await post("/api/documents", { documentId, courseId: target.id, title: file.name, storagePath: path, isExamPaper });
      if (res.error) throw new Error(res.error);
      // It belongs to a source now; closing the card must not delete it.
      stored.delete(upload.key);
      setPhase({ at: "reading", documentId, course: target });
    } catch (err) {
      fail(err);
    }
  }

  async function look() {
    if (file) {
      const rejected = rejectReason(file);
      if (rejected) return setPhase({ at: "error", message: rejected });
      const type = detectDocumentType(file.name);
      if (type === "audio" || type === "video" || type === "pptx") return addSource(course);
    }
    try {
      const path = file ? (await store(file)).path : undefined;
      setPhase({ at: "working", label: "Having a look" });
      const found = await post<Inspection>("/api/uploads/inspect", { storagePath: path, title: file?.name, text, courseId: course.id });
      if (found.error) throw new Error(found.error);
      track("chat_upload", { kind: found.kind });
      setUniversity(found.university);
      setRegulation(found.regulation);
      const plain = found.kind === "notes" || found.kind === "exam_paper";
      if (plain && !found.otherCourse && file) return addSource(course, found.kind === "exam_paper");
      setPhase({ at: "ask", found });
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    if (phases.has(upload.key)) return;
    setPhase(file ? { at: "working", label: "Uploading" } : FIRST);
    void look();
    // Runs once per card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the new source until it can be asked about.
  const readingId = phase.at === "reading" ? phase.documentId : null;
  useEffect(() => {
    if (phase.at !== "reading") return;
    const target = phase.course;
    const supabase = createClient();
    let tries = 0;
    const timer = setInterval(async () => {
      if (++tries > PROCESS_POLL_LIMIT) {
        clearInterval(timer);
        return setPhase({ at: "done", message: "Still reading it. It will show up in the course when it's ready.", courses: [target] });
      }
      const { data } = await supabase
        .from("documents")
        .select("id, title, type, status, error_message")
        .eq("id", phase.documentId)
        .maybeSingle<{ id: string; title: string; type: string; status: string; error_message: string | null }>();
      if (data?.status === "ready") {
        clearInterval(timer);
        const here = target.id === course.id;
        if (here) onSource(data);
        setPhase({
          at: "done",
          message: here ? "Ready. Ask me anything about it." : `Added to ${target.name}.`,
          courses: here ? [] : [target],
        });
      } else if (data?.status === "error") {
        clearInterval(timer);
        setPhase({ at: "error", message: data.error_message ?? "Couldn't read that file." });
      }
    }, PROCESS_POLL_MS);
    return () => clearInterval(timer);
    // One poller per document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readingId]);

  async function scan() {
    setPhase({ at: "working", label: "Finding the courses" });
    try {
      const path = file ? (await store(file)).path : "";
      const res = await post<{ courses?: ScannedCourse[]; unread?: string[]; added?: number }>("/api/syllabus/scan", {
        storagePath: path,
        text,
        university,
        regulation,
        code,
      });
      // The server deletes the file once read, so a retry uploads it again.
      stored.delete(upload.key);
      if (res.needsCode) return setPhase({ at: "code" });
      if (res.error || !res.courses) throw new Error(res.error);
      setPhase({ at: "pick", courses: res.courses, unread: res.unread ?? [], added: res.added ?? 0, university });
    } catch (err) {
      fail(err);
    }
  }

  function add(ids: string[]) {
    startSave(async () => {
      const res = await addCoursesFromSyllabus(ids);
      if (res.error || !res.courses) return setPhase({ at: "error", message: res.error ?? "Couldn't add those courses." });
      setPhase({ at: "done", message: res.courses.length === 1 ? "Your course is set up." : "Your courses are set up.", courses: res.courses });
    });
  }

  function applyHere(templateId: string) {
    startSave(async () => {
      const res = await linkCourseTemplate(course.id, templateId);
      if (res.error) return setPhase({ at: "error", message: res.error });
      setPhase({ at: "done", message: `${course.name} has its syllabus now. Ask me about any unit.`, courses: [] });
    });
  }

  function dismiss() {
    const orphan = stored.get(upload.key);
    stored.delete(upload.key);
    if (orphan) void createClient().storage.from("documents").remove([orphan.path]);
    phases.delete(upload.key);
    onDismiss();
  }

  const listed = phase.at === "ask" && phase.found.kind === "course_list";
  const setsUpCourses = phase.at === "ask" && (listed || phase.found.kind === "syllabus" || phase.found.kind === "unknown");
  const place = (
    <div className={form.row}>
      <input
        value={university}
        onChange={(e) => setUniversity(e.target.value)}
        placeholder="College or university"
        aria-label="College or university"
        className={form.field}
      />
      <input
        value={regulation}
        onChange={(e) => setRegulation(e.target.value)}
        placeholder="Regulation"
        aria-label="Regulation"
        className={`${form.field} ${form.narrow}`}
      />
    </div>
  );
  const solid = `${form.btn} ${form.solid}`;

  return (
    <section className={styles.card} aria-label={name} aria-live="polite" data-testid="chat-upload">
      <header className={styles.head}>
        {phase.at === "error" ? <AlertCircle size={16} /> : setsUpCourses || phase.at === "pick" ? <ListChecks size={16} /> : <FileText size={16} />}
        <span className={styles.name} title={name}>
          {name}
        </span>
        {phase.at !== "working" && phase.at !== "reading" && (
          <button type="button" className={styles.close} onClick={dismiss} aria-label={`Close ${name}`}>
            <X size={16} />
          </button>
        )}
      </header>

      {phase.at === "working" && <p className={styles.quiet}>{phase.label}…</p>}
      {phase.at === "reading" && <p className={styles.quiet}>Added to {phase.course.name}. Reading it…</p>}
      {phase.at === "error" && (
        <p className={styles.error} role="alert">
          {phase.message}
        </p>
      )}

      {phase.at === "ask" && listed && (
        <>
          <p>
            This is a course list with {phase.found.count} courses. Add it to {university || "your college"}
            {regulation ? ` ${regulation}` : ""}? You pick yours next.
          </p>
          {place}
          <div className={form.row}>
            <button type="button" className={solid} disabled={!university.trim()} onClick={() => void scan()}>
              Add the list
            </button>
            {file ? (
              <button type="button" className={form.btn} onClick={() => void addSource(course)}>
                Keep as notes here
              </button>
            ) : (
              <button type="button" className={form.btn} onClick={() => onSendAsMessage(text ?? "")}>
                Send as a message
              </button>
            )}
          </div>
        </>
      )}

      {phase.at === "ask" && phase.found.kind === "syllabus" && (
        <>
          <p>This is a syllabus. Set up its courses, with their units and topics?</p>
          {place}
          <div className={form.row}>
            <button type="button" className={solid} disabled={!university.trim()} onClick={() => void scan()}>
              Set up courses
            </button>
            {file ? (
              <button type="button" className={form.btn} onClick={() => void addSource(course)}>
                Keep as notes here
              </button>
            ) : (
              <button type="button" className={form.btn} onClick={() => onSendAsMessage(text ?? "")}>
                Send as a message
              </button>
            )}
          </div>
        </>
      )}

      {phase.at === "ask" && phase.found.kind === "unknown" && (
        <>
          <p>What is this?</p>
          <div className={form.row}>
            <button type="button" className={solid} onClick={() => void addSource(course)}>
              Notes
            </button>
            <button type="button" className={form.btn} onClick={() => void addSource(course, true)}>
              Past paper
            </button>
            <button
              type="button"
              className={form.btn}
              onClick={() => setPhase({ at: "ask", found: { ...phase.found, kind: "syllabus" } })}
            >
              Syllabus or course list
            </button>
          </div>
        </>
      )}

      {phase.at === "ask" && !setsUpCourses && phase.found.otherCourse && (
        <>
          <p>This looks like it&rsquo;s for {phase.found.otherCourse.name}. Where should it go?</p>
          <div className={form.row}>
            <button
              type="button"
              className={solid}
              onClick={() => void addSource(phase.found.otherCourse!, phase.found.kind === "exam_paper")}
            >
              {phase.found.otherCourse.name}
            </button>
            <button type="button" className={form.btn} onClick={() => void addSource(course, phase.found.kind === "exam_paper")}>
              Keep it here
            </button>
          </div>
        </>
      )}

      {phase.at === "ask" && !setsUpCourses && !phase.found.otherCourse && (
        <button type="button" className={form.btn} onClick={() => onSendAsMessage(text ?? "")}>
          Send as a message
        </button>
      )}

      {phase.at === "code" && (
        <form
          className={form.row}
          onSubmit={(e) => {
            e.preventDefault();
            void scan();
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\s/g, "").toUpperCase())}
            placeholder="Course code, e.g. CSA07"
            aria-label="Course code"
            className={form.field}
            autoFocus
          />
          <button type="submit" className={solid} disabled={code.length < 4}>
            Use this code
          </button>
        </form>
      )}

      {phase.at === "pick" && (
        <>
          <p>
            {phase.added > 0 &&
              `${phase.added} ${phase.added === 1 ? "course is" : "courses are"} new to ${phase.university}. Your classmates see them after a check. `}
            {phase.courses.length === 1 ? "Found 1 course." : `Found ${phase.courses.length} courses. Which are you taking now?`}
          </p>
          <CoursePicker courses={phase.courses} unread={phase.unread} saving={saving} onAdd={add}>
            {phase.courses.length === 1 && phase.courses[0].units > 0 && (
              <button type="button" className={form.btn} disabled={saving} onClick={() => applyHere(phase.courses[0].templateId)}>
                Use it for {course.name}
              </button>
            )}
          </CoursePicker>
        </>
      )}

      {phase.at === "done" && (
        <>
          <p>{phase.message}</p>
          {phase.courses.length > 0 && (
            <ul className={styles.links}>
              {phase.courses.map((c) => (
                <li key={c.id}>
                  <Link href={`/course/${c.id}`}>Open {c.name}</Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
