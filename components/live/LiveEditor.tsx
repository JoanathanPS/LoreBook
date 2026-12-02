"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2, Radio, Clock } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { InlineMath } from "@/components/study/SimpleMarkdown";
import { AnswerShape, ANSWER_LETTERS } from "./AnswerShape";
import {
  DEFAULT_TIME_LIMIT,
  TIME_LIMITS,
  citationLabel,
  type LiveMode,
  type LiveQuestionDraft,
} from "@/lib/live/types";
import styles from "./live.module.css";

function blank(): LiveQuestionDraft {
  return { prompt: "", choices: ["", "", "", ""], correct: 0, explanation: "", citation: null, time_limit: DEFAULT_TIME_LIMIT };
}

/** "YYYY-MM-DDTHH:mm" in local time, for <input type="datetime-local">. */
function localInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function problems(q: LiveQuestionDraft): string | null {
  if (!q.prompt.trim()) return "Write the question.";
  const filled = q.choices.filter((c) => c.trim());
  if (filled.length < 2) return "Give at least two choices.";
  if (!q.choices[q.correct]?.trim()) return "The correct answer is empty.";
  return null;
}

export function LiveEditor({
  gameId,
  initialTitle,
  initialQuestions,
}: {
  gameId: string;
  initialTitle: string;
  initialQuestions: LiveQuestionDraft[];
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [title, setTitle] = useState(initialTitle);
  const [questions, setQuestions] = useState<LiveQuestionDraft[]>(
    initialQuestions.length
      ? initialQuestions.map((q) => ({ ...q, choices: [...q.choices, "", "", "", ""].slice(0, 4) }))
      : [blank()],
  );
  const [mode, setMode] = useState<LiveMode>("live");
  const [closesAt, setClosesAt] = useState(() => localInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const [busy, setBusy] = useState<"save" | "open" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function update(i: number, patch: Partial<LiveQuestionDraft>) {
    setSaved(false);
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  }
  function setChoice(i: number, c: number, value: string) {
    setSaved(false);
    setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, choices: q.choices.map((x, k) => (k === c ? value : x)) } : q)));
  }
  function move(i: number, d: -1 | 1) {
    setSaved(false);
    setQuestions((qs) => {
      const next = [...qs];
      const [q] = next.splice(i, 1);
      next.splice(i + d, 0, q);
      return next;
    });
  }
  function remove(i: number) {
    setSaved(false);
    setQuestions((qs) => qs.filter((_, j) => j !== i));
  }

  /** Drops empty choices (keeping the correct one's position right). */
  function payload() {
    return questions.map((q) => {
      const kept = q.choices.map((c, k) => ({ c: c.trim(), k })).filter((x) => x.c);
      return {
        prompt: q.prompt.trim(),
        choices: kept.map((x) => x.c),
        correct: Math.max(0, kept.findIndex((x) => x.k === q.correct)),
        explanation: q.explanation.trim(),
        citation: q.citation,
        time_limit: q.time_limit,
      };
    });
  }

  async function save(): Promise<boolean> {
    const bad = questions.map(problems).findIndex((p) => p);
    if (questions.length === 0) {
      setError("Add at least one question.");
      return false;
    }
    if (bad >= 0) {
      setError(`Question ${bad + 1}: ${problems(questions[bad])}`);
      document.getElementById(`q-${bad}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    const { error: rpcError } = await supabase.rpc("save_live_questions", {
      p_game_id: gameId,
      p_title: title,
      p_questions: payload(),
    });
    if (rpcError) {
      setError(rpcError.message);
      return false;
    }
    setSaved(true);
    return true;
  }

  async function onSave() {
    setBusy("save");
    setError(null);
    await save();
    setBusy(null);
  }

  async function onOpen() {
    setBusy("open");
    setError(null);
    if (!(await save())) {
      setBusy(null);
      return;
    }
    const opensUntil = mode === "self" ? new Date(closesAt).toISOString() : null;
    const { error: rpcError } = await supabase.rpc("open_live_game", {
      p_game_id: gameId,
      p_mode: mode,
      p_opens_until: opensUntil,
    });
    if (rpcError) {
      setError(rpcError.message);
      setBusy(null);
      return;
    }
    router.push(`/live/${gameId}/host`);
  }

  return (
    <div className={styles.page}>
      <Link href="/live" className={styles.back}>
        ← Live quiz
      </Link>
      <header className={styles.head}>
        <label className={styles.titleField}>
          <span className="sr-only">Game title</span>
          <input
            className={styles.titleInput}
            value={title}
            maxLength={120}
            onChange={(e) => {
              setTitle(e.target.value);
              setSaved(false);
            }}
          />
        </label>
        <p className={styles.sub}>
          Check each question. Tick the right answer, fix anything the draft got wrong, and set how long players get.
        </p>
      </header>

      <ol className={styles.editList}>
        {questions.map((q, i) => (
          <li key={i} id={`q-${i}`} className={styles.editCard}>
            <div className={styles.editHead}>
              <span className={styles.qNumber}>Question {i + 1}</span>
              <label className={styles.timeSelect}>
                <Clock size={14} aria-hidden />
                <span className="sr-only">Time limit</span>
                <select value={q.time_limit} onChange={(e) => update(i, { time_limit: Number(e.target.value) })}>
                  {TIME_LIMITS.map((t) => (
                    <option key={t} value={t}>
                      {t} s
                    </option>
                  ))}
                </select>
              </label>
              <div className={styles.iconRow}>
                <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Move down"
                  disabled={i === questions.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete question ${i + 1}`} onClick={() => remove(i)}>
                  <Trash2 />
                </Button>
              </div>
            </div>

            <label className={styles.field}>
              <span className="sr-only">Question {i + 1}</span>
              <textarea
                className={styles.textarea}
                rows={2}
                maxLength={1000}
                placeholder="Question"
                value={q.prompt}
                onChange={(e) => update(i, { prompt: e.target.value })}
              />
            </label>
            {/\\\(|\\\[|\$/.test(q.prompt) && (
              <div className={styles.preview}>
                <InlineMath text={q.prompt} />
              </div>
            )}

            <div className={styles.choiceGrid} role="radiogroup" aria-label={`Correct answer for question ${i + 1}`}>
              {q.choices.map((c, k) => (
                <div key={k} className={styles.choiceEdit} data-answer={k} data-correct={q.correct === k}>
                  <label className={styles.correctToggle}>
                    <input
                      type="radio"
                      name={`correct-${i}`}
                      checked={q.correct === k}
                      onChange={() => update(i, { correct: k })}
                    />
                    <span className={styles.answerMark} data-answer={k}>
                      <AnswerShape index={k} size={16} />
                      {ANSWER_LETTERS[k]}
                    </span>
                    <span className="sr-only">Mark {ANSWER_LETTERS[k]} correct</span>
                  </label>
                  <input
                    className={styles.input}
                    value={c}
                    maxLength={300}
                    placeholder={k < 2 ? `Choice ${ANSWER_LETTERS[k]}` : `Choice ${ANSWER_LETTERS[k]} (optional)`}
                    onChange={(e) => setChoice(i, k, e.target.value)}
                  />
                </div>
              ))}
            </div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Explanation shown after the answer</span>
              <input
                className={styles.input}
                value={q.explanation}
                maxLength={500}
                onChange={(e) => update(i, { explanation: e.target.value })}
              />
            </label>
            {citationLabel(q.citation) && <p className={styles.citation}>Source: {citationLabel(q.citation)}</p>}
          </li>
        ))}
      </ol>

      <Button
        variant="outline"
        onClick={() => {
          setSaved(false);
          setQuestions((qs) => [...qs, blank()]);
        }}
        disabled={questions.length >= 50}
      >
        <Plus /> Add a question
      </Button>

      <section className={styles.card} aria-labelledby="how">
        <h2 id="how" className={styles.h2}>
          How to play
        </h2>
        <div className={styles.modeGrid} role="radiogroup" aria-label="Game mode">
          <label className={styles.modeOption} data-checked={mode === "live"}>
            <input type="radio" name="mode" checked={mode === "live"} onChange={() => setMode("live")} />
            <strong>Live</strong>
            <span>You run it from the projector. Everyone answers the same question at once, with a leaderboard after each.</span>
          </label>
          <label className={styles.modeOption} data-checked={mode === "self"}>
            <input type="radio" name="mode" checked={mode === "self"} onChange={() => setMode("self")} />
            <strong>Self-paced</strong>
            <span>Players go through the questions on their own, any time before it closes. Good for homework.</span>
          </label>
        </div>
        {mode === "self" && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Open until</span>
            <input
              type="datetime-local"
              className={styles.input}
              value={closesAt}
              min={localInput(new Date())}
              onChange={(e) => setClosesAt(e.target.value)}
            />
          </label>
        )}

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <Button size="lg" onClick={onOpen} disabled={busy !== null}>
            <Radio />
            {busy === "open" ? "Opening…" : mode === "live" ? "Open the lobby" : "Open the quiz"}
          </Button>
          <Button variant="outline" size="lg" onClick={onSave} disabled={busy !== null}>
            {busy === "save" ? "Saving…" : saved ? "Saved" : "Save draft"}
          </Button>
          <span className={styles.hint}>
            {questions.length} {questions.length === 1 ? "question" : "questions"}. Questions lock once the game opens.
          </span>
        </div>
      </section>
    </div>
  );
}
