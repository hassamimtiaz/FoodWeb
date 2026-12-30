# Order notifications (ADR-022)

Order emails are sent from the outbox by the app itself: right after each order change, and
by a scheduled run that retries failures. This page is for the project owner.

## Local development

1. `apps/web/.env.local` needs `RESEND_API_KEY` and `EMAIL_FROM` to really send. Without them
   every email is recorded as skipped ("Email isn't set up on this server").
2. `WORKER_SECRET` (at least 32 characters) turns on the scheduled route. Make one with
   `openssl rand -hex 32`.
3. With `pnpm dev` running, start `pnpm worker` in a second terminal to retry failed emails
   every 15 seconds. New orders send without it.
4. Addresses ending in `.test`, `.invalid`, `.example` or `.localhost` are never sent to.
   Use your own address in Settings → Notifications to see a real alert.

## Production (at deployment, not before)

1. Set `WORKER_SECRET` in the host's environment settings (never in a file). The app won't
   start outside development without it.
2. Schedule a call to `/internal/outbox` with the header `Authorization: Bearer <WORKER_SECRET>`.
   Production uses **Supabase Cron** (free on every plan; Vercel Hobby's cron runs only once a
   day): save `outbox_worker_url` (`https://<ADMIN_HOST>/internal/outbox`) and
   `outbox_worker_secret` (same value as `WORKER_SECRET`) in Supabase Vault, then run
   `supabase/ops/20261231_outbox_schedule.sql` in the SQL Editor. It calls the route every 2
   minutes with `pg_net` and trims Cron's run log daily. Answers are in `net._http_response`.
   Rotating the secret: change it in Vercel and in Vault together, then redeploy.
3. Apply migration `20270104000100_app_notifications.sql` with the others (`pnpm db:push`).
   It only adds columns, a table and grants.
4. Check: place a test order with your own email at checkout and an alert address set on
   Settings → Notifications; both emails should arrive within a minute.

## When emails fail

- Settings → Notifications lists emails given up on in the last 7 days, per business, with
  Retry. A failed event stops retrying after 6 tries (about 3 hours).
- Rotating `WORKER_SECRET`: set the new value in Vercel and in Supabase Vault together, then
  redeploy.
