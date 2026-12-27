-- PLATFORM: suspend, resume and archive businesses (spec 8.2, 12.4; M2 ADM-001).
-- Adds three nullable columns and grants. Changes no existing rows.

-- Why and when the status last changed by an operator, shown in the platform console.
-- Operator text only: no customer data, secrets or credentials.
alter table platform.tenants
  add column status_reason text check (length(status_reason) <= 500),
  add column status_changed_at timestamptz,
  add column status_changed_by uuid references platform.identities(id);

-- The platform runtime records status changes and bumps routing_revision, so caches keyed
-- on it (storefront host lookup, M3) see the change.
grant update (status_reason, status_changed_at, status_changed_by, routing_revision)
  on platform.tenants to platform_runtime;
