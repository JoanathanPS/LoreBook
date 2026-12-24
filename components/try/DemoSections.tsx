"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Caveat } from "next/font/google";
import { ArrowRight, Check, Play } from "lucide-react";
import type { Forecast } from "@/lib/study/forecast";
import type { Station } from "@/lib/study/line-map";
import {
  DEMO_ANSWER_LINES,
  DEMO_CARDS,
  DEMO_MARKING,
  DEMO_MODEL_ANSWER,
  DEMO_QUIZ,
  DEMO_REEL,
  DEMO_VIVA,
} from "@/lib/demo/content";
import { AttemptResult } from "@/components/grade/GradeAnswerView";
import { StudyRoomDemo } from "@/components/marketing/StudyRoomDemo";
import { ReelPlayer } from "@/components/reels/ReelPlayer";
import { FlashcardReview } from "@/components/study/FlashcardReview";
import { InlineMath } from "@/components/study/SimpleMarkdown";
import { QuizRunner } from "@/components/study/QuizRunner";
import { VivaReportView } from "@/components/voice/VivaReportView";
import type { Section } from "./TryApp";
import styles from "./DemoSections.module.css";

const handwriting = Caveat({ subsets: ["latin"], weight: "500", preload: false });

export type Task = "ask" | "cards" | "quiz" | "reels" | "map" | "marking" | "viva" | "room";

const TASKS: Array<{ id: Task; section: Section; title: string; note: string }> = [
  { id: "ask", section: "ask", title: "Ask a question", note: "The answer shows the page it came from." },
  { id: "cards", section: "practise", title: "Flip 6 flashcards", note: "Say how well you knew each one." },
  { id: "quiz", section: "practise", title: "Take a 5-question quiz", note: "Each right answer fills a station on your line." },
  { id: "reels", section: "reels", title: "Swipe through a reel", note: "Five short cards on why no engine is perfect." },
  { id: "map", section: "map", title: "See what the exam may ask", note: "Every topic, with how likely it is to come up." },
  { id: "marking", section: "marking", title: "Get an answer marked", note: "A handwritten answer, and where it lost marks." },
  { id: "viva", section: "viva", title: "Read a viva report", note: "What a spoken exam with the examiner gives you." },
  { id: "room", section: "room", title: "Look inside a study room", note: "Talk, share a screen, or study quietly together." },
];

/** What needs an account, said once per section, next to the thing it unlocks. */
function SignupNote({ children }: { children: React.ReactNode }) {
  return (
    <aside className={styles.note}>
      <p>{children}</p>
      <Link href="/login?mode=signup">Sign up free</Link>
    </aside>
  );
}

function Intro({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <header className={styles.intro}>
      <h1>{title}</h1>
      <p>{children}</p>
    </header>
  );
}

export function DemoHome({
  courseName,
  stations,
  forecast,
  done,
  onOpen,
}: {
  courseName: string;
  stations: Station[];
  forecast: Forecast;
  done: ReadonlySet<Task>;
  onOpen: (section: Section, task: Task) => void;
}) {
  const mastered = stations.filter((s) => (s.mastery ?? 0) >= 0.8).length;
  const next = forecast.rows[0]?.station.name;
  return (
    <div className={styles.page}>
      <Intro title={courseName}>
        This is a sample course, already filled in. Try anything. Nothing you do here is saved.
      </Intro>

      <section className={styles.today} aria-labelledby="today">
        <div>
          <h2 id="today">Today&rsquo;s revision</h2>
          <p>
            {DEMO_CARDS.length} flashcards and a {DEMO_QUIZ.length}-question quiz.
            {next ? ` Study ${next} first.` : ""}
          </p>
        </div>
        <button type="button" className={styles.primary} onClick={() => onOpen("practise", "cards")}>
          Start revising
        </button>
        <div className={styles.line}>
          <ol aria-label="Stations on your line">
            {stations.map((s) => (
              <li key={s.id} data-full={(s.mastery ?? 0) >= 0.8} title={s.name}>
                <span className="sr-only">
                  {s.name}
                  {(s.mastery ?? 0) >= 0.8 ? ", mastered" : ""}
                </span>
              </li>
            ))}
          </ol>
          <p>
            {mastered} of {stations.length} stations mastered
          </p>
        </div>
      </section>

      <section aria-labelledby="tasks">
        <div className={styles.listHead}>
          <h2 id="tasks">Try these</h2>
          <span>
            {done.size} of {TASKS.length} done
          </span>
        </div>
        <ul className={styles.tasks}>
          {TASKS.map((t) => (
            <li key={t.id}>
              <button type="button" data-done={done.has(t.id)} onClick={() => onOpen(t.section, t.id)}>
                <span className={styles.stop} aria-hidden>
                  {done.has(t.id) && <Check size={12} strokeWidth={3.5} />}
                </span>
                <span className={styles.taskText}>
                  <strong>{t.title}</strong>
                  <span>{t.note}</span>
                </span>
                {done.has(t.id) && <span className="sr-only">Done</span>}
                <ArrowRight size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <SignupNote>
        With an account, you add your own slides, notes, recordings and past papers, and LoreBook makes all of this from
        them.
      </SignupNote>
    </div>
  );
}

export function DemoPractise({
  mode,
  onMode,
  onCardsDone,
  onQuizDone,
  onSeeMap,
}: {
  mode: "cards" | "quiz";
  onMode: (m: "cards" | "quiz") => void;
  onCardsDone: () => void;
  onQuizDone: (right: Record<string, boolean>) => void;
  onSeeMap: () => void;
}) {
  const [filled, setFilled] = useState<number | null>(null);
  return (
    <div className={styles.practise}>
      <div className={styles.switch} role="group" aria-label="Flashcards or quiz">
        <button type="button" aria-pressed={mode === "cards"} onClick={() => onMode("cards")}>
          Flashcards
        </button>
        <button type="button" aria-pressed={mode === "quiz"} onClick={() => onMode("quiz")}>
          Quiz
        </button>
      </div>
      {/* Both stay mounted, so switching doesn't lose a half-finished quiz. */}
      <div hidden={mode !== "cards"}>
        <FlashcardReview
          title="Thermodynamics flashcards"
          status="ready"
          errorMessage={null}
          cards={DEMO_CARDS}
          demo={{ onDone: onCardsDone }}
        />
      </div>
      <div hidden={mode !== "quiz"}>
        {filled !== null && (
          <div className={styles.filled} role="status">
            <p>
              {filled === 0
                ? "No stations filled this time. The explanations below show why."
                : `${filled} ${filled === 1 ? "station" : "stations"} filled on your line map.`}
            </p>
            <button type="button" className={styles.primary} onClick={onSeeMap}>
              See your line map
            </button>
          </div>
        )}
        <QuizRunner
          quizId="demo"
          title="Thermodynamics quiz"
          status="ready"
          errorMessage={null}
          questions={DEMO_QUIZ}
          demo={{
            onDone: (correct) => {
              setFilled(correct.filter(Boolean).length);
              onQuizDone(Object.fromEntries(DEMO_QUIZ.map((q, i) => [q.station, correct[i]])));
            },
          }}
        />
      </div>
    </div>
  );
}

export function DemoReels({ onDone }: { onDone: () => void }) {
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!playing) return;
    const button = opener.current;
    player.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlaying(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      button?.focus();
    };
  }, [playing]);

  return (
    <div className={styles.page}>
      <Intro title="Reels">One topic in five short cards. Swipe or tap to move on, then answer three quick questions.</Intro>
      <button ref={opener} type="button" className={styles.reel} onClick={() => setPlaying(true)}>
        <span className={styles.reelTag}>{DEMO_REEL.cards.length} cards</span>
        <strong>{DEMO_REEL.title}</strong>
        <span className={styles.reelPlay}>
          <Play size={16} fill="currentColor" aria-hidden /> Play the reel
        </span>
      </button>
      <SignupNote>With an account, you can make a reel from any file you add.</SignupNote>
      {playing && (
        <div
          ref={player}
          className={styles.player}
          role="dialog"
          aria-modal="true"
          aria-label={DEMO_REEL.title}
          tabIndex={-1}
        >
          <ReelPlayer
            reelId="demo"
            status="ready"
            errorMessage={null}
            cards={DEMO_REEL.cards}
            recallQuestions={DEMO_REEL.recall}
            demo={{ onExit: () => setPlaying(false), onDone }}
          />
        </div>
      )}
    </div>
  );
}

export function DemoMarking({ courseId, onDone }: { courseId: string; onDone: () => void }) {
  const [marked, setMarked] = useState(false);
  return (
    <div className={styles.page}>
      <Intro title="Answer marking">
        Take a photo of an answer you wrote on paper. LoreBook marks each step and shows the page to go back to.
      </Intro>
      <section className={styles.question} aria-label="Question">
        <InlineMath text={DEMO_MARKING.question} />
      </section>
      <figure className={styles.paper}>
        <div className={handwriting.className}>
          {DEMO_ANSWER_LINES.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
        <figcaption>A sample answer</figcaption>
      </figure>
      {marked ? (
        <AttemptResult attempt={DEMO_MARKING} courseId={courseId} demoAnswer={DEMO_MODEL_ANSWER} />
      ) : (
        <button
          type="button"
          className={styles.primary}
          onClick={() => {
            setMarked(true);
            onDone();
          }}
        >
          Show the marking
        </button>
      )}
      <SignupNote>With an account, you can photograph your own answers and have them marked against your notes.</SignupNote>
    </div>
  );
}

export function DemoViva({ courseId, courseName }: { courseId: string; courseName: string }) {
  return (
    <>
      <div className={styles.vivaTop}>
        <p>
          In a viva, the examiner asks questions out loud, you answer out loud, and it asks more where you&rsquo;re unsure.
          This is the report from a sample one.
        </p>
        <SignupNote>With an account, you can take a viva yourself. You need a microphone.</SignupNote>
      </div>
      <VivaReportView
        id="demo"
        courseId={courseId}
        courseName={courseName}
        style="friendly"
        minutes={DEMO_VIVA.minutes}
        focus={null}
        status="done"
        createdAt=""
        report={DEMO_VIVA.report}
        sources={DEMO_VIVA.sources}
        consent={false}
        turns={DEMO_VIVA.turns}
        demo
      />
    </>
  );
}

export function DemoRoom() {
  return (
    <div className={styles.page}>
      <Intro title="Study room">
        Every course has a room. Use Talk to speak, share your screen and chat. Use Focus to study quietly with others.
        Switch between them below.
      </Intro>
      <StudyRoomDemo />
      <SignupNote>This is a preview with made-up people. With an account, you can open a room and invite your friends.</SignupNote>
    </div>
  );
}
