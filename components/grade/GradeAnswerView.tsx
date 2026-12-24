"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Camera, FileText, Image as ImageIcon, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import {
  formatLocation,
  GRADE_IMAGE_MAX_BYTES,
  type GradeFeedbackItem,
  type GradingAttempt,
  type StepVerdict,
} from "@/lib/grade/types";
import { AnswerShape, ModelAnswer, StructureCheck } from "./AnswerCoach";
import styles from "./GradeAnswerView.module.css";

export interface PastPaper {
  id: string;
  title: string;
  questions: string[];
}

const VERDICT_LABEL: Record<StepVerdict, string> = {
  correct: "Correct",
  partial: "Partial",
  missing: "Missing",
  wrong: "Wrong",
};

/** Photos above this get re-encoded in the browser before upload. */
const COMPRESS_ABOVE_BYTES = 1.5 * 1024 * 1024;
const MAX_EDGE_PX = 2000;

/**
 * Phone photos are often 4-10 MB; scale to a 2000px long edge as JPEG,
 * which keeps handwriting legible and stays under serverless body limits.
 * Formats the browser can't decode (HEIC on most desktops) go up as-is.
 */
async function prepareImage(file: File): Promise<File> {
  if (file.size <= COMPRESS_ABOVE_BYTES || /heic|heif/i.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function scoreTone(awarded: number, max: number): "high" | "mid" | "low" {
  const ratio = max > 0 ? awarded / max : 0;
  return ratio >= 0.7 ? "high" : ratio >= 0.4 ? "mid" : "low";
}

function marks(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function Citation({ item }: { item: GradeFeedbackItem }) {
  const c = item.citation;
  if (!c) return <span className={styles.noCite}>Not covered in your uploaded material</span>;
  const loc = formatLocation(c.pageRef, c.timestampRef);
  if (!c.documentId) {
    return (
      <span className={styles.cite}>
        <FileText size={12} aria-hidden="true" />
        <span>
          {c.documentTitle}
          {loc ? `, ${loc}` : ""}
        </span>
      </span>
    );
  }
  const query = c.pageRef ? `?page=${c.pageRef}` : c.timestampRef ? `?t=${Math.floor(c.timestampRef)}` : "";
  return (
    <Link href={`/document/${c.documentId}${query}`} className={styles.cite}>
      <FileText size={12} aria-hidden="true" />
      <span>
        {c.documentTitle}
        {loc ? `, ${loc}` : ""}
      </span>
    </Link>
  );
}

export function AttemptResult({
  attempt,
  courseId,
  demoAnswer,
}: {
  attempt: GradingAttempt;
  courseId: string;
  /** Signed-out demo: a ready-written full-marks answer instead of asking the server. */
  demoAnswer?: string;
}) {
  return (
    <div className={styles.result}>
      <div className={styles.scoreRow}>
        <div className={styles.score} data-tone={scoreTone(attempt.awardedMarks, attempt.maxMarks)}>
          <span className={styles.scoreValue}>{marks(attempt.awardedMarks)}</span>
          <span className={styles.scoreMax}>/ {marks(attempt.maxMarks)}</span>
        </div>
        <p className={styles.scoreNote}>Estimated marks</p>
      </div>

      {attempt.summary && (
        <div className={styles.summary}>
          <SimpleMarkdown text={attempt.summary} />
        </div>
      )}

      <ol className={styles.steps}>
        {attempt.feedback.map((item, i) => (
          <li key={i} className={styles.step} data-verdict={item.verdict}>
            <div className={styles.stepHead}>
              <span className={styles.verdict} data-verdict={item.verdict}>
                {VERDICT_LABEL[item.verdict]}
              </span>
              <span className={styles.stepTitle}>{item.step}</span>
              <span className={styles.stepMarks}>
                {marks(item.marksAwarded)}/{marks(item.marksAvailable)}
              </span>
            </div>
            <div className={styles.stepBody}>
              <SimpleMarkdown text={item.explanation} />
            </div>
            <Citation item={item} />
          </li>
        ))}
      </ol>

      {attempt.structure && <StructureCheck structure={attempt.structure} />}
      <ModelAnswer
        courseId={courseId}
        question={attempt.question}
        marks={attempt.maxMarks || null}
        ready={demoAnswer}
      />

      <details className={styles.transcript}>
        <summary>What we read from your photo</summary>
        <pre>{attempt.answerTranscript}</pre>
      </details>
    </div>
  );
}

export function GradeAnswerView({
  courseId,
  courseName,
  pastPapers,
  initialAttempts,
  historyUnavailable,
}: {
  courseId: string;
  courseName: string;
  pastPapers: PastPaper[];
  initialAttempts: GradingAttempt[];
  historyUnavailable: boolean;
}) {
  const ids = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [paperId, setPaperId] = useState(pastPapers[0]?.id ?? "");
  const [sourceDocumentId, setSourceDocumentId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [maxMarks, setMaxMarks] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [latest, setLatest] = useState<GradingAttempt | null>(null);
  const [history, setHistory] = useState<GradingAttempt[]>(initialAttempts);

  const paper = pastPapers.find((p) => p.id === paperId);

  // Revoke the last preview URL on unmount.
  const previewRef = useRef<string | null>(null);
  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
  }, []);

  function setPhoto(next: File | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = next ? URL.createObjectURL(next) : null;
    setFile(next);
    setPreviewUrl(previewRef.current);
  }

  function pickQuestion(value: string) {
    if (value === "" || !paper) return;
    setQuestion(paper.questions[Number(value)] ?? "");
    setSourceDocumentId(paper.id);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    setError(null);
    if (!picked) return;
    if (!picked.type.startsWith("image/")) {
      setError("That file isn't an image. Pick a photo of your answer.");
      return;
    }
    if (picked.size > GRADE_IMAGE_MAX_BYTES * 3) {
      setError("That photo is very large. Retake it or pick a smaller one.");
      return;
    }
    setPhoto(picked);
  }

  function clearPhoto() {
    setPhoto(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (question.trim().length < 5) {
      setError("Type or pick the question you answered.");
      return;
    }
    if (!file) {
      setError("Add a photo of your answer.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setWarning(null);
    try {
      const upload = await prepareImage(file);
      if (upload.size > GRADE_IMAGE_MAX_BYTES) {
        throw new Error(`That photo is over ${GRADE_IMAGE_MAX_BYTES / 1024 / 1024} MB even after resizing.`);
      }
      const body = new FormData();
      body.set("courseId", courseId);
      body.set("question", question.trim());
      if (maxMarks) body.set("maxMarks", maxMarks);
      if (sourceDocumentId) body.set("sourceDocumentId", sourceDocumentId);
      body.set("image", upload);

      const res = await fetch("/api/grade", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error ??
            (res.status === 413
              ? "That photo is too large to upload."
              : `Grading failed (${res.status}). Try again.`),
        );
      }
      const attempt = json.attempt as GradingAttempt;
      setLatest(attempt);
      setHistory((prev) => [attempt, ...prev.filter((a) => a.id !== attempt.id)]);
      setWarning(json.warning ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function startOver() {
    setLatest(null);
    setWarning(null);
    clearPhoto();
  }

  const olderAttempts = history.filter((a) => a.id !== latest?.id);

  return (
    <div className={styles.wrap}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>{courseName}</p>
          <h1 className={styles.title}>Grade a handwritten answer</h1>
          <p className={styles.sub}>
            Photograph your answer and LoreBook marks it step by step against your own course
            material, citing the page each mark comes from.
          </p>
        </header>

        {latest ? (
          <section className={styles.panel} aria-labelledby={`${ids}-result`}>
            <div className={styles.panelHead}>
              <h2 id={`${ids}-result`} className={styles.panelTitle}>
                Your marking
              </h2>
              <Button type="button" variant="outline" size="sm" onClick={startOver}>
                <RotateCcw size={13} aria-hidden="true" />
                Grade another
              </Button>
            </div>
            <p className={styles.questionEcho}>{latest.question}</p>
            {warning && (
              <p className={styles.warning} role="status">
                {warning}
              </p>
            )}
            <AttemptResult attempt={latest} courseId={courseId} />
          </section>
        ) : (
          <form className={styles.panel} onSubmit={onSubmit} aria-busy={submitting} noValidate>
            {pastPapers.length > 0 && (
              <fieldset className={styles.fieldset}>
                <legend className={styles.label}>Pick from a past paper (optional)</legend>
                <div className={styles.pickRow}>
                  <label className={styles.srOnly} htmlFor={`${ids}-paper`}>
                    Past paper
                  </label>
                  <select
                    id={`${ids}-paper`}
                    className={styles.select}
                    value={paperId}
                    onChange={(e) => setPaperId(e.target.value)}
                  >
                    {pastPapers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                  <label className={styles.srOnly} htmlFor={`${ids}-pick`}>
                    Question from this paper
                  </label>
                  <select
                    id={`${ids}-pick`}
                    className={styles.select}
                    value=""
                    onChange={(e) => pickQuestion(e.target.value)}
                    disabled={!paper || paper.questions.length === 0}
                  >
                    <option value="">
                      {paper && paper.questions.length === 0 ? "No text found in this paper" : "Choose a question…"}
                    </option>
                    {paper?.questions.map((q, i) => (
                      <option key={i} value={i}>
                        {q.length > 90 ? `${q.slice(0, 90)}…` : q}
                      </option>
                    ))}
                  </select>
                </div>
              </fieldset>
            )}

            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${ids}-question`}>
                Question
              </label>
              <textarea
                id={`${ids}-question`}
                className={styles.textarea}
                rows={4}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (!e.target.value) setSourceDocumentId(null);
                }}
                placeholder="e.g. Derive the expression for the escape velocity of a planet of mass M and radius R."
                required
                maxLength={4000}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${ids}-marks`}>
                Marks available <span className={styles.optional}>(optional)</span>
              </label>
              <input
                id={`${ids}-marks`}
                className={styles.marksInput}
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={1}
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                aria-describedby={`${ids}-marks-hint`}
              />
              <p id={`${ids}-marks-hint`} className={styles.hint}>
                Leave blank and the marker will estimate it.
              </p>
              <AnswerShape marks={maxMarks} />
            </div>

            <div className={styles.field}>
              <span className={styles.label} id={`${ids}-photo-label`}>
                Photo of your answer
              </span>
              {previewUrl ? (
                <div className={styles.preview}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  <img src={previewUrl} alt="Your answer photo" />
                  <Button type="button" variant="outline" size="sm" onClick={clearPhoto}>
                    Change photo
                  </Button>
                </div>
              ) : (
                // Two pickers: `capture` makes phones open the camera directly,
                // which skips the gallery and dead-ends if camera access is denied.
                <div className={styles.dropRow} role="group" aria-labelledby={`${ids}-photo-label`}>
                  <input
                    ref={cameraInputRef}
                    id={`${ids}-camera`}
                    className={styles.fileInput}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={onFileChange}
                  />
                  <label className={styles.drop} htmlFor={`${ids}-camera`}>
                    <Camera size={20} aria-hidden="true" />
                    <span>Take a photo</span>
                  </label>
                  <input
                    ref={fileInputRef}
                    id={`${ids}-photo`}
                    className={styles.fileInput}
                    type="file"
                    accept="image/*"
                    onChange={onFileChange}
                  />
                  <label className={styles.drop} htmlFor={`${ids}-photo`}>
                    <ImageIcon size={20} aria-hidden="true" />
                    <span>Choose from gallery</span>
                  </label>
                  <span className={`${styles.hint} ${styles.dropHint}`}>
                    JPEG, PNG, WebP or HEIC, up to {GRADE_IMAGE_MAX_BYTES / 1024 / 1024} MB. Camera blocked? Choose
                    a photo from your gallery instead.
                  </span>
                </div>
              )}
            </div>

            <div aria-live="assertive">
              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}
            </div>

            <div className={styles.actions}>
              <Button type="submit" size="lg" disabled={submitting}>
                {submitting ? "Reading and marking…" : "Grade my answer"}
              </Button>
              {submitting && (
                <span className={styles.hint} role="status">
                  This takes 10–30 seconds.
                </span>
              )}
            </div>
          </form>
        )}

        <section aria-labelledby={`${ids}-history`} className={styles.history}>
          <h2 id={`${ids}-history`} className={styles.panelTitle}>
            Past gradings
          </h2>
          {historyUnavailable ? (
            <p className={styles.empty}>
              Grading history isn&apos;t available yet. Apply migration 0022 to enable it.
            </p>
          ) : olderAttempts.length === 0 ? (
            <p className={styles.empty}>Nothing graded yet. Your marked answers will show up here.</p>
          ) : (
            <ul className={styles.historyList}>
              {olderAttempts.map((a) => (
                <li key={a.id}>
                  <details className={styles.historyItem}>
                    <summary>
                      <span className={styles.historyScore} data-tone={scoreTone(a.awardedMarks, a.maxMarks)}>
                        {marks(a.awardedMarks)}/{marks(a.maxMarks)}
                      </span>
                      <span className={styles.historyQuestion}>{a.question}</span>
                      <span className={styles.historyDate}>{formatDate(a.createdAt)}</span>
                    </summary>
                    <AttemptResult attempt={a} courseId={courseId} />
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
