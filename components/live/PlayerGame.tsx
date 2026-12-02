"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, X as XIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { InlineMath } from "@/components/study/SimpleMarkdown";
import { AnswerShape, ANSWER_LETTERS } from "./AnswerShape";
import { BrandMark } from "./BrandMark";
import { SaveScore } from "./SaveScore";
import { PodiumShare } from "@/components/social/PodiumShare";
import { citationLabel, type PlayerState, type SelfAnswerResult } from "@/lib/live/types";
import styles from "./play.module.css";

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function PlayerGame({ gameId }: { gameId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [state, setState] = useState<PlayerState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [picked, setPicked] = useState<{ idx: number; choice: number | null } | null>(null);
  const [feedback, setFeedback] = useState<SelfAnswerResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timedOut = useRef<number>(-1);

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc("get_live_state", { p_game_id: gameId });
    if (rpcError) {
      setLoadError(rpcError.message);
      return;
    }
    const s = data as PlayerState;
    setLoadError(null);
    if (s.server_now) setOffset(new Date(s.server_now).getTime() - Date.now());
    setState(s);
  }, [supabase, gameId]);

  useEffect(() => {
    void load();
  }, [load]);

  const mode = state?.game.mode;
  const finished = state?.game.status === "finished" || state?.game.closed === true;

  // The game row changes on every host action; reload the full state then.
  // Stops listening once the game is over, to save realtime connections.
  useEffect(() => {
    if (finished) return;
    const channel = supabase
      .channel(`live-play-${gameId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "live_games", filter: `id=eq.${gameId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, gameId, load, finished]);

  // Fallback poll for a missed realtime message (live mode only).
  useEffect(() => {
    if (mode !== "live" || finished) return;
    const t = window.setInterval(() => void load(), 6000);
    return () => window.clearInterval(t);
  }, [mode, finished, load]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);

  const q = state?.question ?? null;
  const serverNow = now + offset;
  const remainingMs = q ? Math.max(0, q.time_limit * 1000 - (serverNow - new Date(q.started_at).getTime())) : 0;
  const remainingS = Math.ceil(remainingMs / 1000);
  const answered = q ? q.answered || picked?.idx === q.idx : false;

  const submit = useCallback(
    async (choice: number | null) => {
      if (!state || !q || sending) return;
      setSending(true);
      setError(null);
      setPicked({ idx: q.idx, choice });
      const { data, error: rpcError } = await supabase.rpc("submit_live_answer", {
        p_game_id: gameId,
        p_choice: choice,
      });
      setSending(false);
      if (rpcError) {
        setError(rpcError.message);
        if (!/already answered/i.test(rpcError.message)) setPicked(null);
        void load();
        return;
      }
      if (state.game.mode === "self") setFeedback(data as SelfAnswerResult);
    },
    [state, q, sending, supabase, gameId, load],
  );

  // Self-paced: running out of time sends a blank answer.
  useEffect(() => {
    if (state?.game.mode !== "self" || !q || answered || feedback || sending) return;
    if (remainingMs <= 0 && timedOut.current !== q.idx) {
      timedOut.current = q.idx;
      void submit(null);
    }
  }, [state, q, answered, feedback, sending, remainingMs, submit]);

  async function nextSelf() {
    setFeedback(null);
    setPicked(null);
    await load();
  }

  // ---------------------------------------------------------------- render
  if (loadError) {
    return (
      <main className={styles.screen}>
        <div className={styles.panel}>
          <BrandMark />
          <p className={styles.big}>{/not in this game/i.test(loadError) ? "You're not in this game." : loadError}</p>
          <Link href="/play" className={styles.joinButton}>
            Join with a PIN
          </Link>
        </div>
      </main>
    );
  }
  if (!state) {
    return (
      <main className={styles.screen}>
        <p className={styles.waiting}>Loading…</p>
      </main>
    );
  }
  if (state.kicked) {
    return (
      <main className={styles.screen}>
        <div className={styles.panel}>
          <BrandMark />
          <p className={styles.big}>The host removed you from this game.</p>
        </div>
      </main>
    );
  }

  const { game, me } = state;
  const header = (
    <header className={styles.playerBar}>
      <span className={styles.playerName}>{me.nickname}</span>
      {q && game.status !== "finished" && (
        <span className={styles.qCount}>
          {(q.position ?? q.idx) + 1}/{game.question_count}
        </span>
      )}
      <span className={styles.playerScore}>{me.score.toLocaleString()}</span>
    </header>
  );

  const doneSelf = game.mode === "self" && !feedback && (!q || game.closed);
  if (game.status === "finished" || doneSelf) {
    return (
      <main className={styles.screen}>
        {header}
        <div className={styles.panel}>
          <p className={styles.kicker}>{game.title}</p>
          <p className={styles.huge}>{ordinal(me.rank)}</p>
          <p className={styles.big}>
            {me.score.toLocaleString()} points · {me.correct_count}/{game.question_count} correct
          </p>
          {game.mode === "self" && game.status !== "finished" && !game.closed && (
            <p className={styles.fine}>Others are still playing, so your place may change.</p>
          )}
          {state.top && state.top.length > 0 && (
            <ol className={styles.miniBoard}>
              {state.top.map((t, i) => (
                <li key={`${t.nickname}-${i}`} data-me={t.nickname === me.nickname}>
                  <span>{i + 1}</span>
                  <span>{t.nickname}</span>
                  <span>{t.score.toLocaleString()}</span>
                </li>
              ))}
            </ol>
          )}
          {game.status === "finished" && <PodiumShare gameId={gameId} />}
          <SaveScore />
        </div>
      </main>
    );
  }

  if (game.mode === "live" && game.status === "lobby") {
    return (
      <main className={styles.screen}>
        {header}
        <div className={styles.panel}>
          <p className={styles.huge}>You&apos;re in!</p>
          <p className={styles.big}>See your nickname on the screen?</p>
          <p className={styles.waiting}>Waiting for the host to start…</p>
        </div>
      </main>
    );
  }

  // Live reveal
  if (game.mode === "live" && game.status === "reveal" && state.reveal) {
    const r = state.reveal;
    const noAnswer = r.my_choice === null && !q?.answered;
    return (
      <main className={styles.screen} data-result={r.my_correct ? "right" : "wrong"}>
        {header}
        <div className={styles.panel}>
          <p className={styles.resultIcon} aria-hidden>
            {r.my_correct ? <Check size={56} /> : <XIcon size={56} />}
          </p>
          <p className={styles.huge}>{r.my_correct ? "Correct" : noAnswer ? "Too slow" : "Not quite"}</p>
          {r.my_correct && <p className={styles.big}>+{r.my_points.toLocaleString()} points</p>}
          {me.streak >= 2 && <p className={styles.streak}>{me.streak} in a row</p>}
          {!r.my_correct && q && (
            <p className={styles.answerLine}>
              Answer: <AnswerShape index={r.correct_index} size={16} /> {ANSWER_LETTERS[r.correct_index]}.{" "}
              <InlineMath text={q.choices[r.correct_index]} />
            </p>
          )}
          {(r.ai_explanation || r.explanation) && (
            <div className={styles.explain}>
              <InlineMath text={r.ai_explanation || r.explanation} />
              {citationLabel(r.citation) && <span className={styles.fine}>Source: {citationLabel(r.citation)}</span>}
            </div>
          )}
          <p className={styles.rank}>
            You&apos;re {ordinal(me.rank)} of {me.players}
          </p>
        </div>
      </main>
    );
  }

  // Self-paced feedback after an answer
  if (feedback) {
    return (
      <main className={styles.screen} data-result={feedback.correct ? "right" : "wrong"}>
        {header}
        <div className={styles.panel}>
          <p className={styles.resultIcon} aria-hidden>
            {feedback.correct ? <Check size={56} /> : <XIcon size={56} />}
          </p>
          <p className={styles.huge}>{feedback.correct ? "Correct" : feedback.choice === null ? "Time's up" : "Not quite"}</p>
          {feedback.correct && <p className={styles.big}>+{feedback.points.toLocaleString()} points</p>}
          {feedback.streak >= 2 && <p className={styles.streak}>{feedback.streak} in a row</p>}
          {!feedback.correct && q && (
            <p className={styles.answerLine}>
              Answer: <AnswerShape index={feedback.correct_index} size={16} /> {ANSWER_LETTERS[feedback.correct_index]}.{" "}
              <InlineMath text={q.choices[feedback.correct_index]} />
            </p>
          )}
          {feedback.explanation && (
            <div className={styles.explain}>
              <InlineMath text={feedback.explanation} />
              {citationLabel(feedback.citation) && (
                <span className={styles.fine}>Source: {citationLabel(feedback.citation)}</span>
              )}
            </div>
          )}
          <button type="button" className={styles.joinButton} onClick={nextSelf} autoFocus>
            {(feedback.position ?? feedback.idx) + 1 >= game.question_count ? "See my score" : "Next question"}
          </button>
        </div>
      </main>
    );
  }

  if (!q) {
    return (
      <main className={styles.screen}>
        {header}
        <p className={styles.waiting}>Waiting for the next question…</p>
      </main>
    );
  }

  if (game.mode === "live" && game.paused) {
    return (
      <main className={styles.screen}>
        {header}
        <div className={styles.panel}>
          <p className={styles.huge}>Paused</p>
          <p className={styles.waiting}>The host paused the game.</p>
        </div>
      </main>
    );
  }

  if (answered) {
    const choice = picked?.idx === q.idx ? picked.choice : q.my_choice;
    return (
      <main className={styles.screen}>
        {header}
        <div className={styles.panel}>
          {choice !== null && choice !== undefined && (
            <span className={styles.lockedMark} data-answer={choice}>
              <AnswerShape index={choice} size={40} />
            </span>
          )}
          <p className={styles.huge}>{sending ? "Sending…" : "Answer in"}</p>
          <p className={styles.waiting}>Look at the screen for the answer.</p>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.screen}>
      {header}
      <div className={styles.questionWrap}>
        <div className={styles.timerLine} aria-hidden>
          <span style={{ width: `${(remainingMs / (q.time_limit * 1000)) * 100}%` }} data-low={remainingS <= 5} />
        </div>
        <p className={styles.timeLeft} role="timer" aria-live="off">
          {remainingS}s
        </p>
        <h1 className={styles.prompt}>
          <InlineMath text={q.prompt} />
        </h1>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {remainingMs <= 0 && game.mode === "live" ? (
          <p className={styles.big}>Time&apos;s up</p>
        ) : (
          <div className={styles.answerGrid} data-count={q.choices.length}>
            {q.choices.map((c, k) => (
              <button
                key={k}
                type="button"
                className={styles.answerButton}
                data-answer={k}
                onClick={() => submit(k)}
                disabled={sending}
              >
                <span className={styles.answerMark}>
                  <AnswerShape index={k} size={26} />
                  <span>{ANSWER_LETTERS[k]}</span>
                </span>
                <span className={styles.answerText}>
                  <InlineMath text={c} />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
