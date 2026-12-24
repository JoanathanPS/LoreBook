"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  ArrowUp,
  Clapperboard,
  Headphones,
  House,
  Layers,
  Map as MapIcon,
  MessageSquare,
  Mic,
  PenLine,
  Square,
  type LucideIcon,
} from "lucide-react";
import type { Station } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import type { DemoSample } from "@/lib/demo";
import { normalizeCitations } from "@/lib/chat/citations";
import { courseLineVar } from "@/lib/course-color";
import { BrandMark } from "@/components/brand/Logo";
import { ThemeToggle } from "@/components/app/ThemeToggle";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { LineMap } from "@/components/map/LineMap";
import { loadingLines } from "@/components/chat/loading-lines";
import { DemoHome, DemoMarking, DemoPractise, DemoReels, DemoRoom, DemoViva, type Task } from "./DemoSections";
import styles from "./TryApp.module.css";

export type Section = "home" | "ask" | "practise" | "reels" | "map" | "marking" | "viva" | "room";

const SECTIONS: Array<{ id: Section; label: string; short: string; icon: LucideIcon }> = [
  { id: "home", label: "Home", short: "Home", icon: House },
  { id: "ask", label: "Ask", short: "Ask", icon: MessageSquare },
  { id: "practise", label: "Flashcards and quiz", short: "Practise", icon: Layers },
  { id: "reels", label: "Reels", short: "Reels", icon: Clapperboard },
  { id: "map", label: "Line map and exam", short: "Line map", icon: MapIcon },
  { id: "marking", label: "Answer marking", short: "Marking", icon: PenLine },
  { id: "viva", label: "Viva", short: "Viva", icon: Mic },
  { id: "room", label: "Study room", short: "Room", icon: Headphones },
];

/** Looking at these is the whole task; the others are ticked when finished. */
const DONE_ON_OPEN: Partial<Record<Section, Task>> = { map: "map", viva: "viva", room: "room" };

function sectionFromHash(): Section {
  const id = window.location.hash.slice(1);
  return SECTIONS.find((s) => s.id === id)?.id ?? "home";
}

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
  stations: initialStations,
  teachingDocs,
  examPapers,
  questionsLeft: initialLeft,
}: {
  courseId: string;
  courseName: string;
  sourceTitles: string[];
  samples: DemoSample[];
  stations: Station[];
  teachingDocs: number;
  examPapers: number;
  questionsLeft: number;
}) {
  const [section, setSection] = useState<Section>("home");
  const [practise, setPractise] = useState<"cards" | "quiz">("cards");
  const [practiseOpened, setPractiseOpened] = useState(false);
  const [done, setDone] = useState<ReadonlySet<Task>>(new Set());
  /** Station name → answered right, from this visit's quiz. */
  const [quizzed, setQuizzed] = useState<Record<string, boolean>>({});
  const mainRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLElement>(null);

  // The section lives in the URL hash, so Back moves between sections and a
  // link can open one directly.
  useEffect(() => {
    const read = () => setSection(sectionFromHash());
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    if (section === "practise") setPractiseOpened(true);
    const task = DONE_ON_OPEN[section];
    if (task) finish(task);
    // On phones the section bar scrolls sideways: keep the current one in view.
    const bar = tabsRef.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (bar && active) bar.scrollTo({ left: active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2 });
  }, [section]);

  function go(next: Section) {
    if (next === section) return;
    window.history.pushState(null, "", next === "home" ? window.location.pathname : `#${next}`);
    setSection(next);
  }

  function finish(task: Task) {
    setDone((d) => (d.has(task) ? d : new Set(d).add(task)));
  }

  const stations = useMemo(
    () =>
      initialStations.map((s) =>
        s.name in quizzed ? { ...s, mastery: quizzed[s.name] ? 1 : Math.min(s.mastery ?? 0.3, 0.3) } : s,
      ),
    [initialStations, quizzed],
  );
  const forecast = useMemo(
    () => buildForecast(stations, teachingDocs, examPapers),
    [stations, teachingDocs, examPapers],
  );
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
    finish("ask");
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
          <nav ref={tabsRef} className={styles.tabs} aria-label="Demo sections">
            {SECTIONS.map(({ id, label, short, icon: Icon }) => (
              <button key={id} type="button" aria-current={section === id ? "page" : undefined} onClick={() => go(id)}>
                <Icon size={16} aria-hidden />
                <span className={styles.long}>{label}</span>
                <span className={styles.short}>{short}</span>
              </button>
            ))}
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

        <main ref={mainRef} className={styles.main}>
          {section === "home" && (
            <DemoHome
              courseName={courseName}
              stations={stations}
              forecast={forecast}
              done={done}
              onOpen={(next, task) => {
                if (task === "cards" || task === "quiz") setPractise(task);
                go(next);
              }}
            />
          )}

          {/* Stays mounted once opened, so a half-finished quiz survives a look around. */}
          {practiseOpened && (
            <div hidden={section !== "practise"}>
              <DemoPractise
                mode={practise}
                onMode={setPractise}
                onCardsDone={() => finish("cards")}
                onQuizDone={(right) => {
                  setQuizzed(right);
                  finish("quiz");
                }}
                onSeeMap={() => go("map")}
              />
            </div>
          )}
          {section === "reels" && <DemoReels onDone={() => finish("reels")} />}
          {section === "marking" && <DemoMarking courseId={courseId} onDone={() => finish("marking")} />}
          {section === "viva" && <DemoViva courseId={courseId} courseName={courseName} />}
          {section === "room" && <DemoRoom />}

          {section === "ask" && (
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

          {section === "map" && (
            <LineMap
              courseId={courseId}
              courseName={courseName}
              stations={stations}
              readyDocs={sourceTitles.length}
              forecast={forecast}
              demo
              onDemoAsk={(q) => {
                setInput(q);
                go("ask");
              }}
            />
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
  const cited = new Set([...normalizeCitations(body).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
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
