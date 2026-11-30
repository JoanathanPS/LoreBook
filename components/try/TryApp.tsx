"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { ArrowUp, Map as MapIcon, MessageSquare, Square, Target } from "lucide-react";
import type { Station } from "@/lib/study/line-map";
import type { Forecast } from "@/lib/study/forecast";
import type { DemoSample } from "@/lib/demo";
import { courseLineVar } from "@/lib/course-color";
import { BrandMark } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/app/ThemeToggle";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { LineMap } from "@/components/map/LineMap";
import { ForecastBoard } from "@/components/forecast/ForecastBoard";
import { loadingLines } from "@/components/chat/loading-lines";
import styles from "./TryApp.module.css";

type Tab = "ask" | "map" | "forecast";

interface Source {
  index: number;
  documentTitle: string;
  pageRef: number | null;
}

const text = (m: UIMessage) =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");

export function TryApp({
  courseId,
  courseName,
  sourceTitles,
  samples,
  stations,
  forecast,
  questionsLeft: initialLeft,
}: {
  courseId: string;
  courseName: string;
  sourceTitles: string[];
  samples: DemoSample[];
  stations: Station[];
  forecast: Forecast;
  questionsLeft: number;
}) {
  const [tab, setTab] = useState<Tab>("ask");
  const [input, setInput] = useState("");
  const [left, setLeft] = useState(initialLeft);
  const [blocked, setBlocked] = useState<string | null>(initialLeft <= 0 ? "That's your 2 free questions for today." : null);

  const [transport] = useState(
    () =>
      new DefaultChatTransport({
        api: "/api/demo/chat",
        fetch: async (url, init) => {
          const res = await fetch(url, init);
          if (res.status === 429 || res.status === 503) {
            const body = (await res.clone().json().catch(() => ({}))) as { error?: string };
            setBlocked(body.error ?? "Sign up free to keep going.");
            setLeft(0);
          }
          return res;
        },
      }),
  );
  const { messages, sendMessage, status, stop, error } = useChat({
    transport,
    onFinish: ({ message }) => {
      const meta = message.metadata as { questionsLeft?: number } | undefined;
      if (typeof meta?.questionsLeft === "number") {
        setLeft(meta.questionsLeft);
        if (meta.questionsLeft <= 0) setBlocked("That was your last free question for today.");
      }
    },
  });
  const pending = status === "submitted" || status === "streaming";
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, status]);

  function send(q: string) {
    const clean = q.trim();
    if (!clean || pending || left <= 0) return;
    sendMessage({ text: clean });
    setInput("");
  }

  const sampleTurns = samples.slice(0, 2);
  const suggestions = stations.slice(0, 3).map((s) => `What is ${s.name}?`);

  return (
    <div className={styles.app} style={{ "--line": courseLineVar(courseId) } as React.CSSProperties}>
      <header className={styles.top}>
        <Link href="/" className={styles.brand}>
          <BrandMark size={22} />
          <span>LoreBook</span>
        </Link>
        <span className={styles.badge}>Sample course · no sign-up</span>
        <span className={styles.spacer} />
        <ThemeToggle />
        <Link href="/login?mode=signup" className={styles.signup}>
          Sign up free
        </Link>
      </header>

      <div className={styles.body}>
        <aside className={styles.rail}>
          <p className={styles.label}>Course</p>
          <p className={styles.course}>
            <span className={styles.swatch} />
            {courseName}
          </p>
          <nav className={styles.tabs} aria-label="Demo sections">
            <button type="button" data-active={tab === "ask"} onClick={() => setTab("ask")}>
              <MessageSquare size={16} /> Ask
            </button>
            <button type="button" data-active={tab === "map"} onClick={() => setTab("map")}>
              <MapIcon size={16} /> Line map
            </button>
            <button type="button" data-active={tab === "forecast"} onClick={() => setTab("forecast")}>
              <Target size={16} /> Departures
            </button>
          </nav>
          <p className={styles.label}>Sources</p>
          <ul className={styles.sources}>
            {sourceTitles.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className={styles.credit}>
            Sample material: OpenStax <i>University Physics Volume 2</i>, CC BY 4.0.
          </p>
        </aside>

        <main className={styles.main}>
          {tab === "ask" && (
            <div className={styles.chat}>
              <div className={styles.scroll}>
                <ol className={styles.thread}>
                  {sampleTurns.map((s, i) => (
                    <Turn key={`s${i}`} question={s.question} answer={s.answer} sources={s.sources} />
                  ))}
                  {messages.map((m) =>
                    m.role === "user" ? (
                      <li key={m.id} className={styles.user}>
                        <div>{text(m)}</div>
                      </li>
                    ) : (
                      <li key={m.id} className={styles.bot}>
                        <span className={styles.station} data-live={status === "streaming"} />
                        <div className={styles.answer}>
                          <SimpleMarkdown text={text(m)} />
                          <SourceChips sources={(m.metadata as { sources?: Source[] } | undefined)?.sources ?? []} text={text(m)} />
                        </div>
                      </li>
                    ),
                  )}
                  {status === "submitted" && (
                    <li className={styles.bot}>
                      <span className={styles.station} data-live="true" />
                      <span className={styles.thinking}>{loadingLines(courseName)[1]}…</span>
                    </li>
                  )}
                </ol>
                <div ref={endRef} />
              </div>

              <div className={styles.dock}>
                {error && !blocked && <p className={styles.error}>Something went wrong. Try again.</p>}
                {blocked || left <= 0 ? (
                  <div className={styles.wall}>
                    <div>
                      <strong>{blocked ?? "That's your 2 free questions for today."}</strong>
                      <span>Sign up free to keep asking, and add your own slides, notes and recordings.</span>
                    </div>
                    <Link href="/login?mode=signup" className={styles.signup}>
                      Sign up free
                    </Link>
                  </div>
                ) : (
                  <>
                    {messages.length === 0 && (
                      <div className={styles.suggestions}>
                        {suggestions.map((q) => (
                          <button key={q} type="button" onClick={() => send(q)}>
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                    <form
                      className={styles.composer}
                      onSubmit={(e) => {
                        e.preventDefault();
                        send(input);
                      }}
                    >
                      <input
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={`Ask anything about ${courseName}`}
                        aria-label="Your question"
                        maxLength={500}
                      />
                      <span className={styles.left}>
                        {left} free {left === 1 ? "question" : "questions"} left
                      </span>
                      {pending ? (
                        <button type="button" className={styles.send} onClick={() => stop()} aria-label="Stop">
                          <Square size={13} fill="currentColor" />
                        </button>
                      ) : (
                        <button type="submit" className={styles.send} disabled={!input.trim()} aria-label="Send">
                          <ArrowUp size={18} strokeWidth={2.4} />
                        </button>
                      )}
                    </form>
                  </>
                )}
              </div>
            </div>
          )}

          {tab === "map" && (
            <LineMap courseId={courseId} courseName={courseName} stations={stations} readyDocs={sourceTitles.length} demo />
          )}
          {tab === "forecast" && (
            <ForecastBoard courseId={courseId} courseName={courseName} forecast={forecast} hasSources demo />
          )}
        </main>
      </div>
    </div>
  );
}

function Turn({ question, answer, sources }: DemoSample) {
  return (
    <>
      <li className={styles.user}>
        <div>{question}</div>
      </li>
      <li className={styles.bot}>
        <span className={styles.station} />
        <div className={styles.answer}>
          <SimpleMarkdown text={answer} />
          <SourceChips sources={sources} text={answer} />
        </div>
      </li>
    </>
  );
}

function SourceChips({ sources, text: body }: { sources: Source[]; text: string }) {
  const cited = new Set([...body.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  const used = sources.filter((s) => cited.has(s.index));
  if (!used.length) return null;
  return (
    <ul className={styles.chips}>
      {used.map((s) => (
        <li key={s.index}>
          <span className={styles.num}>{s.index}</span>
          <span className={styles.truncate}>{s.documentTitle}</span>
          {s.pageRef && <span className={styles.muted}>p. {s.pageRef}</span>}
        </li>
      ))}
    </ul>
  );
}
