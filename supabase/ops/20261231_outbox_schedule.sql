-- ONE-OFF, for the hosted project only (run by the project owner in the SQL Editor).
-- Schedules the outbox safety-net run (ADR-022) with Supabase Cron: every 2 minutes, the
-- database calls the admin host's /internal/outbox, which retries failed order emails and
-- sends any that were missed. New orders are emailed straight away without this.
--
-- Before running, save two secrets in Supabase Vault (Dashboard -> Integrations -> Vault ->
-- Add new secret), never in this file:
--   outbox_worker_url     https://<ADMIN_HOST>/internal/outbox   e.g. the admin domain
--   outbox_worker_secret  the same value as the app's WORKER_SECRET
--
-- Safe to run again: scheduling a job with an existing name replaces it.
-- Undo: select cron.unschedule('outbox-run'); select cron.unschedule('outbox-run-cleanup');
-- See docs/runbooks/order-notifications.md.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Stop here with a clear message if either secret is missing.
do $$
begin
  if (select count(*) from vault.decrypted_secrets where name in ('outbox_worker_url', 'outbox_worker_secret')) <> 2 then
    raise exception 'Add outbox_worker_url and outbox_worker_secret in Vault first.';
  end if;
end $$;

-- Every 2 minutes. The secret is read from Vault on each run, so rotating it there takes
-- effect without rescheduling. pg_net sends the request in the background; its answer is
-- kept for a few hours in net._http_response.
select cron.schedule(
  'outbox-run',
  '*/2 * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'outbox_worker_url'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'outbox_worker_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $job$
);

-- Keep Cron's own run log small (about 720 rows a day): drop entries older than 7 days, daily.
select cron.schedule(
  'outbox-run-cleanup',
  '17 3 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '7 days' $job$
);

select jobname, schedule, active from cron.job where jobname in ('outbox-run', 'outbox-run-cleanup');
