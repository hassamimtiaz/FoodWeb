-- PLATFORM: provisioning jobs and the writes onboarding needs (spec 9.1, 16.2; M2 ONB-002/003).
-- Adds one table and grants. Changes no existing rows.

create table platform.provisioning_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id),
  action text not null check (action in ('provision')),
  -- One job per submitted request: a repeated submit finds this row instead of a new tenant.
  idempotency_key text not null unique check (length(idempotency_key) between 16 and 100),
  state text not null check (state in ('pending', 'running', 'succeeded', 'failed')),
  -- Last step attempted, and each completed step with its time: {"data_plane": "<timestamp>", ...}.
  step text,
  completed_steps jsonb not null default '{}'::jsonb check (jsonb_typeof(completed_steps) = 'object'),
  attempt integer not null default 1 check (attempt > 0),
  -- What the operator asked for (owner email, currency, time zone). No secrets.
  input jsonb not null default '{}'::jsonb check (jsonb_typeof(input) = 'object'),
  next_attempt_at timestamptz,
  result_ref text,
  -- Safe to show to operators: no connection strings, tokens or stack traces.
  last_error_redacted text check (length(last_error_redacted) <= 500),
  created_by uuid references platform.identities(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

create index provisioning_jobs_tenant_idx on platform.provisioning_jobs(tenant_id, created_at desc);

alter table platform.provisioning_jobs enable row level security;
alter table platform.provisioning_jobs force row level security;
create policy provisioning_jobs_runtime on platform.provisioning_jobs
  for all to platform_runtime using (true) with check (true);

-- Onboarding writes, column-limited where the row already exists.
grant select, insert on platform.provisioning_jobs to platform_runtime;
grant update (state, step, completed_steps, attempt, next_attempt_at, result_ref, last_error_redacted, updated_at, finished_at)
  on platform.provisioning_jobs to platform_runtime;
grant insert on platform.tenants to platform_runtime;
grant update (status, updated_at) on platform.tenants to platform_runtime;
grant insert on platform.tenant_domains to platform_runtime;
