import styles from "./FeaturesBento.module.css";

interface Chapter {
  numeral: string;
  title: string;
  desc: string;
}

const CHAPTERS: Chapter[] = [
  {
    numeral: "I",
    title: "Upload anything",
    desc: "PDFs, slides, recordings, YouTube links, or a photo of your notes.",
  },
  {
    numeral: "II",
    title: "Ask your notes",
    desc: "Every answer shows the page or timestamp it came from.",
  },
  {
    numeral: "III",
    title: "Flashcards and quizzes",
    desc: "Made from your files, along with summaries and formula sheets.",
  },
  {
    numeral: "IV",
    title: "Reels",
    desc: "A topic as short cards you swipe through, with a quick check at the end.",
  },
  {
    numeral: "V",
    title: "Line map",
    desc: "Every topic in your course, and how well you know each one.",
  },
  {
    numeral: "VI",
    title: "Dashboard",
    desc: "Your study time, quiz scores, and what to revise today.",
  },
  {
    numeral: "VII",
    title: "Exam forecast",
    desc: "Topics likely to come up, based on your syllabus and past papers.",
  },
  {
    numeral: "VIII",
    title: "Answer marking",
    desc: "Take a photo of your written answer. Get marks and see what you missed.",
  },
  {
    numeral: "IX",
    title: "Exam plan",
    desc: "A timetable that fits your free hours and exam dates.",
  },
  {
    numeral: "X",
    title: "Study rooms",
    desc: "Voice calls for each course. Share your screen, or study quietly together.",
  },
  {
    numeral: "XI",
    title: "Voice tutor",
    desc: "Talk through a topic, or practise a viva and get a report.",
  },
  {
    numeral: "XII",
    title: "Live quiz",
    desc: "Friends join from their phones with a PIN. They don’t need an account.",
  },
  {
    numeral: "XIII",
    title: "The Lore",
    desc: "Notes and past papers from seniors who took the same course.",
  },
  {
    numeral: "XIV",
    title: "Friends",
    desc: "Add your batch, keep a streak, and see who’s top of the college.",
  },
  {
    numeral: "XV",
    title: "For teachers",
    desc: "Set assignments, export marks, and see what the class finds hard.",
  },
];

export function FeaturesBento() {
  return (
    <section id="chapters" className={styles.section}>
      <div className={styles.heading}>
        <span className={styles.eyebrow}>What&rsquo;s inside</span>
        <h2 className={styles.title}>Everything in LoreBook.</h2>
      </div>

      <div className={styles.grid}>
        {CHAPTERS.map((c) => (
          <article key={c.title} className={styles.card} data-reveal>
            <span className={styles.numeral}>{c.numeral}</span>
            <div>
              <h3 className={styles.cardTitle}>{c.title}</h3>
              <p className={styles.cardDesc}>{c.desc}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
