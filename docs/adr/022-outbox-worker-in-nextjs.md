# ADR-022: The outbox worker runs inside the Next.js app, as app_runtime, until NestJS

**Date:** 2026-12-29 (scheduler updated 2026-12-31) · **Status:** Accepted, temporary (revisit with NestJS, ADR-015)

## Context

Order changes already write events to `app.outbox_events` in the same transaction (spec
11.4, 11.5). M4 WORK-001 needs a worker that sends the order emails from those events, at
least once, with leases, retries, a dead-letter state, and errors shown to the restaurant
(spec 14.2, 14.3). The spec puts the worker in its own long-running process with a
purpose-limited database role. There is no separate process yet (ADR-015: Next.js is the
backend for the MVP), and the app will run on Vercel, where nothing stays running between
requests.

## Decision

- **Where it runs:** the worker is `runOutbox()` in `packages/core/src/notifications/outbox.ts`
  (no Next.js imports). The app calls it two ways:
  - right after a customer places an order or staff change one, for that business only,
    with Next.js `after()`, so emails go out within seconds without the person waiting for
    the email provider;
  - on a schedule, for every business on the deployment, through `POST` (or `GET`) on the
    admin host's `/internal/outbox`. The route needs `Authorization: Bearer <WORKER_SECRET>`
    and is off (404) when no secret is set. Locally `pnpm worker` calls it every 15 seconds;
    in production Supabase Cron calls it every 2 minutes (`pg_cron` + `pg_net`, with the URL
    and secret in Supabase Vault; `supabase/ops/20261231_outbox_schedule.sql`). Vercel Cron
    was the first plan, but the project runs on free plans and Vercel Hobby's cron runs only
    once a day (decided 2026-12-31).
- **Claims and retries:** due events are claimed with `FOR UPDATE SKIP LOCKED` and a 2-minute
  lease, and the claim is committed before any email is sent. An expired lease is claimed
  again. Retryable failures (provider busy or unreachable) wait 30 s, 2 min, 10 min, 30 min,
  then 2 h, ±20%; after 6 tries the event is `dead` and its emails `failed`. Only the current
  claim (same attempt, still processing) may finish an event.
- **Duplicates:** one `app.notification_deliveries` row per email. A sent email is never sent
  again, and the row id is Resend's idempotency key. Recipients are fixed the first time an
  event is handled. Rows keep a partly hidden address only.
- **Database access:** the worker uses the normal `app_runtime` login, one business at a time
  inside `tenantTransaction()`, which the spec allows ("tenant-by-tenant scoped
  transactions"). It lists businesses from the registry for its deployment (active and
  suspended). New grants are column-limited: event state fields on `outbox_events`, and
  insert plus state fields on `notification_deliveries`. Nothing can be deleted.
- **What is sent (MVP):** email only, through Resend. A new-order alert to up to three
  addresses per business, without customer name, phone or address. Customer emails, if the
  customer gave an address and the business hasn't switched them off: received, accepted,
  ready for pickup, on its way, turned down, cancelled; each with a new tracking code that
  expires with the order's first one. Payment events send nothing. The sender's display name
  is the business's published brand; the address is `EMAIL_FROM`'s; Reply-To is the
  business's contact email.
- **Errors shown to the restaurant:** Settings → Notifications lists emails given up on in the
  last 7 days with a Retry button (owner and admin).

## Consequences

- With `after()`, a run shares the request's server instance; if that instance stops early,
  the scheduled run picks the events up, within about 2 minutes.
- `app_runtime` can update event state fields. The spec prefers a separate worker role; when
  the worker moves to its own process with NestJS, it gets its own login and these grants
  move to it.
- Staging and production need `WORKER_SECRET` (the app refuses to start without it there) and
  a scheduler calling the route. Runbook: `docs/runbooks/order-notifications.md`.
- Owner invitations still go straight to Resend (ADR-020); moving them onto the outbox can
  come later.
