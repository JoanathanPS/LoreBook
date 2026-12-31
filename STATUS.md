# Status

Last updated: 2026-12-31

## Live

- Saveetha (SIMATS R2025): 94 courses listed, 3 with units (UBA53, CSA10, CSA17). Students and teachers can add a syllabus or course list in chat or the Library; new ones wait for approval at `/admin/templates`.
- Device list and sign-out in Settings; Install on Android in the account menu.
- Settings cards update from what the server returns, not from a page refresh, which could hang.
- The upload queue's cron job calls Vercel only when a job is due (below).

## Decision: upload queue cron (2026-12-31)

The Supabase job `ingest-tick` called `/api/ingest/tick` every minute, about 43,000 requests a month, nearly all with an empty queue.

- **Chosen:** still check every minute, but send the request only when `claim_ingest_job` would find something (migration `0066_ingest_tick_when_due.sql`).
- **Not chosen:** running every 10 minutes. Each rate-limit retry could wait that long, which slows big PDFs.
- **Keep in mind:** the condition in 0066 must match `claim_ingest_job`. The daily Vercel cron in `vercel.json` is the backup.
- **Undo:** a new migration that schedules `ingest-tick` without the `where exists` part.

Results on the live database:

| Check | Result |
| --- | --- |
| Empty queue | 5 runs in 5 minutes, 0 requests |
| Rate-limited retry (simulated: job set to retry in 90 seconds) | Not called early; picked up by the first run after it was due, then finished |
| Crashed job (simulated: locked 11 minutes ago) | Picked up by the next run, then finished |
| Normal upload (local production build, live database) | Ready in 6.6 seconds |
