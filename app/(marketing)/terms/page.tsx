import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/marketing/LegalPage";

export const metadata: Metadata = {
  title: "Terms · LoreBook",
  description: "The rules for using LoreBook, in plain language.",
};

export default function TermsPage() {
  return (
    <LegalPage eyebrow="The fine print, in plain words" title="Terms of use" updated="30 November 2026">
      <p>
        By creating an account or using LoreBook you agree to these terms. They are short on
        purpose. Read them alongside the <Link href="/privacy">privacy page</Link>.
      </p>

      <h2>What LoreBook is</h2>
      <p>
        LoreBook helps you study your own course material. It is a student project offered free of
        charge, as is, with no guarantee that it will always be available or free of mistakes.
      </p>

      <h2>AI makes mistakes</h2>
      <p>
        Answers, summaries, quizzes and grades are written by AI models. They cite your material,
        but they can still be wrong or leave things out. Check anything important against the
        source, your lecturer or your textbook. Do not rely on LoreBook for anything where a mistake
        could cause real harm.
      </p>

      <h2>What you upload is your responsibility</h2>
      <ul>
        <li>
          Only upload material you have the right to use: your own notes, or material your course
          lets you share, such as lecture slides distributed to your class.
        </li>
        <li>
          When you add material to a shared course, you are making it available to that course&apos;s
          members. Make sure you are allowed to share it with them.
        </li>
        <li>
          Do not upload anything illegal, anything that infringes someone else&apos;s copyright, or
          other people&apos;s personal information without their permission.
        </li>
      </ul>
      <p>
        You keep the rights to what you upload. You give LoreBook permission to store it, process
        it, and show it to you and the members of any course you share it with, only to run the
        service.
      </p>
      <p>
        If you believe something on LoreBook infringes your rights, contact the person running the
        pilot and we will remove it.
      </p>

      <h2>Fair use</h2>
      <p>
        The AI services behind LoreBook are shared by everyone, so there are hourly and daily limits
        on chat messages, generations and uploads. Do not try to get around them, scrape the
        service, or use it to build another product.
      </p>

      <h2>Academic honesty</h2>
      <p>
        LoreBook is for learning. Follow your institution&apos;s rules on AI tools, and do not use it
        to cheat on graded work.
      </p>

      <h2>Ending your account</h2>
      <p>
        You can delete your account at any time from <Link href="/settings">Settings</Link>. We may
        suspend accounts that break these terms. We may change these terms; if the change matters,
        we will tell you in the app.
      </p>
    </LegalPage>
  );
}
