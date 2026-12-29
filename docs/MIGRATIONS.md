# Database migrations

Migrations apply themselves. Add a file to `supabase/migrations/` (next free number, e.g. `0061_thing.sql`) and push to main. The GitHub Action `.github/workflows/db-migrate.yml` runs `scripts/db-migrate.sh`, which applies every file not yet recorded in `ops.applied_migrations`, in filename order, one transaction each.

- **Never edit a migration that is already applied.** Add a new one.
- **Destructive SQL is refused** (`DROP TABLE/COLUMN/SCHEMA`, `TRUNCATE`, `DELETE FROM`) unless the file has a line `-- allow-destructive`. Add that only after the owner has read the file.
- Files listed in `scripts/db-baseline.txt` were applied by hand before the runner existed. The first run records them without running them.
- A failed migration stops the run and fails the Action (GitHub emails the owner). Nothing after it runs. Fix it with a new file.
- Re-run by hand: GitHub → Actions → "Apply Supabase migrations" → Run workflow.

## One-time setup (owner)

1. Supabase → **Connect** (top bar) → **Session pooler** → copy the URI. Use the session pooler, not "Direct connection": GitHub's runners are IPv4-only.
2. Replace `[YOUR-PASSWORD]` **including the square brackets** with the database password (Supabase → Project Settings → Database → reset it if you don't know it). Use letters and numbers only: `# @ / ? %` break the URI unless URL-encoded.
3. GitHub → repo → Settings → Secrets and variables → Actions → **New repository secret**: name `SUPABASE_DB_URL`, value the URI.
4. GitHub → Actions → "Apply Supabase migrations" → **Run workflow** once. It should print "Baseline…" then "Done: 0 migration(s) applied."

## Rebuilding from scratch

The numbered files can't rebuild an empty database (`0012` and `0014` fail there). To rebuild, run `supabase/baseline/2026-12-29_schema.sql`, then every migration from `0061` on. The baseline is the live schema just before `0061`, without data. It sits outside `supabase/migrations/` on purpose, so the GitHub Action never runs it on the live database.
