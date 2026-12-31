# Testing signed-in features

A fixed set of test accounts on `@lorebook.test`, seeded with enough data to
exercise every signed-in feature, plus one Playwright smoke spec per area.
Safe on prod: everything lives under `@lorebook.test` and the reset deletes
only that domain.

## Seed (or reset to a known state)

```bash
unset GEMINI_API_KEY   # a stale shell value would override .env.local
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/seed-test-env.ts
```

- Idempotent. First run waits for the prod ingest worker to read 4 PDFs
  (about 2–5 min); later runs reuse them and take ~20 s.
- Every run wipes and rewrites the mutable data (cards, mastery, friends,
  referral, lore, live game, plan sessions, gradings, voice sessions).
- Passwords are generated once and kept in `.env.test.local` (gitignored, via
  `.env*`). Never paste them anywhere. Course/game ids are written there too.
- AI spend per fresh seed: two line maps + one examiner profile (Groq).

## Delete everything

```bash
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/reset-test-env.ts
```

Deletes every `@lorebook.test` auth user (rows cascade) and their storage
folders, including throwaway accounts from the older e2e specs. Shared Lore
drops (one per course code per day) stay.

## Run the smoke specs against prod

```bash
PLAYWRIGHT_BASE_URL=https://lorebook.joanathan.in npx playwright test tests/e2e/smoke
```

Without `PLAYWRIGHT_BASE_URL` Playwright runs them against `npm run dev`.
Specs skip themselves when `.env.test.local` is missing. In a new spec, sign
in with `loginAs(page, "classmate")` from `tests/e2e/helpers/login.ts`
(`pageAs(browser, role)` for a second person, `adminClient()` to arrange state).

## Roles

| Role | Email | What it has | Tests |
| --- | --- | --- | --- |
| owner | `owner@lorebook.test` | `CS3491 AI & ML` (Anna Univ R2021 syllabus, exam in 21 d, 2 past papers, examiner profile, line map with mastery checked 3–20 d ago, overdue flashcards), `Biology (PDF)` (sample.pdf, exam in 35 d), study hours, 2 friends, a pending request from stranger, referred classmate (bonus active), 3-day Lore drop streak, upvoted senior's paper, a verified doubt | settings/friends/leaderboard, plan + decay map, `/grade`, voice token |
| classmate | `classmate@lorebook.test` | same college, own CS3491 course, member of owner's Biology course, top of the live quiz | Lore verify + upvote, rooms token |
| senior | `senior@lorebook.test` | same college, CS3491 course with a 2022 past paper shared to the Lore, an open doubt | content for the Lore |
| teacher | `teacher@lorebook.test` | `role: teacher`; owns class `CS3491 Class` (code in `TEST_CLASS_CODE`, class list Test Classmate 21CS001 claimed + Test Owner 21CS002 not joined, classmate a member, a flashcards assignment, classmate's mock answer 3/5 and a viva to re-mark); hosted the finished "CS3491 Unit 1 warm-up" (4 players) in that class | live quiz results / podium, teacher view |
| stranger | `stranger@lorebook.test` | other college, no shared course | access refused (lore, rooms, voice) |

College for owner/classmate/senior/teacher: `Lorebook Test Institute of Technology`.

## Specs (`tests/e2e/smoke`)

| Spec | Checks | Side effects |
| --- | --- | --- |
| `social` | friends, request, invite stats, leaderboard tabs, `/u/lbt_owner` | none |
| `lore` | classmate clicks "Looks right" and upvotes; stranger has no group | resets its own reply/vote first |
| `plan` | exams, today's route, week; decay map faded stations + examiner card | none |
| `grade` | uploads `tests/fixtures/handwritten-answer.png`, gets marks | one Gemini vision + grading call |
| `live` | teacher results, owner's played list | none |
| `rooms` | member gets a LiveKit token; stranger refused | may create default channels |
| `teacher` | class dashboard roster/results, marks CSV, assign a viva → classmate sees it + privacy panel, re-mark → classmate sees it, stranger 404/403 then joins by code | removes its assignment, re-mark and the stranger's membership |
| `voice` | token minted (nobody joins, agent never starts); stranger 404 | deletes its voice session |
| `video-sources` | Reels message; YouTube link → timestamped transcript, transcript link opens the embed at `start=`; `.mov` cut into audio in the browser; direct mp3 link read by ffmpeg on the server; sign-in page link refused; recorder (fake mic plays `tests/fixtures/lecture.wav`) pause/resume/save | Whisper on ~1.5 min of audio; deletes the sources it adds. The YouTube test needs `SUPADATA_API_KEY` on Vercel: YouTube bot-checks Vercel's IPs |
| `syllabus` | the Depot asks stranger for a syllabus once: pasted vstudy page → course; "Not now" is remembered | deletes its `ZZA…` courses and drafts, clears the "asked" flag |
| `chat-upload` | chat recognises a course list, a pasted list and notes for another course, and asks first; the card survives mid-chat | one chat answer; deletes its `ZZA…` courses and drafts |
| `settings` | Save profile finishes on repeated tries; senior sends and cancels a friend request to stranger | removes the senior/stranger friendship |
| `devices` | sign one device out from another; account menu links | ends stranger's sessions |

Regenerate fixtures: `scripts/make-grade-fixture.ts` (handwriting PNG),
`scripts/make-e2e-fixture.ts` (sample.pdf).
