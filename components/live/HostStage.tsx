"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Maximize2,
  Pause,
  Play,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
  X,
  Users,
  Trophy,
  ChevronRight,
  Lock,
  LockOpen,
  Sparkles,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { InlineMath } from "@/components/study/SimpleMarkdown";
import { AnswerShape, ANSWER_LETTERS } from "./AnswerShape";
import { QrCode } from "./QrCode";
import {
  citationLabel,
  type LiveAnswerRow,
  type LiveCitation,
  type LiveGameRow,
  type LivePlayerRow,
} from "@/lib/live/types";
import {
  isLiveMuted,
  playJoin,
  playLobbyLoop,
  playPodium,
  playQuestionLoop,
  playReveal,
  playTick,
  setLiveMuted,
  stopLoop,
} from "@/lib/live/sounds";
import { PodiumShare } from "@/components/social/PodiumShare";
import styles from "./live.module.css";

export interface HostQuestion {
  idx: number;
  prompt: string;
  choices: string[];
  correct: number;
  explanation: string;
  citation: LiveCitation | null;
  time_limit: number;
  /** Added in migration 0030; missing before it runs. */
  ai_explanation?: string | null;
}

type Action = "start" | "reveal" | "next" | "skip" | "pause" | "resume" | "end";

export function HostStage({
  initialGame,
  questions,
  initialPlayers,
  initialAnswers,
  renderedAt,
}: {
  initialGame: LiveGameRow;
  questions: HostQuestion[];
  initialPlayers: LivePlayerRow[];
  initialAnswers: LiveAnswerRow[];
  renderedAt: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [game, setGame] = useState(initialGame);
  const [players, setPlayers] = useState<LivePlayerRow[]>(initialPlayers);
  const [answers, setAnswers] = useState<LiveAnswerRow[]>(initialAnswers);
  const [offset, setOffset] = useState(() => new Date(renderedAt).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBoard, setShowBoard] = useState(false);
  const [origin, setOrigin] = useState("");
  const [aiText, setAiText] = useState<Record<number, string>>(() =>
    Object.fromEntries(questions.filter((x) => x.ai_explanation).map((x) => [x.idx, x.ai_explanation as string])),
  );
  const [explaining, setExplaining] = useState(false);
  const [autoOff, setAutoOff] = useState(false);
  const [revealedAt, setRevealedAt] = useState<number | null>(null);
  const autoRevealed = useRef<number>(-1);
  const lastTick = useRef<number>(-1);

  const gameRef = useRef(game);
  gameRef.current = game;

  useEffect(() => {
    setOrigin(window.location.origin);
    setMuted(isLiveMuted());
  }, []);

  const active = useMemo(() => players.filter((p) => !p.kicked), [players]);
  const ranked = useMemo(() => [...active].sort((a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname)), [active]);
  const q = game.current_index >= 0 ? questions[game.current_index] : undefined;
  const currentAnswers = useMemo(() => answers.filter((a) => a.idx === game.current_index), [answers, game.current_index]);

  // ---- realtime: players and answers (host-only rows under RLS)
  useEffect(() => {
    const channel = supabase
      .channel(`live-host-${game.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_players", filter: `game_id=eq.${game.id}` },
        (payload) => {
          if (payload.eventType === "DELETE") return;
          const row = payload.new as LivePlayerRow;
          setPlayers((ps) => {
            const i = ps.findIndex((p) => p.id === row.id);
            if (i === -1) {
              if (gameRef.current.status === "lobby") playJoin();
              return [...ps, row];
            }
            const next = [...ps];
            next[i] = row;
            return next;
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "live_answers", filter: `game_id=eq.${game.id}` },
        (payload) => {
          const row = payload.new as LiveAnswerRow;
          setAnswers((as) => (as.some((a) => a.id === row.id) ? as : [...as, row]));
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, game.id]);

  // Fallback refresh in case a realtime message is missed.
  const refresh = useCallback(async () => {
    const g = gameRef.current;
    const [{ data: ps }, { data: as }] = await Promise.all([
      supabase.from("live_players").select("*").eq("game_id", g.id).order("joined_at"),
      g.mode === "live" && g.current_index >= 0
        ? supabase.from("live_answers").select("*").eq("game_id", g.id).eq("idx", g.current_index)
        : Promise.resolve({ data: null }),
    ]);
    if (ps) setPlayers(ps as LivePlayerRow[]);
    if (as) setAnswers(as as LiveAnswerRow[]);
  }, [supabase]);

  useEffect(() => {
    if (game.status === "finished") return;
    const t = window.setInterval(refresh, game.mode === "self" ? 5000 : 4000);
    return () => window.clearInterval(t);
  }, [refresh, game.status, game.mode]);

  // ---- clock
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);

  const serverNow = now + offset;
  const limitMs = (q?.time_limit ?? 20) * 1000;
  const startedMs = game.question_started_at ? new Date(game.question_started_at).getTime() : serverNow;
  const pausedMs = game.paused_at ? new Date(game.paused_at).getTime() : null;
  const remainingMs =
    game.status === "question" ? Math.max(0, limitMs - ((pausedMs ?? serverNow) - startedMs)) : 0;
  const remainingS = Math.ceil(remainingMs / 1000);

  const act = useCallback(
    async (action: Action) => {
      setBusy(true);
      setError(null);
      const { data, error: rpcError } = await supabase.rpc("advance_live_game", {
        p_game_id: gameRef.current.id,
        p_action: action,
      });
      setBusy(false);
      if (rpcError) {
        setError(rpcError.message);
        return;
      }
      const row = data as LiveGameRow & { server_now: string };
      setOffset(new Date(row.server_now).getTime() - Date.now());
      if (row.current_index !== gameRef.current.current_index) setAnswers([]);
      setShowBoard(false);
      setGame(row);
      if (action === "reveal" || action === "skip" || action === "next" || action === "end") void refresh();
    },
    [supabase, refresh],
  );

  // ---- auto reveal: time up, or everyone answered
  useEffect(() => {
    if (game.mode !== "live" || game.status !== "question" || game.paused_at || busy) return;
    if (autoRevealed.current === game.current_index) return;
    const everyone = active.length > 0 && currentAnswers.length >= active.length;
    if (remainingMs <= 0 || everyone) {
      autoRevealed.current = game.current_index;
      const idx = game.current_index;
      // Not cleared on re-render: the guard above stops a second schedule.
      window.setTimeout(() => {
        const g = gameRef.current;
        if (g.status === "question" && g.current_index === idx && !g.paused_at) void act("reveal");
      }, everyone && remainingMs > 0 ? 700 : 0);
    }
  }, [game, remainingMs, active.length, currentAnswers.length, busy, act]);

  // ---- sounds follow the game state
  useEffect(() => {
    if (muted) {
      stopLoop();
      return;
    }
    if (game.mode !== "live") return;
    if (game.status === "lobby") playLobbyLoop();
    else if (game.status === "question" && !game.paused_at) playQuestionLoop();
    else if (game.status === "question" && game.paused_at) stopLoop();
    else if (game.status === "reveal") playReveal();
    else if (game.status === "finished") playPodium();
    return () => stopLoop();
  }, [game.status, game.current_index, game.paused_at, game.mode, muted]);

  useEffect(() => {
    if (muted || game.status !== "question" || game.paused_at) return;
    if (remainingS <= 5 && remainingS > 0 && lastTick.current !== remainingS) {
      lastTick.current = remainingS;
      playTick(remainingS === 1);
    }
  }, [remainingS, muted, game.status, game.paused_at]);

  // ---- auto-next after a reveal
  useEffect(() => {
    if (game.status === "reveal") {
      setRevealedAt(Date.now());
      setAutoOff(false);
    } else setRevealedAt(null);
  }, [game.status, game.current_index]);

  const autoLeft =
    game.mode === "live" && game.status === "reveal" && game.auto_advance && revealedAt && !autoOff && !explaining
      ? Math.max(0, Math.ceil((revealedAt + game.auto_advance * 1000 - now) / 1000))
      : null;

  useEffect(() => {
    if (autoLeft === 0 && !busy) void act("next");
  }, [autoLeft, busy, act]);

  async function explain() {
    if (!q || aiText[q.idx]) return;
    setExplaining(true);
    setAutoOff(true);
    setError(null);
    try {
      const res = await fetch("/api/live/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: game.id, idx: q.idx }),
      });
      const json = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok || !json?.text) throw new Error(json?.error ?? "Couldn't explain that one.");
      setAiText((m) => ({ ...m, [q.idx]: json.text! }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't explain that one.");
    } finally {
      setExplaining(false);
    }
  }

  async function toggleLock() {
    const next = !game.join_locked;
    const { error: lockError } = await supabase.from("live_games").update({ join_locked: next }).eq("id", game.id);
    if (lockError) setError(lockError.message);
    else setGame((g) => ({ ...g, join_locked: next }));
  }

  function toggleMute() {
    const next = !muted;
    setLiveMuted(next);
    setMuted(next);
  }

  async function kick(p: LivePlayerRow) {
    if (!window.confirm(`Remove ${p.nickname} from the game?`)) return;
    const { error: kickError } = await supabase.from("live_players").update({ kicked: true }).eq("id", p.id);
    if (kickError) setError(kickError.message);
    else setPlayers((ps) => ps.map((x) => (x.id === p.id ? { ...x, kicked: true } : x)));
  }

  function fullscreen() {
    const el = document.documentElement;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }

  const joinHost = origin.replace(/^https?:\/\//, "");
  const joinUrl = `${origin}/play?pin=${game.pin ?? ""}`;

  const toolbar = (
    <div className={styles.stageBar}>
      <Link href="/live" className={styles.stageExit}>
        ← Exit
      </Link>
      <span className={styles.stageTitle}>{game.title}</span>
      <span className={styles.stageCount}>
        <Users size={16} aria-hidden /> {active.length}
      </span>
      <Button variant="ghost" size="icon" onClick={toggleMute} aria-label={muted ? "Turn sound on" : "Mute"}>
        {muted ? <VolumeX /> : <Volume2 />}
      </Button>
      <Button variant="ghost" size="icon" onClick={fullscreen} aria-label="Full screen">
        <Maximize2 />
      </Button>
    </div>
  );

  const pinBlock = (
    <div className={styles.pinBlock}>
      <div className={styles.pinText}>
        <span className={styles.pinLabel}>
          Go to <strong>{joinHost}/play</strong> and enter
        </span>
        <span className={styles.pin} aria-label={`PIN ${game.pin?.split("").join(" ")}`}>
          {game.pin?.slice(0, 3)} {game.pin?.slice(3)}
        </span>
      </div>
      {origin && <QrCode value={joinUrl} size={180} className={styles.qr} />}
    </div>
  );

  // ================================================================ self-paced
  if (game.mode === "self") {
    const total = questions.length;
    const open = game.status !== "finished" && (!game.opens_until || new Date(game.opens_until).getTime() > serverNow);
    return (
      <div className={styles.stage}>
        {toolbar}
        <div className={styles.stageBody}>
          {open ? pinBlock : <p className={styles.stageNote}>This quiz is closed.</p>}
          {game.opens_until && open && (
            <p className={styles.stageNote}>
              Open until{" "}
              {new Date(game.opens_until).toLocaleString(undefined, {
                weekday: "short",
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              })}
            </p>
          )}
          <div className={styles.selfBoard}>
            <h2 className={styles.h2}>Players ({active.length})</h2>
            {ranked.length === 0 ? (
              <p className={styles.stageNote}>Nobody has joined yet.</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Name</th>
                    <th scope="col">Progress</th>
                    <th scope="col">Correct</th>
                    <th scope="col">Score</th>
                    <th scope="col">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((p, i) => (
                    <tr key={p.id}>
                      <td>{i + 1}</td>
                      <td>{p.nickname}</td>
                      <td>
                        {Math.min(p.self_index, total)}/{total}
                      </td>
                      <td>{p.correct_count}</td>
                      <td>{p.score.toLocaleString()}</td>
                      <td>
                        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.nickname}`} onClick={() => kick(p)}>
                          <X />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.actions}>
            {game.status !== "finished" && (
              <Button variant="outline" onClick={() => window.confirm("Close the quiz now?") && act("end")} disabled={busy}>
                <Square /> Close now
              </Button>
            )}
            <Link href={`/live/${game.id}/results`} className={styles.primaryLink}>
              Marks
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ================================================================ live
  const counts = [0, 0, 0, 0];
  for (const a of currentAnswers) if (a.choice !== null && a.choice >= 0 && a.choice < 4) counts[a.choice]++;
  const maxCount = Math.max(1, ...counts);
  const isLast = game.current_index >= questions.length - 1;

  return (
    <div className={styles.stage} data-status={game.status}>
      {toolbar}

      {game.status === "lobby" && (
        <div className={styles.stageBody}>
          {pinBlock}
          <div className={styles.lobbyPlayers} aria-live="polite">
            {active.length === 0 ? (
              <p className={styles.stageNote}>Waiting for players…</p>
            ) : (
              <ul className={styles.nameCloud}>
                {active.map((p) => (
                  <li key={p.id}>
                    <button type="button" className={styles.nameChip} onClick={() => kick(p)} title="Remove player">
                      {p.nickname}
                      <X size={14} aria-hidden />
                      <span className="sr-only">Remove {p.nickname}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <p className={styles.lobbySettings}>
            <span>
              {game.join_policy === "accounts"
                ? "LoreBook accounts only"
                : game.join_policy === "roster"
                  ? `Class list (${game.roster?.length ?? 0} names)`
                  : "Anyone with the PIN"}
            </span>
            {game.shuffle && <span>Answers shuffled on each phone</span>}
            {game.auto_advance && <span>Auto-next after {game.auto_advance}s</span>}
            {game.expires_at && (
              <span>
                Open until{" "}
                {new Date(game.expires_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
              </span>
            )}
          </p>
          <div className={styles.stageControls}>
            <Button variant="outline" size="lg" onClick={toggleLock}>
              {game.join_locked ? <LockOpen /> : <Lock />} {game.join_locked ? "Let people join" : "Stop new joins"}
            </Button>
            <Button size="lg" className={styles.bigButton} onClick={() => act("start")} disabled={busy || active.length === 0}>
              <Play /> Start ({questions.length} questions)
            </Button>
          </div>
        </div>
      )}

      {(game.status === "question" || game.status === "reveal") && q && (
        <div className={styles.stageBody}>
          <div className={styles.qMeta}>
            <span>
              Question {game.current_index + 1} of {questions.length}
            </span>
            {game.status === "question" && (
              <span className={styles.answeredCount}>
                {currentAnswers.length}/{active.length} answered
              </span>
            )}
          </div>
          <h1 className={styles.stagePrompt}>
            <InlineMath text={q.prompt} />
          </h1>

          {game.status === "question" && (
            <div className={styles.timerWrap}>
              <div
                className={styles.timer}
                data-low={remainingS <= 5}
                style={{ "--p": `${(remainingMs / limitMs) * 100}%` } as React.CSSProperties}
                role="timer"
                aria-label={`${remainingS} seconds left`}
              >
                {game.paused_at ? "II" : remainingS}
              </div>
            </div>
          )}

          {game.status === "reveal" && showBoard ? (
            <Leaderboard players={ranked.slice(0, 5)} />
          ) : game.status === "question" && game.shuffle ? (
            <p className={styles.stageNote}>Answers are on your phones, in a different order for everyone.</p>
          ) : (
            <ul className={styles.stageChoices}>
              {q.choices.map((c, k) => (
                <li
                  key={k}
                  className={styles.stageChoice}
                  data-answer={k}
                  data-dim={game.status === "reveal" && k !== q.correct}
                  data-correct={game.status === "reveal" && k === q.correct}
                >
                  <span className={styles.stageChoiceMark}>
                    <AnswerShape index={k} size={30} />
                    <span>{ANSWER_LETTERS[k]}</span>
                  </span>
                  <span className={styles.stageChoiceText}>
                    <InlineMath text={c} />
                  </span>
                  {game.status === "reveal" && (
                    <span className={styles.distribution}>
                      <span className={styles.distBar} style={{ width: `${(counts[k] / maxCount) * 100}%` }} />
                      <span className={styles.distCount}>{counts[k]}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {game.status === "reveal" && !showBoard && aiText[q.idx] && (
            <div className={styles.aiExplain}>
              <InlineMath text={aiText[q.idx]} />
            </div>
          )}

          {game.status === "reveal" && !showBoard && !aiText[q.idx] && (q.explanation || q.citation) && (
            <div className={styles.explain}>
              {q.explanation && <InlineMath text={q.explanation} />}
              {citationLabel(q.citation) && <span className={styles.citation}>Source: {citationLabel(q.citation)}</span>}
            </div>
          )}

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.stageControls}>
            {game.status === "question" ? (
              <>
                <Button size="lg" onClick={() => act("reveal")} disabled={busy}>
                  Reveal answer
                </Button>
                <Button variant="outline" size="lg" onClick={() => act(game.paused_at ? "resume" : "pause")} disabled={busy}>
                  {game.paused_at ? <Play /> : <Pause />} {game.paused_at ? "Resume" : "Pause"}
                </Button>
                <Button variant="outline" size="lg" onClick={() => act("skip")} disabled={busy}>
                  <SkipForward /> Skip
                </Button>
              </>
            ) : (
              <>
                {!showBoard && !aiText[q.idx] && (
                  <Button variant="outline" size="lg" onClick={explain} disabled={explaining}>
                    <Sparkles /> {explaining ? "Explaining…" : "Explain with AI"}
                  </Button>
                )}
                {!showBoard && (
                  <Button variant="outline" size="lg" onClick={() => setShowBoard(true)}>
                    <Trophy /> Leaderboard
                  </Button>
                )}
                {autoLeft !== null && (
                  <span className={styles.autoNext}>
                    Next in {autoLeft}s{" "}
                    <Button variant="ghost" size="sm" onClick={() => setAutoOff(true)}>
                      Stay here
                    </Button>
                  </span>
                )}
                <Button size="lg" className={styles.bigButton} onClick={() => act("next")} disabled={busy}>
                  {isLast ? "Podium" : "Next question"} <ChevronRight />
                </Button>
              </>
            )}
            <Button variant="ghost" size="lg" onClick={() => window.confirm("End the game for everyone?") && act("end")} disabled={busy}>
              <Square /> End
            </Button>
          </div>
        </div>
      )}

      {game.status === "finished" && (
        <div className={styles.stageBody}>
          <h1 className={styles.stagePrompt}>Podium</h1>
          <Podium players={ranked.slice(0, 3)} />
          {ranked.length > 3 && <Leaderboard players={ranked.slice(3, 8)} startRank={4} />}
          <div className={styles.stageControls}>
            <Link href={`/live/${game.id}/results`} className={styles.primaryLink}>
              Download marks
            </Link>
            <PodiumShare gameId={game.id} className={styles.secondaryLink} />
            <Link href="/live" className={styles.secondaryLink}>
              Back to Live quiz
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Leaderboard({ players, startRank = 1 }: { players: LivePlayerRow[]; startRank?: number }) {
  if (players.length === 0) return <p className={styles.stageNote}>No scores yet.</p>;
  return (
    <ol className={styles.board} start={startRank}>
      {players.map((p, i) => (
        <li key={p.id} className={styles.boardRow}>
          <span className={styles.boardRank}>{startRank + i}</span>
          <span className={styles.boardName}>{p.nickname}</span>
          {p.streak >= 2 && <span className={styles.streak}>{p.streak} in a row</span>}
          <span className={styles.boardScore}>{p.score.toLocaleString()}</span>
        </li>
      ))}
    </ol>
  );
}

function Podium({ players }: { players: LivePlayerRow[] }) {
  if (players.length === 0) return <p className={styles.stageNote}>Nobody played.</p>;
  // Second, first, third, as on a real podium.
  const order = [players[1], players[0], players[2]];
  const place = [2, 1, 3];
  return (
    <ol className={styles.podium}>
      {order.map((p, i) =>
        p ? (
          <li key={p.id} className={styles.podiumStep} data-place={place[i]}>
            <span className={styles.podiumName}>{p.nickname}</span>
            <span className={styles.podiumScore}>{p.score.toLocaleString()}</span>
            <span className={styles.podiumBlock}>{place[i]}</span>
          </li>
        ) : (
          <li key={`empty-${i}`} className={styles.podiumStep} data-place={place[i]} aria-hidden />
        ),
      )}
    </ol>
  );
}
