<p align="center">
  <img src="public/brand/lore-lockup.png" alt="LoreBook" width="420" />
</p>

<p align="center">
  <strong>Turn everything you're studying into something you can actually talk to.</strong>
</p>

<p align="center">
  Upload a textbook chapter, a lecture recording, or a photo of your handwritten notes.<br />
  LoreBook reads it, answers questions about it with citations, turns it into flashcards and quizzes,<br />
  and tracks what you actually know — so you always know what to study next.
</p>

<p align="center">
  <a href="https://lorebook.joanathan.in/"><strong>Try it live →</strong></a>
</p>

---

## The problem

You have four hundred pages of lecture slides, six recorded lectures, a folder of photographed whiteboards, and three past papers. The exam is in a week. The hard part isn't studying — it's knowing *what* to study.

LoreBook is built for that week. It ingests all of it, and then tells you where you're weakest on the things that actually get examined.

## What it does

| | |
|---|---|
| **Reads your material** | PDF, DOCX, PPTX, photos of handwritten notes, lecture audio and video, a recording made in the app, YouTube and direct video links |
| **Answers with receipts** | Grounded in your course only, cited to the page or timestamp. Tutor mode asks you questions back |
| **Study rooms** | Voice channels per course: talk rooms with screen share and chat, focus rooms with mics off, call links guests can open |
| **Voice tutor and viva** | Talk a topic through, or sit a mock oral exam and get a report. English, Tamil, Hindi |
| **Practice** | Summaries, flashcards (SM-2), quizzes, formula sheets, reels |
| **Line map** | Topics as stations, faded as your memory of them decays |
| **Exam week** | Forecast, mock papers, marking for a photo of your answer, hour-by-hour plan with a calendar feed |
| **Together** | Live quizzes with a PIN, the Lore (seniors' notes and doubts per course code), friends and leaderboards |
| **Teachers** | Turn a course into a class: join code, roster, assignments, weak topics, marks export |
| **Android** | App shell with native Google sign-in ([releases](https://github.com/JoanathanPS/LoreBook/releases)) |

Try it without an account at [/try](https://lorebook.joanathan.in/try). It opens a sample Thermodynamics course with chat, flashcards, a quiz, a reel, the exam forecast, a marked answer, a viva report and a study room preview.

## How it works

```
        upload
          │
          ▼
   ┌─────────────┐   PDF ──── pdf-parse (per page)
   │  extract    │   DOCX ─── mammoth
   │             │   image ── Gemini 3.5 Flash-Lite (vision)
   │             │   a/v ──── Whisper large-v3-turbo (timestamped)
   └──────┬──────┘
          ▼
   ┌─────────────┐   ~1,800-char chunks, packed on paragraph
   │   chunk     │   boundaries, page/timestamp refs preserved
   └──────┬──────┘
          ▼
   ┌─────────────┐   gemini-embedding-001 (768d)
   │   embed     │   └ falls back to voyage-3
   └──────┬──────┘
          ▼
   ┌─────────────┐   Postgres + pgvector, HNSW index,
   │   store     │   row-level security per user/course
   └──────┬──────┘
          ▼
   ┌─────────────┐   question → embed → cosine top-k →
   │  retrieve   │   inject as numbered, cited context
   └──────┬──────┘
          ▼
   ┌─────────────┐   gpt-oss-120b, streamed, grounded,
   │  generate   │   citations back to page/timestamp
   └─────────────┘
```

The same retrieval layer feeds every study tool — summaries, flashcards, quizzes and reels are all generated from your retrieved material, never from the model's own knowledge.

## Tech stack

**Framework** — Next.js 15 (App Router, Turbopack) · React 19 · TypeScript

**Styling** — Tailwind CSS 4 for layout · CSS Modules for bespoke components · shadcn/ui primitives, re-skinned

**Motion** — Framer Motion (app) · GSAP + ScrollTrigger + Lenis (landing page). Design rules in [DESIGN.md](DESIGN.md)

**Data** — Supabase: Postgres + `pgvector`, Auth, Storage, Realtime. Ingestion runs as a Postgres job queue. Access is enforced with row-level security

**Calls and voice** — LiveKit Cloud for study rooms; a LiveKit agent ([`agent/`](agent)) with Gemini Live for the voice tutor and viva

**Visualisation** — React Flow for the mind map (initial layout from `d3-force`) · D3 for analytics charts

**AI** —

| Job | Model | Provider |
|---|---|---|
| Chat, RAG answers, all generation | `openai/gpt-oss-120b` | Groq |
| Audio & video transcription | `whisper-large-v3-turbo` | Groq |
| Reading images, diagrams, handwriting | `gemini-3.5-flash-lite` | Google |
| Embeddings (768d) | `gemini-embedding-001` | Google |
| Embeddings fallback | `voyage-3` | Voyage AI |
| Small, fast generation | `openai/gpt-oss-20b` | Groq |
| Voice tutor and viva | `gemini-2.5-flash-native-audio-preview-12-2025` | Google |

The models have free tiers, subject to each provider's limits.

---

## Run it yourself

### Prerequisites

- Node.js 20+
- A free [Supabase](https://supabase.com) project
- A free [Groq](https://console.groq.com) API key
- A free [Google AI Studio](https://aistudio.google.com/apikey) API key

### 1. Install

```bash
git clone https://github.com/JoanathanPS/LoreBook.git
cd LoreBook
npm install
```

### 2. Configure

```bash
cp .env.local.example .env.local
```

| Variable | Required | Used for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anon/public key |
| `GROQ_API_KEY` | Yes | Chat, generation, and audio/video transcription |
| `GEMINI_API_KEY` | Recommended | Embeddings (768d) and vision. Without it, embeddings fall back to Voyage and image reading falls back to a Groq vision model |
| `VOYAGE_API_KEY` | Optional | Fallback embedding provider |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side work: ingestion worker, rooms, teacher view |
| `CRON_SECRET` | Production | Protects the ingestion worker endpoint |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | For rooms and voice | LiveKit Cloud project |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Optional | Google sign-in |
| `SUPADATA_API_KEY` | Optional | YouTube transcripts on hosted deploys |
| `NEXT_PUBLIC_POSTHOG_KEY` | Optional | Product analytics |
| `ADMIN_EMAILS` | Optional | Who can approve syllabus templates |
| `NEXT_PUBLIC_SITE_URL` | Optional | Auth email-redirect base URL. Defaults to `http://localhost:3000` |

### 3. Set up the database

Run the files in [`supabase/migrations/`](supabase/migrations) in filename order in the Supabase SQL editor. In a deployed repo they apply themselves on push; see [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

On Windows, [`run.bat`](run.bat) installs dependencies on first run, starts the dev server in its own window, and opens your browser.

### Scripts

| Command | Does |
|---|---|
| `npm run dev` | Dev server (Turbopack) |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm run test:e2e` | Playwright; see [docs/TESTING.md](docs/TESTING.md) |

## Deploying

Deploys to [Vercel](https://vercel.com) as-is. Set the same environment variables in your Vercel project settings and point them at your production Supabase project.

The AI routes declare `maxDuration = 60`, since ingestion and generation regularly run longer than the default serverless limit.

## Project structure

```
app/
  (marketing)/         landing page, privacy, terms
  (app)/               signed-in app: library, course, chat, study, map, forecast,
                       plan, grade, rooms, voice, viva, live, lore, class, settings
  try/  play/  call/   no-account demo, live quiz join, call links
  api/                 route handlers
components/            one folder per feature; ui/ holds the shadcn primitives
lib/                   ai, ingest, study, srs, rooms, voice, live, lore, class, supabase
agent/                 LiveKit voice agent (deployed separately)
mobile/                Capacitor Android shell
supabase/migrations/   numbered SQL, applied in order
docs/                  plans, testing, migrations
```

## Notes for contributors

- **Rate limits are handled centrally.** `lib/ai/retry.ts` wraps every upstream call with exponential backoff, honours `retry-after`, and retries structured-output failures. Add new model calls through it.
- **Don't put hard length limits in generation schemas.** Models can't count characters, and a `maxLength` in a structured-output schema becomes a hard API failure. Ask for brevity in the prompt and clamp in code.
- **Authorization lives in the database.** New tables need row-level security policies; see `0009` and `0010` for the owner-vs-member patterns.

[docs/](docs) holds the plans, testing and migration notes.

## Android app

`mobile/` is a Capacitor shell that loads the live site, so web deploys reach the app without a rebuild. Rebuild only after native changes (manifest, plugins, `MainActivity`).

- Download: [lorebook.joanathan.in/download](https://lorebook.joanathan.in/download). After a new [GitHub release](https://github.com/JoanathanPS/LoreBook/releases), update `ANDROID_APK` in `next.config.ts`.
- Build: `cd mobile && npm install && npm run apk` (needs Android Studio's JDK). Output: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Google sign-in uses a native plugin (`GoogleAuthPlugin.java`). Each signing key's SHA-1 must be added to the Android OAuth client in Google Cloud.
