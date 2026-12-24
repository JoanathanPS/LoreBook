# Rebuild plan: map, forecast, plan, library, demo

> **Status:** Shipped 2026-11-30: Line map, Exam Forecast, plan, course hub and /try.

Written 2026-11-30. Everything here fits the "Syllabus Transit Map" world: each course is a colored line, concepts are its stations. Old code is deleted, not patched.

---

## 0. Quick fixes (first, small)

| Problem | Cause | Fix |
|---|---|---|
| Chat "…" menu glitches and overlaps Maths | The menu is drawn inside the sidebar's scroll area, so it gets clipped and sits on top of the next course | Draw it in a floating layer positioned from the button, close it on scroll, outside click and Escape |
| No theme toggle on the landing page | Only the app sidebar has one | Add the same sun/moon button to the landing nav |
| Predictor page shows two big empty circles | Leftover styles on the "Exam-week plan / Grade an answer" links | Gone with the predictor rebuild (section 3) |

---

## 1. "Quiz accuracy over time" chart

**Now:** points are spaced by attempt number, not date. There are no axes, no labels and no percentages, and one quiz shows as a single lonely dot.

**Rebuild:**
- X axis is real dates (last 30 days), Y axis is 0–100% with marks at 50% and 80%.
- One line per course in that course's line color, plus a thin 3-quiz rolling average.
- Hover or tap a point: quiz name, date, score.
- With fewer than 3 quizzes, show a plain summary ("1 quiz, 60%") and a "Take a quiz" button instead of a near-empty chart.

---

## 2. Concept map → **Line map**

**Now:** a react-flow node graph (≈1,100 lines) with dropdown panels, which is hard to read and doesn't tell you what to study.

**New idea:** the course drawn as a real transit line.
- **Stations** are the course's main topics, in learning order: prerequisites come first, so the line reads left to right like a syllabus.
- **Branches** drop off each station for its subtopics.
- **Station size** = how likely the topic is in the exam (from the existing exam-weight data).
- **Fill** = your mastery: hollow (not started), half, solid (mastered). You can see at a glance how far down the line you are.
- **Click a station** to open a side panel with:
  - a one-line explanation
  - the pages in your documents where it appears (as citation chips)
  - your mastery
  - three actions: *Ask about this* (opens a chat with that question), *Quiz me* (3 quick cards) and *Mark as known*
- **Phone:** the line runs top to bottom.
- **Data:** reuses the existing concept generator and tables; no new AI cost. The current `ConceptGraph*`, `ConceptNode`, `ConceptContents` and react-flow are deleted.

---

## 3. Exam predictor → **Exam Forecast**

**Now:** only works if you upload past papers and tick "exam paper", so for almost everyone it says "No recurring concepts found".

**New idea:** a departures board for your exam, which works from day one.
- **The board:** each row is a likely exam topic, with:
  - **likelihood** (%)
  - **your readiness** (from mastery)
  - **why**, with evidence: "covered in 4 of your lectures (p. 12, p. 40…)", "in 2 past papers", "marked as core by the course outline"
- **How likelihood is scored,** from three signals:
  1. How much of your material covers the topic (counted from your documents, no AI call).
  2. Exam weight from the course outline (already stored).
  3. Past papers, when you have them; these count the most. Without them the board still works, and says it's less certain.
- **Board order:** high likelihood and low readiness first, i.e. what to study now.
- **Mock paper:** one button generates a 5-question exam in that style from your material. Answer by typing or with a photo (reusing the grading feature), get marks per question with cited pages, and readiness updates. This is the one AI call, behind the existing quota.
- **Deleted:** the current predictor view, drill-deck route and the old page.

---

## 4. Exam plan for **all courses**

**Now:** one plan per course, so a student with four exams juggles four separate plans.

**New:** one `/plan` page.
- **Your exams:** a date for each course, editable inline.
- **Today's route:** a single daily list mixing all courses, 3–5 stops per day, colored by course. Each stop is a concrete task (review 12 cards, take the mock paper, read p. 40–52).
- **The week ahead:** a strip showing load per day, so you can see crunch days coming.
- Courses whose exam is closest and where you're weakest get more stops.
- Reuses the existing scheduling maths in `lib/study/exam-plan.ts`, extended to share one daily limit across courses.
- The per-course plan page is removed; the sidebar's "Exam plan" link goes to `/plan`.

---

## 5. Library → **courses list + course hub**

**Now:** a big upload box, then long expandable "volume" cards with every document and artifact inside, which is cluttered.

**New:**
- **`/library`** is a clean list of your courses. Each row shows:
  - the line color
  - the course name
  - sources (count and status)
  - mastery
  - members
  - when it was last studied

  There is a "New course" button, and you can **drop files anywhere on the page** to add them (it asks which course).
- **`/course/[id]`** is the new **course hub**:
  - a header in the course color with *Ask* (chat), *Line map*, *Forecast*, *Invite*
  - **Sources:** a table of documents with type, pages, status and progress, who added it, plus open, retry and delete actions
  - **Practice:** flashcard decks, quizzes, summaries and reels as compact tiles, with a "Make new" menu
  - **Members:** who's in the course, plus the invite link
- The course name in the sidebar opens the hub, and its chats sit under it as now.
- **Deleted:** `Volume`, `LibraryUploadLead`, the volume-card markup and the old library styles.

---

## 6. **Try it** without an account

**What a visitor sees:** a "Try it" button on the landing page opens `/try`, a full app view of a ready-made sample course (Thermodynamics).
- Everything is pre-built and costs nothing: the sidebar, a sample chat with cited answers, the line map, the forecast board and a flashcard deck. Visitors can click through all of it.
- They can ask **2 live questions** of the sample course, answered by the real AI with citations.
- After the second, the message box turns into "Sign up free to keep going, and add your own material".

**Limits** (server-side, not just in the browser):
- 2 questions per visitor per day, tracked by a hashed IP plus a signed cookie in a new `demo_usage` table.
- A site-wide cap of 300 demo questions per day, so the free AI tiers can't be drained.
- Demo answers only ever search the sample course.

**Sample material:** a chapter from OpenStax *University Physics Vol. 2* (thermodynamics), which is free under CC BY 4.0, with attribution shown in the demo.

**Needs a demo owner account:** the sample course has to belong to some account. Options:
- **(a)** I create a dedicated `demo@lorebook…` user with the admin key in a one-off script.
- **(b)** You create it and upload the PDF.

---

## Order of work

1. Quick fixes + accuracy chart
2. Library + course hub
3. Line map
4. Exam Forecast (+ mock paper)
5. One plan for all courses
6. Try-it demo

Each step is pushed to main on its own, so the live site improves step by step.

## Needs from you

- OK to delete the old concept map, predictor, per-course plan page and volume library outright.
- Demo owner account: option (a) or (b).
- Signing in on the browser pane when I need to check signed-in pages.
