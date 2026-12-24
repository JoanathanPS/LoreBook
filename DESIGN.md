# LoreBook design system: Syllabus Transit Map

Source of truth for tokens is [app/globals.css](app/globals.css). Product context is in [PRODUCT.md](PRODUCT.md).

## Idea
Each course is a transit line and its topics are stations. A study room is the interchange where the line's riders meet.

## Colour
- Ground `--background` (#f7f6f3 light, #121316 dark), one ink `--foreground`.
- Brand oxblood `--primary`: actions and the logo.
- Six line colours `--line-red|teal|amber|blue|green|violet`. One per course in the app; on marketing pages, one per step of the journey.
- The study room preview is dark in both themes.

## Type
- Interface: Overpass, everywhere.
- Marketing headlines: Fraunces (`--font-display` under `data-surface="marketing"`).

## Shape and depth
Flat surfaces with hairline borders. Shadow only on things that float. Lines are 0.35–0.6rem thick with round joins; stations are ringed dots.

## Motion
One signature moment per screen; everything else is quiet.

| Where | Motion |
|---|---|
| Cover | The logo writes itself (`WritingLockup`), then the text fades up. On scroll the big logo shrinks and glides into the nav bar; there is never a second one on screen |
| Study room | Cycles speaker, raised hand and chat |
| "One course, start to exam" | The line fills as you scroll |
| Sections | Short fade-up once, on entry |

All of it stops under `prefers-reduced-motion`.

## Accessibility
WCAG 2.1 AA contrast in both themes, visible focus, full keyboard use.

## Honesty
Previews use made-up names and material. No invented user numbers, quotes or logos.
