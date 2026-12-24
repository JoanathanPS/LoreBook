# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Students** (primary): college students, engineering first, studying their own course material (lecture PDFs, slides, recordings, photos of notes) for exams, alone or with classmates in a shared course.
- **Teachers**: set up a course for a whole class, add the canonical material, invite students, and see where the class is weak.

## Product Purpose

LoreBook turns a course's own material into an AI study companion that answers only from that material, cites the exact page or timestamp, and converts it into practice (flashcards, quizzes, reels, exam predictions, answer-photo grading, an exam-week plan). Success: a student trusts an answer because they can see where it came from, and walks into the exam having practiced the right things.

## Positioning

General chatbots answer from the internet and cannot show their work. LoreBook answers from *your course's* lore, every claim traceable to a page or timestamp, and the material is shared by the whole course group so one upload serves the class. The name is literal: Old English *lār* meant "what is taught" (the same root as *learn*). A course's lore is the body of knowledge a class builds and passes around; in games, lore is the codex you unlock by exploring. LoreBook is both: the teacher's canon plus what the class adds, unlocked as you master it.

## Operating Context

- Late-night and pre-exam study sessions, laptop or phone, often in short bursts between lectures.
- Material arrives as PDFs, PPTX, lecture video/audio, and phone photos of handwritten notes.
- Courses are groups: an owner (teacher or student organiser) plus members; documents are visible to the course group only, never public.
- Chat is scoped to one course; a student keeps several separate chat threads per course.

## Capabilities and Constraints

- Next.js 15 on Vercel (sin1), Supabase Postgres + pgvector (ap-southeast-1), Free/Hobby plans; must stay free to run at small scale.
- Gemini embeddings (768 dims), Groq for chat generation, Gemini vision for grading, LiveKit for calls.
- Ingestion is an async Postgres job queue; documents show progress while processing.
- Per-user quotas guard AI spend.
- Teacher view: class join code, roster, assignments and weak topics.
- Study rooms (LiveKit): talk and focus channels per course, screen share, call links. Voice tutor and viva run on Gemini Live.

## Brand Commitments

- Name: LoreBook. Logo: open book mark (`Logo/512_book-logo.png`), oxblood book with dark wordmark.
- Citations are sacred: every grounded answer shows its sources.
- The owner wants it to feel as simple and fast as Gemini/ChatGPT but more creative and usable, with good animation; it is the owner's first real product and must impress.
- Light and dark themes.

## Evidence on Hand

- Live product at lorebook.joanathan.in with working ingestion, chat, study artifacts, grading and plan features.
- No user testimonials, usage numbers, or institutional pilots yet. Do not fabricate any.

## Product Principles

1. Show the source: an answer without a citation is a guess.
2. Fast beats fancy: every interaction should feel instant; motion confirms, never delays.
3. The course is the world: everything (chats, cards, maps) lives inside a course.
4. Learning is unlocking: progress is visible as lore you have uncovered.
5. Built for the class, not just the individual.

## Accessibility & Inclusion

WCAG 2.1 AA contrast in both themes, full keyboard use, reduced-motion respected.
