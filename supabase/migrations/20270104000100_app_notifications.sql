-- M4 slice 5 (WORK-001, spec 14.2 and 14.3): order notifications through the outbox.
--
-- A worker claims due outbox events (FOR UPDATE SKIP LOCKED with a lease), commits the claim,
-- sends the emails, then marks each event done, retries it later, or gives up ("dead").
-- One row per email in notification_deliveries makes a repeat run skip what was already
-- sent, and its id is the provider's idempotency key. Rows keep only a partly hidden address:
-- the worker reads the real one from the order or the settings when it sends.
--
-- The worker uses app_runtime one business at a time inside tenantTransaction (ADR-022).
--
-- Adds two columns, one table and column grants. No existing row changes.

alter table app.business_settings
  add column order_alert_emails text[] not null default '{}'
    check (cardinality(order_alert_emails) <= 3),
  add column customer_emails_enabled boolean not null default true;

create table app.notification_deliveries (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  event_id uuid not null,
  channel text not null default 'email' check (channel in ('email')),
  -- 'customer', or 'staff:' plus a short hash of the alert address.
  recipient_key text not null check (recipient_key ~ '^(customer|staff:[0-9a-f]{16})$'),
  recipient_masked text not null check (length(recipient_masked) between 1 and 80),
  template text not null check (template ~ '^[a-z_]{1,40}$'),
  order_id uuid,
  -- pending: to send (again); sent; skipped (nothing to send, not an error); failed (gave up).
  state text not null default 'pending' check (state in ('pending', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  provider_ref text check (length(provider_ref) <= 200),
  last_error_redacted text check (length(last_error_redacted) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, event_id) references app.outbox_events(tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  unique (tenant_id, event_id, recipient_key)
);
create index notification_deliveries_problems on app.notification_deliveries (tenant_id, updated_at desc)
  where state = 'failed';

alter table app.notification_deliveries enable row level security;
alter table app.notification_deliveries force row level security;
create policy notification_deliveries_tenant_scope on app.notification_deliveries for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

grant select, insert on app.notification_deliveries to app_runtime;
grant update (state, attempts, provider_ref, last_error_redacted, sent_at, updated_at)
  on app.notification_deliveries to app_runtime;
-- Claiming, finishing, retrying and giving up on events. Type, payload and keys stay fixed.
grant update (state, attempts, available_at, lease_until, last_error_redacted)
  on app.outbox_events to app_runtime;
