# Hallway

A chat app for students: servers, DMs, watch parties and a homework helper. Next.js, Supabase, and two hosts running the same
commit: the Dell first, with Vercel as the front door and backup (`src/middleware.ts`).

## Work on it
- `npm install`, then `npm run dev:local` (needs a local Supabase) or `ALLOW_DEMO_MODE=1 npm run dev` for the in-browser demo.
- `npm run check` runs lint, types and every test, including the database tests in a throwaway Postgres.

## Release
1. Commit and push.
2. New database file? `scripts/migrate.sh supabase/migrations/FILE.sql --dry-run`, then again without `--dry-run`.
   Only add things. Remove old columns or functions in a later release, once nobody needs to roll back.
3. `scripts/deploy.sh`. It stops before touching either host if a test fails or the database is behind.
4. Something wrong? `scripts/rollback.sh`.

`supabase/legacy` and `supabase/sql` are what was installed by hand before `supabase/migrations` existed. A new project needs them
first, in the order `tests/database.test.ts` runs them. `supabase/v2-pending` is parked: do not run it.

## When it breaks
- `/api/health`: this host is up. `/api/ready`: settings and database are right too.
- `scripts/monitor.sh` runs on the Dell every 5 minutes and sends a phone alert (`ALERT_URL`) when the public site fails twice.
- The app sends its own alert for the serious things listed in `src/lib/server/events.ts`. Alerts never contain names or messages.
- One slow database reply is logged but does not alert. Repeats do.
- Admin → Operations shows recent problems, the cleanup job and anything stuck.
- The Dell runs the cleanup and photo review job every 4 minutes. Vercel runs it once a day as a backup (`CRON_SECRET`).

## Backups
`scripts/backup.sh` runs on the Dell every night at 9:10 UTC (3:10 am Central in winter). It copies the whole Supabase project (TalkQuote too) to `~/hallway-backups`,
proves the copy works by restoring it into a throwaway database, and keeps 14 days. AI chats and login sessions are left out.

To put data back, first look at a copy, then restore only what is needed. On the Dell:
`docker run --rm -v ~/hallway-backups/db:/b:ro postgres:17-alpine pg_restore -a -t messages -f - /b/FILE.dump` prints one table as SQL.
Never restore a whole file over the live database: it would undo everything since.

## Self-repair (Mac mini)
`scripts/medic/install.sh` installs a job that watches the alerts. On one, Sonnet finds the cause, Opus fixes a private copy, the
tests run, and Nyx texts you. Nothing goes live until you run `~/.hallway-medic/ship <id>`. At most 4 runs a day, one an hour per
kind of alert. Log and reports: `~/.hallway-medic/`.

From 8 to 10am Central alerts arrive silently and Nyx texts them.
