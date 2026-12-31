# Tasks

## Open

- [ ] Check `ADMIN_EMAILS` is set on Vercel. Without it nobody can approve uploaded syllabuses.
- [ ] Confirm the CSA17 syllabus is current. It came from a lab manual headed "CS17".
- [ ] Add R2025 course lists for ECE, IT and other programs, and topics for the 91 courses without units.
- [ ] Confirm something still keeps the Supabase project awake if it is on the free plan. The every-minute calls no longer do.
- [ ] Try photo uploads in chat, and about 50 people at once.
- [ ] `tests/e2e/smoke/social.spec.ts` fails because the seeded 30-day invite bonus expired. Reseed the test accounts.

## Done

- [x] 2026-12-31: `ingest-tick` calls Vercel only when a job is due. Results in [STATUS.md](STATUS.md).
- [x] 2026-12-31: Save profile and friend buttons no longer hang.
- [x] 2026-12-31: Saveetha courses, chat uploads, device management.
