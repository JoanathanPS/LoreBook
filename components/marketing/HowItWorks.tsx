import styles from "./HowItWorks.module.css";

const STEPS = [
  {
    numeral: "I",
    title: "Upload your notes",
    desc: "Make a course and add your files, or use what your seniors shared.",
  },
  {
    numeral: "II",
    title: "Ask and practise",
    desc: "Ask questions, take quizzes, or open a study room with friends.",
  },
  {
    numeral: "III",
    title: "See what’s left",
    desc: "LoreBook shows which topics you know and what to revise next.",
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className={styles.section}>
      <div className={styles.heading}>
        <span className={styles.eyebrow}>How it works</span>
        <h2 className={styles.title}>Three steps.</h2>
      </div>

      <div className={styles.steps}>
        {STEPS.map((step) => (
          <div key={step.title} className={styles.step} data-reveal>
            <span className={styles.numeral}>{step.numeral}</span>
            <h3 className={styles.stepTitle}>{step.title}</h3>
            <p className={styles.stepDesc}>{step.desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
