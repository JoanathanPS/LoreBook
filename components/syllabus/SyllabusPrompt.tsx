"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2 } from "lucide-react";
import { addCoursesFromSyllabus, finishSyllabusPrompt } from "@/lib/actions/syllabus";
import type { ScannedCourse } from "@/app/api/syllabus/scan/route";
import { track } from "@/lib/analytics/track";
import { CoursePicker } from "./CoursePicker";
import { uploadSyllabusPdf } from "./uploadSyllabus";
import styles from "./Syllabus.module.css";

/**
 * Asked once, on the Depot: upload your syllabus and pick the courses you're
 * taking. "Not now" stops it coming back; a course page can still add one.
 */
export function SyllabusPrompt({
  defaults,
  teacher,
}: {
  defaults: { university: string; regulation: string };
  teacher: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [university, setUniversity] = useState(defaults.university);
  const [regulation, setRegulation] = useState(defaults.regulation);
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<ScannedCourse[] | null>(null);
  const [unread, setUnread] = useState<string[]>([]);
  const [saving, startSave] = useTransition();
  const [hidden, setHidden] = useState(false);

  if (hidden) return null;

  async function scan(source: { file: File } | { text: string }) {
    setError(null);
    if (!university.trim()) return setError("Type your university.");
    try {
      let payload: Record<string, string>;
      if ("file" in source) {
        setBusy("Uploading…");
        payload = { storagePath: await uploadSyllabusPdf(source.file) };
      } else payload = { text: source.text };
      setBusy("Finding your courses…");
      const res = await fetch("/api/syllabus/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, university, regulation, code }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        needsCode?: boolean;
        courses?: ScannedCourse[];
        unread?: string[];
      };
      if (json.needsCode) setNeedsCode(true);
      if (!res.ok || !json.courses) throw new Error(json.error ?? "Couldn't read that syllabus.");
      setFound(json.courses);
      setUnread(json.unread ?? []);
      track("syllabus_scanned", { courses: json.courses.length, pasted: !("file" in source) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function save(ids: string[]) {
    startSave(async () => {
      const res = await addCoursesFromSyllabus(ids);
      if (res.error) return setError(res.error);
      setHidden(true);
      router.refresh();
    });
  }

  function later() {
    startSave(async () => {
      const res = await finishSyllabusPrompt();
      if (res.error) return setError(res.error);
      setHidden(true);
    });
  }

  const alert = error && (
    <p className={styles.error} role="alert">
      {error}
    </p>
  );

  if (found) {
    return (
      <section className={`${styles.card} ${styles.linker} ${styles.prompt}`} aria-labelledby="syllabus-prompt">
        <div>
          <h2 id="syllabus-prompt" className={styles.promptTitle}>
            {found.length === 1 ? "Found 1 course" : `Found ${found.length} courses`}
          </h2>
          <p className={styles.note}>{teacher ? "Pick the ones you teach." : "Pick the ones you're taking now."}</p>
        </div>
        <CoursePicker courses={found} unread={unread} saving={saving} onAdd={save}>
          <button type="button" className={styles.btn} disabled={saving} onClick={() => setFound(null)}>
            Use another file
          </button>
        </CoursePicker>
        {alert}
      </section>
    );
  }

  return (
    <section className={`${styles.card} ${styles.linker} ${styles.prompt}`} aria-labelledby="syllabus-prompt">
      <div>
        <h2 id="syllabus-prompt" className={styles.promptTitle}>
          Upload your syllabus once
        </h2>
        <p className={styles.note}>
          A course syllabus, the whole syllabus book, or your program&rsquo;s course list. LoreBook reads it and sets up your
          courses.{" "}
          {teacher ? "Students in your classes see it too." : "Once checked, your classmates get it too."}
        </p>
      </div>
      <div className={styles.row}>
        <input
          value={university}
          onChange={(e) => setUniversity(e.target.value)}
          placeholder="University"
          aria-label="University"
          className={styles.field}
        />
        <input
          value={regulation}
          onChange={(e) => setRegulation(e.target.value)}
          placeholder="Regulation"
          aria-label="Regulation"
          className={`${styles.field} ${styles.narrow}`}
        />
        {needsCode && (
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\s/g, "").toUpperCase())}
            placeholder="Course code"
            aria-label="Course code"
            className={`${styles.field} ${styles.narrow}`}
          />
        )}
      </div>
      {pasting && (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder="Open the course on your college portal, copy its syllabus page, and paste it here."
          aria-label="Syllabus text"
          className={styles.paste}
        />
      )}
      {alert}
      <div className={styles.row}>
        {pasting ? (
          <button
            type="button"
            className={`${styles.btn} ${styles.solid}`}
            disabled={!!busy || text.trim().length < 40}
            onClick={() => void scan({ text })}
          >
            {busy && <Loader2 size={15} className="animate-spin" />}
            {busy ?? "Read this"}
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.btn} ${styles.solid}`}
            disabled={!!busy}
            onClick={() => fileRef.current?.click()}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />}
            {busy ?? "Upload PDF"}
          </button>
        )}
        <button type="button" className={styles.btn} disabled={!!busy} onClick={() => setPasting((p) => !p)}>
          {pasting ? "Upload a PDF instead" : "Paste text instead"}
        </button>
        <button type="button" className={styles.linkBtn} disabled={!!busy || saving} onClick={later}>
          Not now
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          data-testid="syllabus-file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void scan({ file: f });
          }}
        />
      </div>
    </section>
  );
}
