---
version: 1
slug: "app-app-layout-tsx"
primary_target: "app/(app)/layout.tsx"
related_targets: ["components/chat/ChatPanel.tsx"]
---

# Surface: signed-in app (shell + chat first)

Scope: everything under app/(app), starting with the app shell and course chat. Mode: Operate.
Audience: students (primary) and teachers, in short study bursts, laptop and phone.
Task: ask questions of one course's material in several separate chat threads, check citations, jump to practice tools.
Constraints: Gemini-level speed and simplicity; light + dark; WCAG AA; reduced motion respected; free-tier infra.

## Direction contract

THESIS: Every course is a transit line and its concepts are stations; the app is the network map you ride, not a dashboard of cards. Refuses the AI-wrapper default (grey sidebar, gradient sparkle, bubble chat).

OWN-WORLD: Flat neutral ground (warm-white light, graphite dark), one ink. Each course owns one line color from a fixed six-color set used everywhere it appears: rail stroke, station dots, citation chips, map. Hairline seams divide persistent panels; no shadows on resting surfaces. One signage-lineage sans (Overpass) with tabular numerals; hierarchy by scale and weight only.

STORY: The student sees their courses as lines, picks one, and its chat threads hang off it as stops. They ask, get a calm answer with station-chip citations, open the source beside the chat, and move on to practice on the same line.

FIRST VIEWPORT: Left rail 272px: logo, "New chat" button, course lines (4px colored stroke running down with station dots for threads, active stop as a ringed interchange), tools below a seam. Center: empty chat shows a single greeting line "What should we learn from <course>?" at 32px over a wide low composer (max 720px), four suggestion chips under it. Primary action is the composer's send.

FORM: Syllabus Transit Map, position 6 of 7 on the grounded list, seed 97a8afa4. Raises: terrain/route layering (orienteering), hairline seams + isolated delete (console), one color code per course (catalog sleeve), scale-only answer hierarchy (specimen).

SIGNATURE INTERACTION: when a new chat is created, its station dot draws onto the course line in the rail (stroke grows, dot pops in, 220ms); streaming answers show a small moving station marker instead of a spinner.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
