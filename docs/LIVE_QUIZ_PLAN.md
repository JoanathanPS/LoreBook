# Live quiz plan (Kahoot / Wayground style)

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
