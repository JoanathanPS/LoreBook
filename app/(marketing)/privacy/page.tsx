import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/marketing/LegalPage";

export const metadata: Metadata = {
  title: "Privacy · LoreBook",
  description: "What LoreBook stores, who processes it, and how to delete it.",
};

export default function PrivacyPage() {
  return (
    <LegalPage eyebrow="The fine print, in plain words" title="Privacy" updated="30 November 2026">
      <p>
        LoreBook is a study tool. You give it your course material, and it turns that into answers,
        quizzes, flashcards and reels. This page explains what we keep, who else handles it, and how
        to remove it.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your email address and sign-in details.
        </li>
        <li>
          <strong>What you upload:</strong> the files themselves (PDFs, slides, documents, images,
          audio, video, notes) and the text we extract from them, split into passages so they can be
          searched.
        </li>
        <li>
          <strong>What you make:</strong> chat messages, generated summaries, quizzes, flashcards,
          reels, quiz scores, review history and mastery progress.
        </li>
        <li>
          <strong>Usage counts:</strong> a timestamp each time you chat, generate or upload, so we
          can apply fair-use limits. These are deleted automatically after a few days.
        </li>
      </ul>
      <p>
        All of this is stored in <strong>Supabase</strong> (database, file storage and sign-in). The
        app runs on <strong>Vercel</strong>, which also records basic, anonymous page-view analytics.
      </p>

      <h2>Who processes your content</h2>
      <p>To answer questions and generate study material, parts of your content are sent to AI providers:</p>
      <ul>
        <li>
          <strong>Groq</strong> runs the language models that write answers, quizzes and flashcards,
          and transcribes audio and video.
        </li>
        <li>
          <strong>Google (Gemini)</strong> turns passages into search vectors and reads images such
          as handwritten notes and diagrams.
        </li>
      </ul>
      <p>
        They receive only what a given request needs, such as the passages relevant to your
        question. Each provider handles that data under its own terms. We do not sell your data, and
        we do not use it for advertising.
      </p>

      <h2>Who can see your material</h2>
      <p>
        Your files and chats are private to you by default. When you upload material to a course
        that has other members, <strong>members of that course can see and study from it</strong>.
        That is how shared course notes work. Do not upload anything to a shared course that you
        would not want your classmates to read.
      </p>

      <h2>Deleting your data</h2>
      <p>
        You can delete any document from your library at any time. To delete everything, go to{" "}
        <Link href="/settings">Settings</Link> and choose <strong>Delete account</strong>. That
        removes your account, your uploaded files and everything generated from them, including
        what you shared into courses. If a classmate uploaded their own copy of the same file, their
        copy is theirs and stays.
      </p>

      <h2>Questions</h2>
      <p>
        If something here is unclear, or you want a copy of your data, contact the person who runs
        your LoreBook pilot or open an issue on the project&apos;s repository.
      </p>
    </LegalPage>
  );
}
