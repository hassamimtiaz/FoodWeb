-- PLATFORM: control-plane registry (spec 9.1, 10.2): identities, deployments, tenants,
-- domains, memberships, invitations, audit. Plans and provisioning jobs arrive in M2.
-- Status columns use text + CHECK, as in the spec, so values can be added without enum DDL.

create table platform.identities (
  id uuid primary key default gen_random_uuid(),
  -- The verified token issuer and subject; email is never the durable key (spec 6.1).
  auth_issuer text not null,
  auth_subject text not null,
  -- Last email seen in a verified token. Display and invitation matching only.
  email text,
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (auth_issuer, auth_subject)
);

create table platform.platform_memberships (
  identity_id uuid primary key references platform.identities(id),
  role text not null check (role in ('owner', 'support')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now()
);

create table platform.deployments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null check (kind in ('shared', 'dedicated')),
  environment text not null check (environment in ('development', 'staging', 'production')),
  project_ref text not null,
  region text not null,
  -- References to secrets held outside the database, never the secrets themselves.
  db_secret_ref text not null,
  storage_secret_ref text not null,
  schema_version text not null,
  status text not null check (status in ('provisioning', 'ready', 'draining', 'unavailable', 'retired')),
  created_at timestamptz not null default now(),
  unique (environment, project_ref)
);

create table platform.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' and slug !~ '--'),
  deployment_id uuid not null references platform.deployments(id),
  routing_revision bigint not null default 1 check (routing_revision > 0),
  status text not null check (status in
    ('approved', 'provisioning', 'provisioning_failed', 'onboarding', 'active', 'suspended', 'migrating', 'archived')),
  created_by uuid references platform.identities(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenants_deployment_id_idx on platform.tenants(deployment_id);

create table platform.tenant_domains (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id),
  hostname text not null unique check (hostname = lower(hostname) and hostname !~ '[/:@?#\s]'),
  type text not null check (type in ('platform_subdomain', 'custom')),
  provider_ref text,
  status text not null check (status in ('pending', 'verified', 'active', 'failed', 'disabled')),
  tls_ready boolean not null default false,
  is_primary boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'active' or (tls_ready and verified_at is not null))
);

create index tenant_domains_tenant_id_idx on platform.tenant_domains(tenant_id);
create unique index tenant_domains_one_active_primary
  on platform.tenant_domains(tenant_id) where is_primary and status = 'active';

create table platform.tenant_memberships (
  tenant_id uuid not null references platform.tenants(id),
  identity_id uuid not null references platform.identities(id),
  role text not null check (role in ('owner', 'admin', 'branch_manager', 'cashier', 'kitchen', 'inventory_manager')),
  scope text not null check (scope in ('all', 'assigned')),
  status text not null check (status in ('invited', 'active', 'disabled')),
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, identity_id),
  -- Owners always see every branch.
  check (role <> 'owner' or scope = 'all')
);

create index tenant_memberships_identity_idx on platform.tenant_memberships(identity_id, status);

-- branch_id lives in the data plane; the API validates it (no cross-plane FK, spec 4.4).
create table platform.membership_branch_grants (
  tenant_id uuid not null,
  identity_id uuid not null,
  branch_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, identity_id, branch_id),
  foreign key (tenant_id, identity_id) references platform.tenant_memberships(tenant_id, identity_id)
);

create table platform.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references platform.tenants(id),
  intended_email text not null check (intended_email = lower(intended_email)),
  target_role text not null check (target_role in ('owner', 'admin', 'branch_manager', 'cashier', 'kitchen', 'inventory_manager')),
  -- SHA-256 hex of the random token; the token itself is never stored.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  redeemed_by uuid references platform.identities(id),
  revoked_at timestamptz,
  invited_by uuid references platform.identities(id),
  created_at timestamptz not null default now()
);

create index invitations_tenant_id_idx on platform.invitations(tenant_id);

create table platform.platform_audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references platform.identities(id),
  tenant_id uuid references platform.tenants(id),
  action text not null,
  target text,
  result text not null check (result in ('success', 'denied', 'failed')),
  -- Redacted: no tokens, passwords or customer personal data.
  metadata_redacted jsonb not null default '{}'::jsonb,
  request_id text,
  occurred_at timestamptz not null default now()
);

create index platform_audit_logs_tenant_idx on platform.platform_audit_logs(tenant_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Access. RLS is on as a backstop: only platform_runtime has policies, so any
-- other role that is ever granted these tables by mistake still sees nothing.
-- Platform-admin and membership checks happen in the application (spec 10.2).
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['identities', 'platform_memberships', 'deployments', 'tenants', 'tenant_domains',
                           'tenant_memberships', 'membership_branch_grants', 'invitations', 'platform_audit_logs']
  loop
    execute format('alter table platform.%I enable row level security', t);
    execute format('alter table platform.%I force row level security', t);
    execute format('create policy %I on platform.%I for all to platform_runtime using (true) with check (true)',
                   t || '_runtime', t);
    execute format('grant select on platform.%I to platform_runtime', t);
  end loop;
end
$$;

-- Writes needed in M1: record identities on sign-in, append audit entries.
-- Later milestones grant more in their own migrations.
grant insert, update (email, updated_at) on platform.identities to platform_runtime;
grant insert on platform.platform_audit_logs to platform_runtime;
