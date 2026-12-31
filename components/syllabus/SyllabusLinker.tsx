"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2 } from "lucide-react";
import { linkCourseTemplate } from "@/lib/actions/syllabus";
import type { TemplateHit } from "@/lib/syllabus/templates";
import { CODE_IN_TEXT, normaliseCode } from "@/lib/syllabus/codes";
import { uploadSyllabusPdf } from "./uploadSyllabus";
import { useTemplateSearch } from "./useTemplateSearch";
import { TemplateOptions } from "./TemplateOptions";
import styles from "./Syllabus.module.css";

/**
 * Owner-only: give a course its syllabus. Search the shared templates by
 * code or title, or upload the university syllabus PDF; the course with
 * that code is read out of it and saved as a draft for review.
 */
export function SyllabusLinker({
  courseId,
  suggestion,
  defaults,
  listed = false,
}: {
  courseId: string;
  suggestion: string;
  defaults: { university: string; regulation: string };
  /** The course is already on its college's list and only needs its topics. */
  listed?: boolean;
}) {
  const router = useRouter();
  const listId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(suggestion);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [code, setCode] = useState(normaliseCode(suggestion.match(CODE_IN_TEXT)?.[0] ?? ""));
  const [university, setUniversity] = useState(defaults.university);
  const [regulation, setRegulation] = useState(defaults.regulation);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, startLink] = useTransition();
  const { hits, loading } = useTemplateSearch(query, !listed);
  const showList = open && hits.length > 0;

  function pick(hit: TemplateHit) {
    setOpen(false);
    setError(null);
    startLink(async () => {
      const res = await linkCourseTemplate(courseId, hit.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  async function send(source: { file: File } | { text: string }) {
    setError(null);
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return setError("Type your course code first, e.g. CS3491.");
    setBusy("Uploading…");
    try {
      const payload = "file" in source ? { storagePath: await uploadSyllabusPdf(source.file) } : { text: source.text };
      setBusy(`Reading ${code} from the syllabus…`);
      const res = await fetch("/api/syllabus/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, ...payload, code, university, regulation }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Couldn't read that syllabus.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className={`${styles.card} ${styles.linker}`}>
      {listed ? (
        <p className={styles.note}>
          Nobody has added the topics for this course yet. Upload its syllabus once. After a check, everyone taking {code}{" "}
          gets it.
        </p>
      ) : (
      <>
      <p className={styles.note}>
        Pick your university syllabus and this course works before you add any notes: its units become Line map
        stations, and chat can answer from general knowledge (labelled) until your notes are in.
      </p>
      <div className={styles.row}>
        <div className={styles.combo}>
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (!showList) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(hits.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                pick(hits[active]);
              } else if (e.key === "Escape") setOpen(false);
            }}
            placeholder="Search a code or title, e.g. CS3491"
            aria-label="Search syllabus by course code or title"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList ? `${listId}-${active}` : undefined}
            autoComplete="off"
            className={`${styles.field} ${styles.wide}`}
          />
          {showList && <TemplateOptions id={listId} hits={hits} active={active} onPick={pick} onHover={setActive} />}
        </div>
        {(linking || loading) && <Loader2 size={16} className="animate-spin" aria-label="Searching" />}
      </div>
      {!loading && query.trim().length >= 2 && hits.length === 0 && (
        <p className={styles.note}>No syllabus for that yet. Upload yours below and it&rsquo;s added for your course.</p>
      )}
      </>
      )}

      <div className={styles.row}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\s/g, "").toUpperCase())}
          placeholder="Code"
          aria-label="Course code"
          className={`${styles.field} ${styles.narrow}`}
        />
        <input
          value={university}
          onChange={(e) => setUniversity(e.target.value)}
          aria-label="University"
          className={styles.field}
        />
        <input
          value={regulation}
          onChange={(e) => setRegulation(e.target.value)}
          aria-label="Regulation"
          className={`${styles.field} ${styles.narrow}`}
        />
        <button type="button" className={styles.btn} disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />}
          {busy ?? "Upload syllabus PDF"}
        </button>
        <button type="button" className={styles.btn} disabled={!!busy} onClick={() => setPasting((p) => !p)}>
          {pasting ? "Close" : "Paste text instead"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void send({ file: f });
          }}
        />
      </div>
      {pasting && (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder="Open the course on your college portal, copy its syllabus page, and paste it here."
            aria-label="Syllabus text"
            className={styles.paste}
          />
          <div className={styles.row}>
            <button
              type="button"
              className={`${styles.btn} ${styles.solid}`}
              disabled={!!busy || text.trim().length < 40}
              onClick={() => void send({ text })}
            >
              Read this
            </button>
          </div>
        </>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
