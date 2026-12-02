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
  type JoinPolicy,
  type LiveMode,
  type LiveQuestionDraft,
} from "@/lib/live/types";

export interface GameSettings {
  join_policy: JoinPolicy;
  roster: string[];
  shuffle: boolean;
  auto_advance: number | null;
}

export const AUTO_ADVANCE_OPTIONS = [null, 5, 10, 15, 30] as const;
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
  initialSettings,
}: {
  gameId: string;
  initialTitle: string;
  initialQuestions: LiveQuestionDraft[];
  initialSettings: GameSettings;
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
  const [settings, setSettings] = useState<GameSettings>(initialSettings);
  const [rosterText, setRosterText] = useState(initialSettings.roster.join("\n"));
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
    const roster = [...new Set(rosterText.split(/[\n,;]+/).map((n) => n.trim().slice(0, 20)).filter(Boolean))].slice(0, 300);
    if (settings.join_policy === "roster" && roster.length === 0) {
      setError("Add the names on your class list, one per line.");
      return false;
    }
    const { error: settingsError } = await supabase
      .from("live_games")
      .update({
        join_policy: settings.join_policy,
        roster: roster.length ? roster : null,
        shuffle: settings.shuffle,
        auto_advance: settings.auto_advance,
      })
      .eq("id", gameId);
    if (settingsError) {
      setError(settingsError.message);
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

            {q.citation?.checkAnswer && (
              <p className={styles.checkFlag}>The file didn&apos;t mark an answer, so AI picked one. Check it.</p>
            )}
            <div className={styles.choiceGrid} role="radiogroup" aria-label={`Correct answer for question ${i + 1}`}>
              {q.choices.map((c, k) => (
                <div key={k} className={styles.choiceEdit} data-answer={k} data-correct={q.correct === k}>
                  <label className={styles.correctToggle}>
                    <input
                      type="radio"
                      name={`correct-${i}`}
                      checked={q.correct === k}
                      onChange={() =>
                        update(i, { correct: k, citation: q.citation?.checkAnswer ? null : q.citation })
                      }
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
        <fieldset className={styles.field}>
          <legend className={styles.fieldLabel}>Who can join</legend>
          <div className={styles.modeGrid} role="radiogroup" aria-label="Who can join">
            {(
              [
                ["anyone", "Anyone with the PIN", "Guests pick a nickname. No account needed."],
                ["accounts", "LoreBook accounts only", "Players must sign in. Their scores stay with their account."],
                ["roster", "My class list", "Players pick their own name from your list. No made-up names."],
              ] as const
            ).map(([id, name, hint]) => (
              <label key={id} className={styles.modeOption} data-checked={settings.join_policy === id}>
                <input
                  type="radio"
                  name="join"
                  checked={settings.join_policy === id}
                  onChange={() => {
                    setSaved(false);
                    setSettings((s) => ({ ...s, join_policy: id }));
                  }}
                />
                <strong>{name}</strong>
                <span>{hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {settings.join_policy === "roster" && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Class list (one name per line)</span>
            <textarea
              className={styles.textarea}
              style={{ fontWeight: 400, fontSize: "0.9375rem" }}
              rows={6}
              value={rosterText}
              placeholder={"Aarav Shah\nDiya Nair\nKabir Rao"}
              onChange={(e) => {
                setSaved(false);
                setRosterText(e.target.value);
              }}
            />
            <span className={styles.hint}>Paste a column from your register. Names over 20 characters are cut.</span>
          </label>
        )}
        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            checked={settings.shuffle}
            onChange={(e) => {
              setSaved(false);
              setSettings((s) => ({ ...s, shuffle: e.target.checked }));
            }}
          />
          <span>
            <strong>Shuffle answers on each phone</strong>
            <small>
              Every player sees the choices in a different order (and, self-paced, the questions too), so a
              neighbour&apos;s screen doesn&apos;t give the answer away. The projector then shows only the question.
            </small>
          </span>
        </label>
        {mode === "live" && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>After each answer is shown</span>
            <select
              className={styles.select}
              value={settings.auto_advance ?? ""}
              onChange={(e) => {
                setSaved(false);
                setSettings((s) => ({ ...s, auto_advance: e.target.value ? Number(e.target.value) : null }));
              }}
            >
              {AUTO_ADVANCE_OPTIONS.map((n) => (
                <option key={n ?? "manual"} value={n ?? ""}>
                  {n === null ? "Wait for me to press Next" : `Go to the next question after ${n} seconds`}
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === "self" && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Open until</span>
            <input
              type="datetime-local"
              className={styles.input}
              value={closesAt}
              min={localInput(new Date())}
              max={localInput(new Date(Date.now() + 14 * 24 * 3600 * 1000))}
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
