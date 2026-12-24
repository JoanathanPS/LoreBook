# Live quiz plan (Kahoot / Wayground style)

> **Status:** Shipped 2026-12-02; it replaced the 1v1 battle. Plan limits are defined but not enforced.

Status: **built 2026-12-02** (code on main; needs migration 0028 + Anonymous sign-ins switched on). Battle math bug moot: battle removed, new game renders maths with `InlineMath`. Decisions below were made by the owner; build them as written.
Replaces the 1v1 Quiz battle (`/battle`).

## Decisions (owner's answers)

| Question | Decision |
|---|---|
| Who is it for | Teacher + class first (projector host screen, 20–60 phones) |
| How players join | **Guest, then save**: PIN + nickname, no account; "Sign up to keep your score" at the end |
| Pacing | **Both modes**: host-paced Live and Self-paced (time window) |
| Old 1v1 battle | **Replace it**: `/battle` redirects, sidebar "Quiz battle" becomes "Live quiz" |
| Question source | **Generate + edit**: AI drafts 10 cited questions from the course, host edits/removes/reorders before starting |
| Who can host | Any signed-in user |
| v1 extras | Leaderboard, streak bonus, sounds + countdown music, explain after each question, results export. Teachers must get marks **easy and simple to download** |

## Bug to fix first (seen in prod screenshot)

`components/battle/BattlePanel.tsx` ~line 260 renders `{choice}` as plain text, so LaTeX shows raw
(`\[ \text{Attention}(Q,K,V)... \]`). Render prompts and choices with `InlineMath` /
`SimpleMarkdown` from `components/study/SimpleMarkdown.tsx`. The new game uses the same renderer.

## How it works

**Host**
1. `/live/new`: pick course (+ optional topics from the Line map stations).
2. AI drafts 10 MCQs, each with correct index, short explanation and citation (doc + page), reusing the quiz generator.
3. Edit screen: edit text/choices/correct answer, delete, reorder, set time per question (default 20s).
4. Choose **Live** or **Self-paced** (with "open until" time), start → 6-digit PIN + QR code lobby.

**Players**
- `/play`: enter PIN + nickname (profanity filter, unique per game). Anonymous Supabase sign-in under the hood.
- Phone: 4 big coloured/shaped answer buttons (accessible: shape + letter, not colour only).
- End: score, rank, "Sign up to keep your score" (converts the anonymous user, keeps history).

**Live mode (host screen, projector)**
- Question + countdown + music → answers lock → reveal: correct answer, cited explanation line,
  bar chart of answer distribution → leaderboard top 5 → next. Podium at the end.
- Host controls: next, skip, pause, end, kick player, mute.

**Self-paced mode**
- Each player runs through questions on their own timer within the window; live leaderboard;
  explanation shown after each answer.

**Scoring** (server-side, cheat-proof)
- Correct: `round(1000 * (1 - elapsed / limit / 2))` → 500–1000 points; wrong/no answer = 0.
- Streak bonus: +100 per consecutive correct, cap +500.
- Elapsed computed from server `now()` minus `question_started_at` (live) or the player's own served-at time (self-paced).

**Teacher results** (`/live/[id]/results`)
- Simple table: name, marks (e.g. 7/10), score, rank. Per-question % correct (shows weak topics).
- One click **Download marks (CSV)**: name, marks, total, % and per-question correct/incorrect. Also a plain "Copy marks" for pasting into a sheet.

**Sounds**: lobby loop, countdown tick, reveal, podium. Generated with Web Audio API (no licensing), host screen only, mute toggle remembered.

## Technical approach

- **Guests**: Supabase **anonymous sign-ins** → real `auth.uid()`, RLS still works. Conversion via `updateUser({email})` / `linkIdentity`.
  Anonymous users must not reach the rest of the app: middleware/`PRIVATE_PATHS` must keep them to `/play` only (check `is_anonymous` claim).
- **Migration `0028_live_quiz.sql`**:
  - `live_games` (id, host_id, course_id, pin unique while active, mode live|self, status lobby|question|reveal|finished, current_index, question_started_at, opens_until, created_at)
  - `live_questions` (game_id, idx, prompt, choices jsonb, correct int, explanation, citation jsonb, time_limit) — **players never select `correct`/`explanation` before reveal**; expose via security-definer RPCs only.
  - `live_players` (id, game_id, user_id, nickname, score, streak, joined_at; unique (game_id, nickname))
  - `live_answers` (player_id, idx, choice, elapsed_ms, points; unique (player_id, idx))
  - RPCs: `create_live_game`, `join_live_game(pin, nickname)`, `advance_live_game` (host), `submit_live_answer` (scores server-side), `get_live_results` (host).
  - Add tables to `supabase_realtime`.
- **Realtime**: postgres_changes on `live_games` row for state; broadcast channel for live answer counts. Free tier (200 concurrent, 100 msg/s) is enough for a class of 60.
- **Routes**: `/live` (my games), `/live/new`, `/live/[id]/edit`, `/live/[id]/host`, `/live/[id]/results`, `/play`, `/play/[gameId]`. `/battle*` → redirect to `/live`. Remove `app/api/battle`, `components/battle/*` once replaced (keep `battle_sessions` table, read-only).
- Rate limits: PIN guessing (join RPC throttled), quota on question generation (existing usage quotas).

## Build order

1. Fix math rendering in battle (ship immediately).
2. Migration 0028 + RPCs + RLS tests.
3. Host: create → generate → edit → lobby (PIN, QR).
4. Live mode: host screen + phone screen + reveal/leaderboard/podium.
5. Self-paced mode.
6. Teacher results page + CSV download.
7. Extras: streaks, sounds, explanations polish; sidebar rename; `/battle` redirect.
8. Playwright e2e: host + 3 player browser contexts, play a full live game, check scores and CSV.

## Owner to do before building

- Supabase dashboard → Authentication → Sign In / Providers → enable **Anonymous sign-ins** (consider enabling CAPTCHA there too).
- Run migration 0028 when handed over.
- Owner's working style: push straight to main (no PRs), terse caveman replies, no Co-Authored-By lines.

## Plans and limits (decided 2026-12-02, NOT enforced yet)

No paying users yet, so every game is unlimited up to the technical ceilings.
The numbers live in `lib/live/plans.ts`; flip `ENFORCE_PLAN_LIMITS` to turn them on.

| Plan | AI-drafted questions per game (Z) | Players per game (X) |
|---|---|---|
| Free | 10 | 40 |
| Classroom (paid) | 30 | 100 |
| School (paid) | 50 | 200 |

Hand-written questions don't count towards Z (max 50 per game either way).

### What the numbers rest on

**Supabase (Free plan, what we're on):**
- Realtime: 200 concurrent connections for the *whole project*, 100 messages/s, 2M messages/month.
  Pro: 500 concurrent, 500 msg/s, 5M/month.
- One phone = one connection while in a game. So on Free, at most ~4 classes of 40 can play at the same moment
  (plus their hosts). That is why Free gets 40 players, and why 200 is the hard ceiling (`join_live_game`).
- Messages per live game ≈ 4 × players × questions (status changes to every phone, plus answers and score
  updates to the host). A 40-player, 10-question game ≈ 1,600 messages, so 2M/month ≈ 1,200 such games.
- Database: 500 MB on Free. A game is a few KB (questions + one row per answer), so storage isn't the limit.

**Our own limits:**
- Groq (question drafting): per-minute token limits on our key. Drafts run 10 questions per call, at most
  3 calls in parallel (`lib/live/generate.ts`), ~15 s for 10 questions, ~25 s for 50.
- App quota: each draft counts as one generation (`QUOTA_GENERATIONS_PER_HOUR`, default 20/hour per user).
- `/api/live` may run 120 s on Vercel.

**When to switch limits on:** when realtime connections regularly pass ~150, or the monthly message count
passes ~1.5M, move Supabase to Pro and start charging for Classroom/School.

## Guest who already has an account (migration 0029)

"Sign up to keep your score" with an email that's already registered: the guest gets a one-time claim token
(`create_live_claim`), signs in to the real account at `/login?redirectTo=/live`, and `/live` redeems it
(`claim_live_guest`), moving their `live_players` rows to the real account. Nothing is deleted.

## Question maker (2026-12-02)

`/live/new` has three sources, all ending in the same edit screen:
- **From a course**: cited questions from the course sources (Line map topics optional).
- **From a topic**: the teacher types a topic (and who it's for); no files needed, no citations.
- **Import questions**: paste or upload CSV/TXT/Markdown in any layout (Kahoot/Quizizz/Forms exports,
  worksheets, plain lists). AI finds the questions; where no answer is marked it works one out and the editor
  flags it "AI picked this answer. Check it."

Settings asked up front: number of questions (5–50), seconds per question (5–120), difficulty
(easy/medium/hard/mixed), language. Drafts run 10 per model call, 3 calls in parallel.

**Models (all Groq, one free key):** `openai/gpt-oss-120b` drafts questions (quality matters);
`openai/gpt-oss-20b` reads imports and writes host explanations (extraction and short text, faster and
lighter on rate limits). Free alternatives if Groq limits bite: Gemini 2.5 Flash-Lite (free tier, we already
hold a Gemini key for embeddings), Cerebras (free tier, also hosts gpt-oss-120b), OpenRouter `:free` models
(low daily caps). Switching is one line per call via the AI SDK provider.

## Host extras

- **Auto-next**: after a reveal, move on after 5/10/15/30 s (set in the editor). "Stay here" stops it for that
  question; asking for an AI explanation stops it too.
- **Explain with AI** on the reveal: 3–4 sentences on why the answer is right and why the most-picked wrong
  answer is tempting. Saved on the question (`ai_explanation`), so it costs one call ever, and phones show it
  on their reveal too.
- **Who can join** (editor): anyone with the PIN (guests) / LoreBook accounts only / class list (teacher
  pastes names; players must type a name on it, each name joins once).
- **Stop new joins** button in the lobby.

## Stopping copying: plan for discussion

The problem: phones sit side by side, and in live mode everyone answers the same question at once.

| Idea | Status | Trade-off |
|---|---|---|
| Shuffle answer order per phone | **Built** (editor toggle, off by default) | Neighbour's shape/colour/letter means nothing. They can still read the answer text off a screen. Projector shows only the question while answering. |
| Shuffle question order per player (self-paced) | **Built** (same toggle) | Neighbours are on different questions. Results still line up per question. |
| Correct/wrong only revealed at the reveal (live) | **Built** from day one | A player who answered can't tell others whether they were right. |
| Question pool: draft 2–3× the questions, each player gets a random subset | Proposed | Strongest for self-paced homework. Live mode needs everyone on one question for the projector, so live would only use it if the projector stops showing questions. Marks become "x of N asked", which teachers may find odd to compare. |
| Variants: same question, different numbers (maths/physics) | Proposed | AI can generate "same question, different numbers" sets. Stops copying a final answer; needs checking per variant. |
| Hide answer text on phones (shapes only, text on projector) | Proposed, as a live-mode option | Classic quiz-show style; with shuffle off, copying the shape is trivial, so pair it with "shapes in a different position per phone". |
| Short answer instead of multiple choice | Later | Can't be copied by glance; needs AI marking (we have grading code). |

Suggested next step: question pool + variants for self-paced, and "shapes only on phones" for live.

## Time limits (so free tiers last)

| Thing | Limit | Where |
|---|---|---|
| Live game (PIN, QR, phones listening) | Ends 3 h after the lobby opens | `open_live_game` sets `expires_at`; cron finishes it |
| Self-paced game | Open at most 14 days, then closes | `open_live_game` |
| Expired games | Finished every 15 min by pg_cron `expire-live-games`, freeing the PIN | migration 0030 |
| Phones after the game | Stop realtime + polling once finished | `PlayerGame` |
| Host screen after the game | Stops polling once finished | `HostStage` |
| Join attempts | 10/min per user, rows kept 1 h | `join_live_game`, cron |
| Guest claim tokens | 1 day | `live_claims`, cron |
| Question per game | 50 max; import reads 60k characters max | `save_live_questions`, `/api/live` |
| Players per game | 200 | `join_live_game` |
