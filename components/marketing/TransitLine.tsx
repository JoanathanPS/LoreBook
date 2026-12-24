import { Check, FileText, Mic } from "lucide-react";
import styles from "./TransitLine.module.css";

/** The product as one line: each station is a step, in the order a student rides it. */
const STATIONS = [
  {
    color: "red",
    title: "Upload your stuff",
    body: "PDFs, slides, photos of notes, recordings, YouTube links.",
    visual: (
      <ul className={styles.chips}>
        <li>week6.pdf</li>
        <li>lecture-07.mp4</li>
        <li>notes.jpg</li>
        <li>youtube.com/watch…</li>
      </ul>
    ),
  },
  {
    color: "blue",
    title: "Ask questions",
    body: "It answers from your files and shows you the page.",
    visual: (
      <p className={styles.answer}>
        Entropy goes up because the process creates it.
        <span className={styles.cite}>
          <FileText size={11} aria-hidden /> p. 14
        </span>
      </p>
    ),
  },
  {
    color: "green",
    title: "Practise",
    body: "Make flashcards and quizzes from your notes. See which topics you’re forgetting.",
    visual: (
      <div className={styles.map} role="img" aria-label="Five topics on a line, three mastered">
        {[1, 1, 1, 0, 0].map((done, i) => (
          <i key={i} data-done={done} />
        ))}
      </div>
    ),
  },
  {
    color: "violet",
    title: "Say it out loud",
    body: "Practise a viva by voice, in English, Tamil or Hindi.",
    visual: (
      <p className={styles.viva}>
        <Mic size={16} aria-hidden /> “Test me on the second law.”
      </p>
    ),
  },
  {
    color: "amber",
    title: "Get ready for the exam",
    body: "See what’s likely to come up, take a mock paper, and get a study plan.",
    visual: (
      <ul className={styles.bars}>
        {[
          ["Second law", 86],
          ["Cycles", 64],
          ["Exergy", 38],
        ].map(([topic, n]) => (
          <li key={topic}>
            <span>{topic}</span>
            <i style={{ width: `${n}%` }} />
          </li>
        ))}
      </ul>
    ),
  },
  {
    color: "teal",
    title: "Study with friends",
    body: "Open a study room, run a live quiz, or share notes with your juniors.",
    visual: (
      <ol className={styles.board}>
        {["Meera", "Arun", "Sam"].map((name) => (
          <li key={name}>
            {name} <Check size={13} aria-hidden />
          </li>
        ))}
      </ol>
    ),
  },
];

export function TransitLine() {
  return (
    <section id="line" className={styles.section}>
      <h2 className={styles.title} data-reveal>
        One course, start to exam.
      </h2>
      <ol className={styles.line} data-line>
        <span className={styles.track} aria-hidden>
          <span data-line-fill />
        </span>
        {STATIONS.map((s) => (
          <li key={s.title} className={styles.station} style={{ "--c": `var(--line-${s.color})` } as React.CSSProperties} data-reveal>
            <span className={styles.dot} aria-hidden />
            <div>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </div>
            <div className={styles.visual}>{s.visual}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
