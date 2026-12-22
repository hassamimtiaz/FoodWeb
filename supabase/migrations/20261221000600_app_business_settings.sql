-- APP: per-business settings, and the local tenant row written at provisioning
-- (spec 9.2, 16.2 step 3; M2 ONB-003). Adds one table, one policy and grants.

create table app.business_settings (
  tenant_id uuid primary key references app.tenants(id),
  -- ISO 4217 code. Money stays integer minor units (ADR-011).
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- IANA time zone for business hours and local dates; validated by the API.
  timezone text not null check (length(timezone) between 1 and 64),
  public_enabled boolean not null default false,
  ordering_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table app.business_settings enable row level security;
alter table app.business_settings force row level security;
create policy business_settings_tenant_scope on app.business_settings
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());
grant select, insert, update on app.business_settings to app_runtime;

-- Provisioning creates the local tenant row inside that tenant's own context only.
create policy tenants_self_insert on app.tenants
  for insert to app_runtime
  with check (id = app.current_tenant_id());
grant insert on app.tenants to app_runtime;
