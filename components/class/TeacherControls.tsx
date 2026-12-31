"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, RefreshCw, Trash2, UserMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QrCode } from "@/components/live/QrCode";
import {
  createAssignment,
  deleteAssignment,
  enableClass,
  overrideGrade,
  overrideVivaTurn,
  removeStudent,
  rotateJoinCode,
  saveRoster,
  setTeacherRole,
  type ActionResult,
} from "@/lib/actions/teacher";
import styles from "./class.module.css";

function useAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      try {
        setResult(await fn());
      } catch (err) {
        // redirect() throws to navigate; let Next handle it.
        if (err && typeof err === "object" && "digest" in err) throw err;
        setResult({ ok: false, error: "Something went wrong. Try again." });
      }
    });
  return { pending, result, run, setResult };
}

function Feedback({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  if (!result.ok) return <p className={styles.error} role="alert">{result.error}</p>;
  return result.message ? <p className={styles.success} role="status">{result.message}</p> : null;
}

/** Join code, link and QR for the class. */
export function ClassInvite({ courseId, code }: { courseId: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const { pending, result, run } = useAction();
  const link = typeof window === "undefined" ? `/c/${code}` : `${window.location.origin}/c/${code}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* select manually */
    }
  }

  return (
    <div className={`${styles.card} ${styles.invite}`}>
      <QrCode value={link} size={148} className={styles.qr} />
      <div style={{ minWidth: 0 }}>
        <p className={styles.muted}>Class code</p>
        <p className={styles.code} data-testid="class-code">{code}</p>
        <div className={styles.link}>
          <span>{link}</span>
          <Button type="button" size="icon-sm" variant="outline" onClick={copy} aria-label="Copy class link">
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
        <p className={styles.hint}>
          Students open the link or scan the QR, sign in and land in this course with your notes. Put the QR on the
          projector or paste the link in the class WhatsApp group.
        </p>
        <div className={styles.actions} style={{ marginTop: "0.75rem" }}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (confirm("Make a new code? The current link and QR stop working.")) run(() => rotateJoinCode(courseId));
            }}
          >
            <RefreshCw /> New code
          </Button>
        </div>
        <Feedback result={result} />
      </div>
    </div>
  );
}

export function EnableClassButton({ courseId }: { courseId: string }) {
  const { pending, result, run } = useAction();
  return (
    <div>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => enableClass(courseId))}>
        {pending ? "Making the class…" : "Make this a class"}
      </Button>
      <Feedback result={result} />
    </div>
  );
}

export function TeacherToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const { pending, result, run } = useAction();
  return (
    <div>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={on}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            setOn(next);
            run(async () => {
              const r = await setTeacherRole(next);
              if (!r.ok) setOn(!next);
              return r;
            });
          }}
        />
        I teach
      </label>
      {on && !initial && !pending && <p className={styles.muted}>Open a course you own and press “Make this a class”.</p>}
      <Feedback result={result} />
    </div>
  );
}

export function RemoveStudentButton({ courseId, userId, name }: { courseId: string; userId: string; name: string }) {
  const { pending, run } = useAction();
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      disabled={pending}
      aria-label={`Remove ${name} from the class`}
      onClick={() => {
        if (confirm(`Remove ${name} from the class? They lose access to your notes.`)) run(() => removeStudent(courseId, userId));
      }}
    >
      <UserMinus />
    </Button>
  );
}

export function AssignForm({
  courseId,
  quizzes,
  decks,
  stations,
}: {
  courseId: string;
  quizzes: { id: string; title: string }[];
  decks: { id: string; title: string }[];
  stations: string[];
}) {
  const [kind, setKind] = useState<"quiz" | "viva" | "flashcards">(quizzes.length ? "quiz" : "viva");
  const { pending, result, run } = useAction();
  const router = useRouter();

  return (
    <form
      className={styles.card}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        run(async () => {
          const r = await createAssignment(courseId, data);
          if (r.ok) {
            form.reset();
            router.refresh();
          }
          return r;
        });
      }}
    >
      <div className={styles.form}>
        <label className={styles.field}>
          What
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="quiz">Quiz</option>
            <option value="viva">Viva</option>
            <option value="flashcards">Flashcards</option>
          </select>
        </label>
        {kind === "quiz" && (
          <label className={styles.field}>
            Quiz
            <select name="artifactId" required defaultValue="">
              <option value="" disabled>
                {quizzes.length ? "Pick a quiz" : "No quizzes in this course yet"}
              </option>
              {quizzes.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "viva" && (
          <label className={styles.field}>
            Topic (optional)
            <input name="focus" list="class-stations" placeholder="Any topic" maxLength={200} />
            <datalist id="class-stations">
              {stations.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
        )}
        {kind === "flashcards" && decks.length > 0 && (
          <label className={styles.field}>
            Deck (optional)
            <select name="artifactId" defaultValue="">
              <option value="">Any deck in this course</option>
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "flashcards" && (
          <label className={styles.field}>
            Cards to review
            <input name="minCards" type="number" min={1} max={200} defaultValue={20} />
          </label>
        )}
        <label className={styles.field}>
          Due
          <input name="due" type="date" />
        </label>
        <label className={styles.field}>
          Title (optional)
          <input name="title" maxLength={120} placeholder="e.g. Unit 2 check" />
        </label>
        <Button type="submit" disabled={pending || (kind === "quiz" && !quizzes.length)}>
          {pending ? "Assigning…" : "Assign to class"}
        </Button>
      </div>
      {kind === "quiz" && !quizzes.length && (
        <p className={styles.hint}>Make a quiz in this course first (Ask this course → Quiz), then assign it here.</p>
      )}
      <Feedback result={result} />
    </form>
  );
}

export function DeleteAssignmentButton({ courseId, id, title }: { courseId: string; id: string; title: string }) {
  const { pending, run } = useAction();
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      disabled={pending}
      aria-label={`Delete assignment ${title}`}
      onClick={() => {
        if (confirm(`Delete “${title}”? Students stop seeing it.`)) run(() => deleteAssignment(courseId, id));
      }}
    >
      <Trash2 />
    </Button>
  );
}

/** Re-score one Viva turn or one graded answer. */
export function OverrideForm({
  courseId,
  kind,
  id,
  max,
  aiScore,
  current,
  note,
}: {
  courseId: string;
  kind: "viva" | "grade";
  id: string;
  max: number | null;
  aiScore: number | null;
  current: number | null;
  note: string | null;
}) {
  const [value, setValue] = useState(current == null ? "" : String(current));
  const [text, setText] = useState(note ?? "");
  const { pending, result, run } = useAction();

  function save(clear = false) {
    const n = clear || value.trim() === "" ? null : Number(value);
    run(() =>
      kind === "viva" ? overrideVivaTurn(courseId, id, n, clear ? "" : text) : overrideGrade(courseId, id, n, clear ? "" : text),
    );
    if (clear) {
      setValue("");
      setText("");
    }
  }

  return (
    <div>
      <div className={styles.override}>
        <span>
          AI: {aiScore ?? "–"}
          {max ? `/${max}` : ""}
        </span>
        <label>
          Your mark{" "}
          <input
            type="number"
            min={0}
            max={max ?? undefined}
            step={0.5}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label="Your mark"
          />
        </label>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Note for the student (optional)" maxLength={500} aria-label="Note" />
        <Button type="button" size="sm" disabled={pending} onClick={() => save()}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {current != null && (
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save(true)}>
            Use AI mark
          </Button>
        )}
      </div>
      {result && !result.ok && <p className={styles.error}>{result.error}</p>}
      {result?.ok && <p className={styles.success}>Saved.</p>}
    </div>
  );
}

export function RosterEditor({
  courseId,
  initialText,
  initialRequired,
  claimed,
}: {
  courseId: string;
  initialText: string;
  initialRequired: boolean;
  claimed: number;
}) {
  const [text, setText] = useState(initialText);
  const [required, setRequired] = useState(initialRequired);
  const { pending, result, run } = useAction();
  return (
    <form
      className={styles.card}
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveRoster(courseId, text, required));
      }}
    >
      <label className={styles.field}>
        One student per line: name, roll number. Paste straight from Excel.
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={"Priya S, 21CS045\nArjun K, 21CS046"} />
      </label>
      <div className={styles.actions} style={{ marginTop: "0.75rem", alignItems: "center" }}>
        <label className={styles.check}>
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          Students must pick their name to join
        </label>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save class list"}
        </Button>
        {claimed > 0 && <span className={styles.muted}>{claimed} claimed by students (kept)</span>}
      </div>
      <Feedback result={result} />
    </form>
  );
}
