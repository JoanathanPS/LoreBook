# LoreBook app redesign: "Syllabus Transit Map"

> **Status:** Shipped 2026-11-30. The landing and sign-in pages were brought into the same design afterwards; see ../DESIGN.md.

Written 2026-11-30. Goal: make the signed-in app feel as simple and fast as Gemini, but with its own identity built around the course as the unit of learning.

## The idea

*Lore* comes from Old English *lār*, "what is taught" (same root as *learn*). In games, lore is the world you unlock by exploring. LoreBook treats each course as a **line** on a transit map:

- A course is a colored line. Its color follows it everywhere (sidebar, citations, flashcards, concept map).
- Concepts are **stations**. As you master them, the stations fill in, so you can see how far down the line you are.
- Each chat thread is a **stop** on the line, listed in the sidebar like ChatGPT/Gemini history.

## What's wrong today

1. No app shell. Every page stands alone with a back link, so the app feels like separate pages, not one tool.
2. One endless chat per course. No separate threads, no history list, no new chat.
3. Palette: three near-identical beiges, cool slate text on warm paper, leftover white panels and Tailwind rainbow colors in the reader, slides, graph and artifacts.
4. Too much blank space: pages center narrow content in big empty fields with decorative gradient meshes.
5. No dark mode.

## Plan

### Phase 1: foundations
- New tokens in `app/globals.css`: light and dark neutrals, one ink, six course line colors, semantic success/warning/info/danger. All pass AA.
- Interface font: Overpass (signage-derived sans) with tabular numerals. Display serif retired from the app (the logo keeps its own lettering).
- Theme: `data-theme` on `<html>`, set before paint from localStorage or system preference; toggle in the sidebar.
- `lib/course-color.ts`: stable color per course id.
- Replace hard-coded colors (`#ffffff`, cool greys, Tailwind indigo/purple/emerald/sky, pure-black reels) with tokens.

### Phase 2: app shell
- `app/(app)/layout.tsx` renders a persistent left rail: logo, New chat, course lines with their chat stops, tools (Library, Dashboard, Plan, Grade, Graph, Settings), theme toggle.
- Mobile: the rail becomes a slide-over sheet with a top bar.
- Pages drop their own back links and gradient meshes and fill the content area.

### Phase 3: chat threads (database + API)
- Migration `0025_chat_threads.sql`: `chat_threads` table (owner-only RLS), `chat_messages.thread_id`, existing history moved into one "Earlier chat" thread per course.
- Routes: `/chat/[courseId]` = new chat, `/chat/[courseId]/[threadId]` = a thread.
- `POST /api/chat` takes `threadId`; creates the thread on the first message and titles it from the question. Rename and delete endpoints.

### Phase 4: the chat itself
- Gemini-simple layout: greeting and a wide composer when empty; answers without bubbles, large readable text; your messages as compact right-aligned blocks.
- Citations as station chips in the course color; clicking opens the source in a side panel.
- Composer: auto-growing text box, Answer/Tutor toggle, voice, send and stop.
- Copy and retry on answers. A moving station marker while streaming.

### Phase 5: the rest of the app
- Dashboard, library, plan, grade, graph, reels and settings moved onto the shell and new tokens, with tighter layouts (less dead space).

### Phase 6: verify and ship
- Typecheck, lint, local run in light and dark at desktop and phone widths, then push to main.

### Later (not in this pass)
- Landing page refresh to match.
- Teacher view: class weakness map.
- Concept map redrawn as a true transit diagram.
