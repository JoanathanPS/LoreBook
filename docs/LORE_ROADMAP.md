# LoreBook roadmap: from study tool to study network

> **Status:** Mostly shipped: the Lore, friends, referrals and leaderboards, video sources and recording, viva, voice tutor, study rooms, professor model, answer coach, hour plan, decay map, syllabus-first courses, teacher view. The 'own model' phase has not started.

Written 2026-12-02. Live quiz is separate (`docs/LIVE_QUIZ_PLAN.md`).

## What the big players do (checked their sites 2026-12-02)

| Tool | Users (claimed) | Headline features |
|---|---|---|
| **Turbolearn** (turbo.ai) | 10M | Upload PDFs/YouTube/recordings → notes, quizzes, podcasts; **AI lecture notetaker**; study with friends; premade AP guides; collaborative docs; mobile app |
| **Knowt** | 9M | **Exam Predictor & Plan** (same idea as our forecast!), live record class, YouTube, **import from Quizlet/Kahoot/Wayground**, Chrome extension, AP/SAT practice rooms, score projections, teacher side |
| **StudyFetch** | 9M | Study plan, "Sparky" tutor, **Live Lecture** notes in real time, **Roleplay** (talk to AI characters), **Arcade** games, NVIDIA K-12 partnership |
| **NotebookLM** (now "Gemini Notebook") | — | Grounded chat, **Audio Overviews**, public notebooks; free and backed by Google |
| ChatGPT Study mode / Gemini Guided Learning | huge | Socratic tutoring, free |

**Takeaways**
- Upload → notes/flashcards/quiz is table stakes. Everyone has it, and so do we.
- Everyone has **lecture recording** and **YouTube import**. We don't: parity gap #1.
- Knowt already sells an "exam predictor". Ours must be clearly better: built from *your university's past papers*, cited, with mock papers marked against the scheme.
- All of them are US/AP-first. **Nobody is built for Indian university exams**: vivas, 2/5/10-mark answer formats, internal assessments, seniors' notes, students who live on WhatsApp and Instagram. That's the opening.
- The moat isn't the model. It's **network + data**: your batch, your seniors, your professor's papers.

## The Lore (new tab)

"Lore" = the backstory everyone in your batch knows. **The Lore tab is your course's shared memory**: the social layer no competitor has.

A feed per course/college, with sections:
1. **Seniors' lore**: notes, past papers and "what actually came in the exam" uploaded by seniors from the same college + course code. Upvotes, and it feeds the forecast.
2. **Batch pulse**: anonymised top questions your classmates asked this week ("38 people asked about Carnot cycle"). Shows what's confusing before the exam.
3. **Lore drops**: one daily card/question per course (5 seconds), streaks.
4. **Friends**: who's studying now, streaks, challenge to a Live quiz.
5. **Live now**: live quizzes and study rooms open in your course.

Privacy: course-group scoped (same rule as shared course lore today), anonymised counts, opt-out per user.

## Small, high-leverage (build first)

- **Friends** (in Account): add by username/link/QR, accept/decline, see streak + what they're studying (opt-in), "challenge" button. Table `friendships(user_a, user_b, status)`.
- **Referral**: personal invite link `lorebook.joanathan.in/r/<code>`. Both get a reward that costs us little (extra daily AI quota for 30 days, a profile badge). Track `referrals(referrer, referee, rewarded_at)`. Leaderboard of top inviters per college.
- **Share cards**: Instagram-story image of a streak, quiz podium or "forecast says Unit 3 is 82% likely". Free marketing, using the OG image pipeline we already have.

## Parity (so nobody leaves for a competitor)

- **Lecture recorder**: record in browser (PWA) → transcript → notes cited to the **timestamp**. Groq Whisper is cheap and fast.
- **YouTube import**: paste a link → transcript → becomes a source with timestamp citations.
- **Audio overview / podcast** of a course or topic (we have reels, so extend it).
- **Import**: Quizlet sets, Kahoot/Wayground quizzes into Live quiz.
- **PWA install + push notifications** (review reminders, Lore drops).

## Newer than anyone (the "biggest AI workplace" bets)

Owner decisions 2026-12-02: Viva mode becomes the signature feature, with its own tuned model later. WhatsApp/Telegram bot **dropped** (it's just a copy of chat on another app and pulls users away from LoreBook). Study rooms become Discord-style voice. Night-before mode becomes an upgrade to the existing exam plan.

### 1. Viva mode (signature feature, own model later)

Feels like an AI interview, but it's an **examiner**, not a job interview: it knows your syllabus, your notes and your teacher's past papers, and its goal is to find out what you actually understand.

**Flow**
1. Pick a course, then units or Line map stations, then a style: *Friendly internal*, *Strict external*, or *Rapid-fire*. Pick a length: 5 / 10 / 20 min.
2. Voice session (push-to-talk or hands-free). The examiner asks an opening question from the syllabus.
3. **Follow-ups that adapt**: a weak answer gets a simpler probe ("What does the denominator represent?"); a strong answer gets something harder ("Now what if the process is irreversible?"). It interrupts if you ramble, like a real external examiner.
4. The examiner can ask you to **draw/write**: phone camera or whiteboard upload, graded by the existing photo grading.
5. **Report card** at the end:
   - Score per station
   - Strongest/weakest concepts
   - Every wrong or shaky claim **quoted from the transcript and cited to the page** in your notes that has it right
   - Filler words and confidence (speech pace, "umm" count, long pauses)
   - "Practise these 3 next" → updates the Line map and exam plan.
6. Replay: transcript with audio, click any examiner remark to see the source.

**Tech v1 (no custom model yet)**
- Speech-to-text: Groq Whisper (fast, cheap) streaming in chunks; later a realtime STT.
- Brain: an LLM with a strict examiner prompt + retrieval from course chunks + a **rubric per question** (expected points, generated from notes/mark schemes before the viva starts, so grading is consistent).
- Text-to-speech: browser `speechSynthesis` for v1 (free); upgrade to a natural TTS voice (e.g. Gemini/ElevenLabs/Cartesia) on a paid tier.
- State machine on the server: ask → listen → evaluate against rubric → choose follow-up (probe / harder / move on) → report. Turn latency target under 1.5s.
- Tables: `viva_sessions` (course, style, duration, scores), `viva_turns` (question, rubric, transcript, audio path, evaluation, citations).

**Data flywheel (do from day 1, for the model later)**
- With explicit consent ("Help improve LoreBook's examiner"), store each turn: question, rubric, student answer transcript, model evaluation, and **user feedback** ("this grade was unfair", corrected score).
- Teachers using Viva in class can **override grades**. Those overrides are the gold labels.
- Build an internal review page to fix bad questions/evaluations, which makes the data cleaner over time.
- This dataset (examiner questions + follow-up choices + rubric grading, for Indian university subjects) is something nobody else has. It's what we fine-tune on later; see **Model phase** below.

### 2. Professor model

Learns *your teacher's* style from their past papers and mark schemes: which units they repeat, how they phrase questions, what they deduct marks for. Forecast, mock papers, Viva questions and grading all use it. Competitors predict from your notes; we predict from the examiner.

### 3. Answer-writing coach

Teaches 2/5/10-mark answer structure (intro, definition, diagram, points, example, conclusion) per university format, and grades handwritten answer photos against it. Builds on the existing photo grading. Shows a model answer for the same question, cited.

### 4. Study rooms (Discord-style, voice only)

A **server per course/college** with channels: `#general` (text), voice rooms like `Study Hall 1`, `Exam cram`, and a stage-style **presenter mode**.

**Features**
- Voice only (no video): lower bandwidth (good for Indian mobile data), less awkward, cheaper.
- Presence: who's in which room, what they're studying, mute/deafen, push-to-talk.
- **Presenter mode**: one person shares their screen or a LoreBook page (Line map, notes, a question); others listen and raise a hand to speak. Good for seniors teaching juniors, or a group explaining a topic before an exam.
- **LoreBook in the room**: shared AI chat everyone sees, "ask the room" (AI answers from the course notes, cited), pomodoro timer synced for everyone, launch a Live quiz from the room.
- Moderation: room owner can mute/kick; report button; rooms scoped to course members (same as shared course lore).

**How we host it** (we don't run media servers ourselves at first)

| Option | What it is | Cost | Verdict |
|---|---|---|---|
| **LiveKit Cloud** | Managed WebRTC SFU, React SDK, audio rooms, screen share, server-side tokens | Free tier, then pay per participant-minute | **Pick for v1.** Best SDK, easy Next.js integration, scales without ops |
| Self-hosted LiveKit | Same open-source server on our own VPS (Hetzner/DigitalOcean, ~$5–20/mo) | VPS + bandwidth | Switch to this once usage grows and cloud costs bite |
| Cloudflare Realtime (Calls) | Cloudflare's SFU | Generous free egress, then cheap | Good backup; lower-level API, more work |
| Daily.co | Managed video/audio API | Free minutes/month, then per minute | Fine, but LiveKit's open-source exit is better |
| Jitsi embed | Drop-in iframe | Free (public server) or self-host | Fastest hack, but ugly and no control: avoid |

- Flow: Next.js API route checks the user is a course member, then mints a **LiveKit access token** (room = course channel). The client joins with `@livekit/components-react`. Presence and text chat go through Supabase Realtime (already used).
- Voice is peer → SFU → peers. Nothing goes through Vercel, so serverless limits don't matter.
- Recording is off by default; presenter sessions can be recorded (with a notice) and become a **source with timestamp citations**, reusing the lecture recorder pipeline.

### 5. Exam plan upgrade: time-based (replaces "night-before mode")

The plan already works by date (`courses.exam_date`, `/plan` Timetable, `lib/study/exam-plan.ts`). Upgrade it from days to **hours**:

- **Availability**: user sets study hours per day (weekday vs weekend presets, block out busy days), plus the **exam time**, not just the date.
- **Hour-level schedule**: each day split into sessions (e.g. 45 min study + 10 min break), assigned stations by forecast likelihood × weakness × time left. Shows "Today: 3h 20m planned".
- **Final-hours mode**: when under 24h is left, it switches automatically to a cram path: highest-likelihood weak stations first, formula/cheat sheet, one timed mock section, a sleep reminder. "I have 6 hours" works as a manual trigger too.
- **Improvement plan after each session**: did the quiz/viva/flashcards go well? The plan re-balances (missed sessions roll forward, mastered stations drop out, weak ones get extra slots). A weekly "what improved" summary: mastery up X%, stations moved from *study* to *ready*.
- **After the exam**: user enters marks / how it went, which feeds the professor model and next semester's forecast.
- **Reminders**: push notification (PWA) for the next session; calendar export (.ics / Google Calendar).

### 6. Memory-decay Line map

Stations fade as you forget (spaced repetition data), so you can see what's slipping and fix it in one tap.

### 7. Teacher view (B2B)

Class dashboard of weak topics from batch pulse, Live quiz and Viva results. The teacher uploads the material once and the whole class gets LoreBook, can run vivas for the class and override grades (which also feeds Viva data).

### 8. Syllabus-first courses (course templates by university code)

Owner decision 2026-12-02: **yes, build this.** Courses start from the *syllabus*, not from a PDF.

- A course = **university + regulation + course code**, e.g. "Anna University · R2021 · CS3491 Artificial Intelligence and Machine Learning". Search or pick when creating a course; free-text still works.
- **Template** (shared, one per code): official syllabus units and topics, hours/marks per unit, recommended textbooks, past papers, exam pattern (Part A 2-mark ×10, Part B 13-mark ×5, …). Built once, reused by every student taking that course.
- **No PDF needed to start**: syllabus topics become Line map stations immediately. Chat, flashcards, quizzes, Viva and the forecast work from the syllabus plus general knowledge, with an honest label: **"From general knowledge, not your notes"** (different citation style) vs **"From your notes, p. 12"**. Uploading notes upgrades answers to cited ones; uploading past papers sharpens the forecast.
- **Open sources per topic**: link open textbooks (OpenStax, NPTEL lecture transcripts, university open courseware) as optional sources so even "no PDF" answers can cite something real.
- **Where templates come from**: (1) parse official syllabus PDFs from university sites (Anna Univ, VTU, Mumbai Univ, JNTU, …) with an LLM into units/topics, reviewed in an admin page; (2) a student uploads their syllabus PDF and it becomes a draft template for that code; (3) seniors add past papers. Templates are versioned by regulation year.
- **Exam pattern drives everything**: mock papers match the real pattern, the answer-writing coach uses the real mark split, the forecast weights units by marks.
- **Past papers become part of the template**, not a per-upload checkbox (see next point).
- Feeds **The Lore**: everyone on the same code is in the same lore/feed automatically.

**Fix: the "This is a past exam paper (sharpens the forecast)" checkbox** (`components/library/UploadDropzone.tsx` ~line 172) feels random. Replace it with **auto-detection**: on ingest, classify the document (exam paper vs notes/slides/textbook) from layout cues (question numbering, "Part A", marks in brackets, "Time: 3 hours"). Show a small chip on the source ("Past paper · used for forecast") the user can switch off. Past papers also have their own drop slot in the course hub's exam section ("Add past papers").

### 9. Voice tutor (1-on-1 "person AI")

Owner decision 2026-12-02: a ChatGPT-style 1-on-1 tutor, **voice first, less text**. The text chat takes 3–6 s to answer, so it doesn't feel like talking to a person.

- Talk naturally, interrupt it mid-sentence (barge-in), and it answers in **under ~1 s**. It speaks short answers, puts formulas/diagrams on screen as a live transcript card, and cites notes on screen while speaking.
- Knows your course (syllabus + notes retrieval), your weak stations and your exam date. Can quiz you out loud and switch into Viva mode.
- **Languages**: English, Tamil, Hindi and code-mixed ("Tanglish/Hinglish") speech. Explains in your language, keeps technical terms in English.
- **Tech**: a speech-to-speech realtime model, not STT → LLM → TTS chained (that's where the 3–6 s comes from). Use **Gemini Live API** (native audio, we already have a Gemini key, supports Tamil/Hindi) through **LiveKit Agents** (same LiveKit project as study rooms). The agent calls a retrieval tool against our Supabase chunks mid-conversation.
- Same voice stack powers Viva mode and study-room "ask the room": build it once.

### Owner setup for voice (do now; nothing else needed yet)

1. Sign up at **cloud.livekit.io** (free tier) → create a project → copy **URL, API key, API secret**.
2. Add them to Vercel (Production + Preview) and `.env.local` as `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
3. In Google AI Studio, check the existing Gemini key can use the **Live API** model (and turn on billing before real users, since the free tier trains on data).
No backups and no other providers until there are real users.

## More suggestions

- **Analytics first** (PostHog, free tier): needed to know what to build next and to pitch colleges.
- **Phone app: later.** Owner decision 2026-12-02: no native app or PWA polish until the web app is complete; then wrap it (Capacitor/Expo), which is easier once features stop moving.
- **Doubt threads with seniors**: post a doubt in The Lore, AI answers first (cited), and a senior can verify or correct it. Verified answers earn karma.
- **Karma + profile**: streaks, verified answers, referrals, viva scores → a public profile/college leaderboard. Gives people a reason to come back daily.
- **Study wrapped**: end-of-semester "your semester in LoreBook" share story (hours, best station, viva score). Very shareable.
- **Accessibility**: read-aloud for every answer, dyslexia-friendly font toggle (Tamil/Hindi now live in the voice tutor).
- **Paid tier hooks** (later): Viva minutes, natural TTS voice, bigger uploads, teacher seats.

## Suggested order

| # | What | Why now |
|---|---|---|
| 0 | Live quiz | In progress in another session |
| 1 | Analytics + friends + referral + share cards | Small; growth loop before the LinkedIn launch |
| 2 | The Lore tab v1 (seniors' lore, batch pulse, Lore drops, friends) + course templates | Network effect, unique |
| 3 | Exam plan time-based upgrade | Builds on existing code, high daily value |
| 4 | Viva mode v1 + consented data logging | Signature feature; starts the dataset early |
| 5 | YouTube import + lecture recorder | Parity: the #1 thing competitors advertise |
| 6 | Study rooms (LiveKit Cloud) with presenter mode | Social layer for exam season |
| 7 | Professor model, answer coach, decay map, teacher view | After real usage data |
| 8 | **Model phase** | After the app phases above are done |

## Model phase (last)

Done after the app phases, written up in its own `docs/MODEL.md` at that point. Outline:
- Goal: our own examiner model (Viva questioning, follow-up choice, rubric grading) tuned for Indian university subjects, better and cheaper than a general LLM with a prompt.
- Data: consented Viva turns, teacher grade overrides, user "unfair grade" feedback, mock-paper marking, cleaned through the internal review page.
- Approach to evaluate then: fine-tune an open model (Llama/Qwen/Gemma class) with LoRA, and later preference tuning on teacher overrides. Eval set = held-out teacher-graded vivas; ship only if it beats the prompted baseline.
- Hosting: Groq/Together/Fireworks fine-tune hosting or our own GPU, whichever is cheaper at the usage we have.

Measure from day 1: sign-ups, D1/D7 retention, referrals per user, questions asked, viva sessions, forecast views (needs analytics).

## Session groups (one Claude session each)

Owner decision 2026-12-02: one session per group, so each only reads its own part of the codebase. Each session **discusses and agrees a plan with the owner before building**. Push straight to main (no PRs), caveman replies, no Co-Authored-By lines.

| Session | Covers (sections above) | Main code areas |
|---|---|---|
| **A. Growth & social** | Analytics (PostHog), friends, referral, share cards, karma/profile/leaderboard, Study Wrapped | `app/(app)/settings`, `components/settings`, `app/opengraph-image.tsx`, `lib/quota.ts`, `supabase/migrations` |
| **B. Syllabus & The Lore** | §8 syllabus-first courses + templates, past-paper auto-detect (checkbox fix), The Lore tab, doubt threads, batch pulse, Lore drops | `lib/actions/courses.ts`, `app/(app)/library`, `app/(app)/course`, `components/library`, `lib/ingest`, `lib/study/line-map.ts`, `lib/study/forecast.ts`, `components/app/AppShell.tsx` |
| **C. Voice AI** | §9 voice tutor, §1 Viva mode, §4 study rooms (LiveKit) | new `lib/voice`, `app/(app)/voice`, `lib/chat` (retrieval), `lib/grade` (photo grading), `lib/ai` |
| **D. Exam plan & professor model** | §5 hour-based plan, §2 professor model, §3 answer-writing coach, §6 decay map | `app/(app)/plan`, `components/plan`, `lib/study/exam-plan.ts`, `lib/study/forecast.ts`, `lib/srs`, `lib/grade` |
| Later | Teacher view, YouTube import + lecture recorder, phone app, **Model phase** | — |

Overlap to watch: B and D both touch `lib/study/forecast.ts`. B owns past-paper detection; D owns the forecast weighting. Pull main before pushing.
