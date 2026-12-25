import Link from "next/link";
import { ArrowRight, Download } from "lucide-react";
import { WritingLockup } from "@/components/brand/WritingLockup";
import { Button } from "@/components/ui/button";
import { CitedChat } from "./CitedChat";
import { StudyRoomDemo } from "./StudyRoomDemo";
import styles from "./Hero.module.css";

export function Hero() {
  return (
    <section className={styles.section}>
      <div className={styles.cover}>
        <span className={styles.eyebrow} data-anim="fade-up">
          A study workspace, not another app to manage
        </span>

        <div className={styles.logo} data-cover-logo>
          <WritingLockup />
        </div>

        <h1 className={styles.title} data-anim="fade-up">
          Find the lore.
        </h1>
        <p className={styles.subhead} data-anim="fade-up">
          Upload the PDF, the lecture recording, or the photo of your notes.
          LoreBook reads it, cites the exact page or timestamp when it
          answers, and turns the material into flashcards, quizzes, and a
          concept map you can watch fill in.
        </p>

        <div className={styles.ctaRow} data-anim="fade-up">
          <span data-magnetic className={styles.magneticWrap}>
            <span className={styles.magneticInner}>
              <Button render={<Link href="/login?mode=signup" />} nativeButton={false} size="lg">
                Start your first chapter
                <ArrowRight />
              </Button>
            </span>
          </span>
          <Button render={<Link href="/try" />} nativeButton={false} variant="outline" size="lg">
            Try it, no sign-up
          </Button>
          {/* A plain link: it downloads a file, so there is no page to prefetch. */}
          <Button render={<a href="/download" />} nativeButton={false} variant="outline" size="lg">
            <Download />
            Get the Android app
          </Button>
        </div>
      </div>

      {/* The product: ask your notes on the left, study with your batch on the right. */}
      <div className={styles.previews} data-anim="fade-up">
        <CitedChat />
        <StudyRoomDemo />
      </div>
    </section>
  );
}
