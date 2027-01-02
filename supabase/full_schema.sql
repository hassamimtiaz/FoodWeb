-- GENERATED FILE, do not edit. Rebuild with: pnpm db:schema
-- Complete schema for a NEW, EMPTY Supabase project. Existing databases: use pnpm db:push.
-- Includes migrations up to: 20270109000100_app_storefront_banners.sql

-- >>> 20261221000100_platform_schema.sql

-- PLATFORM (control plane): schema and its runtime role. Tables arrive in M1.
-- Private: never exposed through the Supabase Data API, no browser roles.

create schema if not exists platform;
revoke all on schema platform from public, anon, authenticated, service_role;

-- Roles are cluster-wide and survive a local `db reset`, hence "if not exists".
-- NOLOGIN group role; login users are created per environment, outside migrations
-- (scripts/sql/local-runtime-logins.sql locally, docs/runbooks for production).
do $$
begin
  if not exists (select from pg_roles where rolname = 'platform_runtime') then
    create role platform_runtime nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
end
$$;

grant usage on schema platform to platform_runtime;

-- Objects created here later must not become visible to browser roles by default.
alter default privileges in schema platform revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema platform revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges in schema platform revoke execute on functions from public, anon, authenticated, service_role;

-- >>> 20261221000200_app_schema.sql

-- APP (data plane): schema, runtime role and the tenant context function (spec 10.4).
-- Runs unchanged on every shared and dedicated deployment.

create schema if not exists app;
revoke all on schema app from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select from pg_roles where rolname = 'app_runtime') then
    create role app_runtime nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
end
$$;

grant usage on schema app to app_runtime;

alter default privileges in schema app revoke all on tables from public, anon, authenticated, service_role;
alter default privileges in schema app revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges in schema app revoke execute on functions from public, anon, authenticated, service_role;

-- The tenant for the current transaction, set by tenantTransaction() with
-- set_config('app.tenant_id', ..., true). NULL when unset, so RLS policies
-- comparing against it match nothing: missing context fails closed.
create function app.current_tenant_id()
returns uuid
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

revoke all on function app.current_tenant_id() from public;
grant execute on function app.current_tenant_id() to app_runtime;

-- >>> 20261221000300_platform_registry.sql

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

-- >>> 20261221000400_app_catalog.sql

-- APP: local tenant record, branches and the first catalog tables (spec 9.2, 10.3, 10.4).
-- Every row carries tenant_id; keys are (tenant_id, id); relationships include tenant_id.

create table app.tenants (
  -- Same UUID as platform.tenants.id, inserted at provisioning; never generated here.
  id uuid primary key,
  created_at timestamptz not null default now()
);

create table app.branches (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  slug text not null check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  active boolean not null default true,
  pickup_enabled boolean not null default true,
  delivery_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, slug)
);

create table app.categories (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  slug text not null check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  published boolean not null default false,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, slug)
);

create table app.menu_items (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  category_id uuid not null,
  name text not null check (length(name) between 1 and 100),
  slug text not null check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  description text check (length(description) <= 500),
  base_price_minor bigint not null check (base_price_minor between 0 and 100000000000),
  published boolean not null default false,
  available boolean not null default true,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, slug),
  -- Composite FK: an item can only point at a category of its own tenant.
  foreign key (tenant_id, category_id) references app.categories(tenant_id, id)
);

create index menu_items_category_idx on app.menu_items(tenant_id, category_id);

-- ---------------------------------------------------------------------------
-- RLS: rows are visible and writable only for the tenant in app.current_tenant_id().
-- With no tenant context the function returns NULL and nothing matches.
-- ---------------------------------------------------------------------------

alter table app.tenants enable row level security;
alter table app.tenants force row level security;
create policy tenants_self on app.tenants
  for select to app_runtime
  using (id = app.current_tenant_id());
grant select on app.tenants to app_runtime;

do $$
declare
  t text;
begin
  foreach t in array array['branches', 'categories', 'menu_items'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy %I on app.%I for all to app_runtime
         using (tenant_id = app.current_tenant_id())
         with check (tenant_id = app.current_tenant_id())',
      t || '_tenant_scope', t);
    -- No DELETE: catalog rows are archived, not deleted (spec 9.3).
    execute format('grant select, insert, update on app.%I to app_runtime', t);
  end loop;
end
$$;

-- >>> 20261221000500_platform_provisioning.sql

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

-- >>> 20261221000600_app_business_settings.sql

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

-- >>> 20261221000700_platform_membership_insert.sql

-- PLATFORM: the platform runtime may add tenant memberships (owner on onboarding now,
-- invitation acceptance in M2 slice 3). Grant only; changes no rows.
grant insert on platform.tenant_memberships to platform_runtime;

-- >>> 20261223000100_platform_invitation_writes.sql

-- PLATFORM: owner invitations (spec 8.1, 9.1 invitations; M2 slice 3).
-- Adds two nullable columns, one partial unique index and grants. Changes no existing rows.

-- Email delivery result, shown to platform operators. Safe text only: no tokens, links or
-- provider keys.
alter table platform.invitations
  add column email_sent_at timestamptz,
  add column email_error_redacted text check (length(email_error_redacted) <= 300);

-- At most one open invitation per business, role and email. Creating a new one revokes the
-- old one first, in the same transaction.
create unique index invitations_one_open_idx
  on platform.invitations (tenant_id, target_role, intended_email)
  where redeemed_at is null and revoked_at is null;

-- The platform runtime creates invitations, revokes and redeems them, and records delivery.
-- It can't change who an invitation is for, its role, token hash or expiry.
grant insert on platform.invitations to platform_runtime;
grant update (redeemed_at, redeemed_by, revoked_at, email_sent_at, email_error_redacted)
  on platform.invitations to platform_runtime;

-- >>> 20261226000100_platform_tenant_status.sql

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

-- >>> 20261227000100_app_item_variants.sql

-- APP: item sizes ("variants", e.g. Small/Medium/Large or 1/3/5 pieces) for menu management
-- (spec 9.2, 11.1; M3 CAT-001). Adds one table. Changes no existing rows.
--
-- A size changes the item's base price by price_delta_minor (may be negative; the menu
-- service keeps base + delta >= 0). Sizes are archived, never deleted, so past orders can
-- keep pointing at them later.

create table app.item_variants (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  item_id uuid not null,
  name text not null check (length(name) between 1 and 60),
  price_delta_minor bigint not null check (price_delta_minor between -100000000000 and 100000000000),
  enabled boolean not null default true,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  -- Composite FK: a size can only belong to an item of its own tenant.
  foreign key (tenant_id, item_id) references app.menu_items(tenant_id, id)
);

-- One live size per name on an item ("Large" twice would be ambiguous to customers).
create unique index item_variants_live_name_idx
  on app.item_variants(tenant_id, item_id, lower(name)) where archived_at is null;

alter table app.item_variants enable row level security;
alter table app.item_variants force row level security;
create policy item_variants_tenant_scope on app.item_variants
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- No DELETE: sizes are archived, like the rest of the catalog (spec 9.3).
grant select, insert, update on app.item_variants to app_runtime;

-- >>> 20261228000100_app_modifier_groups.sql

-- APP: option groups ("modifiers", e.g. Dips, Add-ons, Sauces) and which items use them
-- (spec 9.2, 11.1; M3 CAT-001). Adds three tables. Changes no existing rows.
--
-- Selection rule (spec 11.1 asks for one definition): a customer picks each option at most
-- once; min_selections and max_selections count how many different options are picked.
-- A group with min_selections = 0 is optional.

create table app.modifier_groups (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60),
  min_selections integer not null default 0 check (min_selections between 0 and 50),
  max_selections integer not null default 1 check (max_selections between 1 and 50),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  check (min_selections <= max_selections)
);

-- One live group per name in a business, so the item form's picker is never ambiguous.
create unique index modifier_groups_live_name_idx
  on app.modifier_groups(tenant_id, lower(name)) where archived_at is null;

create table app.modifier_options (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  group_id uuid not null,
  name text not null check (length(name) between 1 and 60),
  -- What the option adds to the item's price; never negative.
  price_delta_minor bigint not null default 0 check (price_delta_minor between 0 and 100000000000),
  enabled boolean not null default true,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  -- Composite FK: an option can only belong to a group of its own tenant.
  foreign key (tenant_id, group_id) references app.modifier_groups(tenant_id, id)
);

create unique index modifier_options_live_name_idx
  on app.modifier_options(tenant_id, group_id, lower(name)) where archived_at is null;

-- Which groups an item offers, in display order. A link is configuration only (orders will
-- keep their own name and price snapshots), so links may be removed.
create table app.item_modifier_groups (
  tenant_id uuid not null references app.tenants(id),
  item_id uuid not null,
  group_id uuid not null,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (tenant_id, item_id, group_id),
  foreign key (tenant_id, item_id) references app.menu_items(tenant_id, id),
  foreign key (tenant_id, group_id) references app.modifier_groups(tenant_id, id)
);

create index item_modifier_groups_group_idx on app.item_modifier_groups(tenant_id, group_id);

do $$
declare
  t text;
begin
  foreach t in array array['modifier_groups', 'modifier_options', 'item_modifier_groups'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy %I on app.%I for all to app_runtime
         using (tenant_id = app.current_tenant_id())
         with check (tenant_id = app.current_tenant_id())',
      t || '_tenant_scope', t);
  end loop;
end
$$;

-- Groups and options are archived, never deleted (spec 9.3). Item links can be removed.
grant select, insert, update on app.modifier_groups to app_runtime;
grant select, insert, update on app.modifier_options to app_runtime;
grant select, insert, update (display_order), delete on app.item_modifier_groups to app_runtime;

-- >>> 20261229000100_app_media_assets.sql

-- APP: uploaded media (menu photos now, logos with branding) and an optional photo per menu
-- item (spec 9.2, 15.4; ADR-021). Adds one table and one nullable column. Changes no
-- existing rows.
--
-- Files live in the deployment's private Storage bucket; this table holds only references.
-- The server picks every object key (tenants/{tenant}/...), never the browser. An asset is
-- "pending" until the server has checked and re-encoded the upload, then "ready" (usable)
-- or "rejected".

create table app.media_assets (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  purpose text not null check (purpose in ('menu', 'branding')),
  status text not null default 'pending' check (status in ('pending', 'ready', 'rejected')),
  -- Where the browser uploads the original; removed after checking.
  upload_key text not null check (upload_key ~ '^tenants/[0-9a-f-]{36}/uploads/[0-9a-f-]{36}$'),
  -- The checked, re-encoded file; set when ready.
  storage_key text check (storage_key ~ '^tenants/[0-9a-f-]{36}/(menu|branding)/[0-9a-f-]{36}\.webp$'),
  content_type text check (content_type in ('image/webp')),
  byte_size integer check (byte_size between 1 and 5242880),
  width integer check (width between 1 and 10000),
  height integer check (height between 1 and 10000),
  checksum_sha256 text check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  -- Shown to staff; never a stack trace or a storage URL.
  rejection_reason text check (length(rejection_reason) <= 200),
  -- Platform identity of the uploader (control plane, so no foreign key across planes).
  created_by uuid not null,
  -- A pending upload not completed by then is never accepted.
  upload_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  primary key (tenant_id, id),
  unique (upload_key),
  -- Object keys always sit under the row's own tenant.
  check (upload_key like 'tenants/' || tenant_id::text || '/uploads/%'),
  check (storage_key is null or storage_key like 'tenants/' || tenant_id::text || '/%'),
  check (status <> 'ready' or (storage_key is not null and content_type is not null and byte_size is not null
                               and width is not null and height is not null and checksum_sha256 is not null))
);

alter table app.media_assets enable row level security;
alter table app.media_assets force row level security;
create policy media_assets_tenant_scope on app.media_assets
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- No DELETE: old assets are cleaned up later by an audited job (spec 15.4), never by requests.
grant select, insert on app.media_assets to app_runtime;
grant update (status, storage_key, content_type, byte_size, width, height, checksum_sha256, rejection_reason, ready_at)
  on app.media_assets to app_runtime;

-- An item's photo must be one of its own business's assets (composite FK; null = no photo).
alter table app.menu_items
  add column image_asset_id uuid,
  add foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id);

-- >>> 20261230000100_app_branding.sql

-- APP: business branding with a draft and a published version (spec 7.4, 9.2 `branding`,
-- 13.2; M3 BRAND-001), and public contact details on the business settings (spec 9.2
-- `business_settings.contact`). Adds one table and four nullable columns. Changes no
-- existing rows.
--
-- Staff edit the draft; publishing copies the reviewed draft into `published_json`. Public
-- pages only ever read the published columns. The JSON holds the validated theme (name,
-- tagline, colours, font, corners, template); the server validates it, the checks here are a
-- backstop. The logo is a column, not JSON, so a composite foreign key proves it belongs to
-- the same business.

create table app.branding (
  tenant_id uuid primary key references app.tenants(id),
  draft_json jsonb not null check (jsonb_typeof(draft_json) = 'object' and pg_column_size(draft_json) <= 8192),
  draft_logo_asset_id uuid,
  -- Goes up by one on every saved draft; a save names the revision it started from.
  draft_revision integer not null default 1 check (draft_revision >= 1),
  published_json jsonb check (jsonb_typeof(published_json) = 'object' and pg_column_size(published_json) <= 8192),
  published_logo_asset_id uuid,
  -- The draft revision that was published.
  published_revision integer,
  published_at timestamptz,
  -- Platform identities (control plane, so no foreign key across planes).
  published_by uuid,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, draft_logo_asset_id) references app.media_assets(tenant_id, id),
  foreign key (tenant_id, published_logo_asset_id) references app.media_assets(tenant_id, id),
  -- Published columns are all set or all empty.
  check ((published_json is null) = (published_revision is null)
     and (published_json is null) = (published_at is null)
     and (published_json is null) = (published_by is null)),
  check (published_logo_asset_id is null or published_json is not null),
  check (published_revision is null or published_revision between 1 and draft_revision)
);

alter table app.branding enable row level security;
alter table app.branding force row level security;
create policy branding_tenant_scope on app.branding
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- No DELETE: a business always keeps its branding row.
grant select, insert on app.branding to app_runtime;
grant update (draft_json, draft_logo_asset_id, draft_revision, published_json, published_logo_asset_id,
              published_revision, published_at, published_by, updated_by, updated_at)
  on app.branding to app_runtime;

-- Public contact details shown on the storefront. Validated by the server; null = not shown.
alter table app.business_settings
  add column contact_phone text check (length(contact_phone) between 1 and 30),
  add column contact_whatsapp text check (length(contact_whatsapp) between 1 and 30),
  add column contact_email text check (length(contact_email) between 3 and 254),
  add column contact_address text check (length(contact_address) between 1 and 300);

-- >>> 20261231000100_app_branch_hours.sql

-- APP: branch ordering settings, weekly opening hours and closures (spec 9.2 `branches`,
-- `branch_hours`, `branch_closures`; 11.2; M3 BR-001). Adds four columns with defaults to
-- app.branches and two tables. Changes no existing values.
--
-- Hours are local wall-clock times in the business's IANA time zone
-- (app.business_settings.timezone), never UTC offsets. A slot that ends after midnight
-- belongs to the day it starts: Friday 18:00-02:00 is weekday 5, closes_next_day = true.
-- Closures are UTC instants; the server converts the business's local dates.

alter table app.branches
  add column address text check (length(address) between 1 and 300),
  -- Integer minor units in the business's currency (ADR-011).
  add column min_order_minor bigint not null default 0 check (min_order_minor between 0 and 100000000000),
  add column delivery_fee_minor bigint not null default 0 check (delivery_fee_minor between 0 and 100000000000),
  -- Stops new online orders without touching the hours (spec 11.2 `ordering_paused`).
  add column ordering_paused boolean not null default false;

create table app.branch_hours (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  branch_id uuid not null,
  -- ISO weekday: 1 = Monday ... 7 = Sunday.
  weekday smallint not null check (weekday between 1 and 7),
  opens_at time not null,
  closes_at time not null,
  closes_next_day boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id),
  -- Same-day slots end after they start; overnight slots end at or before their start time.
  check ((not closes_next_day and closes_at > opens_at) or (closes_next_day and closes_at <= opens_at)),
  unique (tenant_id, branch_id, weekday, opens_at)
);
create index branch_hours_branch_idx on app.branch_hours (tenant_id, branch_id, weekday);

create table app.branch_closures (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  branch_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text check (length(reason) between 1 and 100),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id),
  -- At most a year per closure.
  check (ends_at > starts_at and ends_at <= starts_at + interval '366 days')
);
create index branch_closures_branch_idx on app.branch_closures (tenant_id, branch_id, ends_at);

do $$
declare
  t text;
begin
  foreach t in array array['branch_hours', 'branch_closures'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy %I on app.%I for all to app_runtime
         using (tenant_id = app.current_tenant_id())
         with check (tenant_id = app.current_tenant_id())',
      t || '_tenant_scope', t);
  end loop;
end
$$;

-- Hours are replaced as a whole week and closures can be cancelled, so both may be deleted.
-- Neither is ever changed in place.
grant select, insert, delete on app.branch_hours to app_runtime;
grant select, insert, delete on app.branch_closures to app_runtime;

-- >>> 20270101000100_app_orders.sql

-- APP: orders, frozen item copies, status history, cash payments, duplicate protection,
-- order numbers, tracking codes and the outbox (spec 9.2 Orders, Money, Integrity,
-- Operations; 10.3; 11.3-11.6; M4 ORD-001, ORD-002). Adds nine tables. Changes no existing
-- rows or columns.
--
-- Prices are never read back from the menu once an order exists: every name and amount is
-- copied into the order when it is placed (spec 11.4 step 6). Money is integer minor units
-- in the order's currency (ADR-011). No tax yet: tax_minor stays 0 until an ADR adds tax.

-- Per-branch order numbers: #1, #2, ... The row is locked while a number is taken.
create table app.branch_order_counters (
  tenant_id uuid not null references app.tenants(id),
  branch_id uuid not null,
  -- The number the next order gets.
  next_number bigint not null default 1 check (next_number > 0),
  primary key (tenant_id, branch_id),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id)
);

create table app.orders (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  branch_id uuid not null,
  order_number bigint not null check (order_number > 0),
  fulfillment_type text not null check (fulfillment_type in ('pickup', 'delivery')),
  status text not null check (status in
    ('placed', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'completed', 'rejected', 'cancelled')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'pending', 'paid', 'partially_refunded', 'refunded', 'failed')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null check (subtotal_minor between 0 and 100000000000),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  delivery_minor bigint not null default 0 check (delivery_minor >= 0),
  total_minor bigint not null check (total_minor between 0 and 100000000000),
  -- Name, phone and optional email as the customer typed them. Guest checkout: no account.
  customer_snapshot jsonb not null check (jsonb_typeof(customer_snapshot) = 'object' and pg_column_size(customer_snapshot) <= 2048),
  -- Branch name, delivery address and the customer's note at the time of ordering.
  fulfillment_snapshot jsonb not null default '{}'
    check (jsonb_typeof(fulfillment_snapshot) = 'object' and pg_column_size(fulfillment_snapshot) <= 2048),
  -- Optimistic version for staff updates (spec 11.5).
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, branch_id, order_number),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id),
  check (discount_minor <= subtotal_minor),
  check (total_minor = subtotal_minor - discount_minor + tax_minor + delivery_minor)
);
create index orders_branch_recent on app.orders (tenant_id, branch_id, created_at desc, id);
create index orders_branch_queue on app.orders (tenant_id, branch_id, status, created_at desc);

create table app.order_items (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  -- Links back to the menu while those rows exist; the copies below are what counts.
  menu_item_id uuid,
  variant_id uuid,
  name_snapshot text not null check (length(name_snapshot) between 1 and 200),
  variant_snapshot text check (length(variant_snapshot) between 1 and 200),
  -- Item price with its size, before options.
  base_price_minor bigint not null check (base_price_minor >= 0),
  -- One unit including its options.
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity integer not null check (quantity between 1 and 100),
  line_total_minor bigint not null check (line_total_minor >= 0),
  sort_order integer not null default 0,
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  foreign key (tenant_id, menu_item_id) references app.menu_items(tenant_id, id),
  foreign key (tenant_id, variant_id) references app.item_variants(tenant_id, id),
  check (line_total_minor = quantity * unit_price_minor)
);
create index order_items_by_order on app.order_items (tenant_id, order_id);

create table app.order_item_modifiers (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  order_item_id uuid not null,
  option_id uuid,
  group_name_snapshot text not null check (length(group_name_snapshot) between 1 and 200),
  name_snapshot text not null check (length(name_snapshot) between 1 and 200),
  price_delta_minor bigint not null check (price_delta_minor >= 0),
  quantity integer not null default 1 check (quantity between 1 and 50),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_item_id) references app.order_items(tenant_id, id),
  foreign key (tenant_id, option_id) references app.modifier_options(tenant_id, id)
);
create index order_item_modifiers_by_item on app.order_item_modifiers (tenant_id, order_item_id);

-- Append-only: who moved the order, from what, to what, when and why (spec 11.3).
create table app.order_status_history (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  from_status text,
  to_status text not null,
  -- Null when the customer placed the order (guest checkout).
  actor_id uuid,
  reason text check (length(reason) between 1 and 500),
  occurred_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id)
);
create index order_status_history_by_order on app.order_status_history (tenant_id, order_id, occurred_at);

-- Cash for now: a pending row at checkout, marked paid only when staff confirm (spec 11.6).
create table app.payments (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  method text not null check (method in ('cash')),
  amount_minor bigint not null check (amount_minor between 0 and 100000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  recorded_by uuid,
  recorded_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  check ((status = 'paid') = (recorded_at is not null))
);
create index payments_by_order on app.payments (tenant_id, order_id);

-- Duplicate protection for checkout (spec 11.4 step 3). Saved in the order's own transaction,
-- so a failed checkout leaves no row behind. Rows are kept after expiry for now: a cleanup
-- job comes with the worker, and must never let a late retry place a second order.
create table app.order_idempotency_keys (
  tenant_id uuid not null references app.tenants(id),
  scope text not null check (scope in ('checkout')),
  key text not null check (key ~ '^[A-Za-z0-9_-]{16,100}$'),
  -- SHA-256 of the normalised request, so the same key with a different cart is refused.
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  order_id uuid,
  -- What the first request returned (no tracking code: only its hash is ever stored).
  response jsonb check (response is null or (jsonb_typeof(response) = 'object' and pg_column_size(response) <= 2048)),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (tenant_id, scope, key),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  check (expires_at > created_at)
);

-- Customers follow their order with a random code; only its SHA-256 is stored (spec 11.4 step 8).
create table app.order_tracking_tokens (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id)
);
create index order_tracking_tokens_by_order on app.order_tracking_tokens (tenant_id, order_id);

-- Events written in the same transaction as the change they describe, for the worker to
-- deliver after commit (spec 11.4, WORK-001). Payloads hold ids, never customer details.
create table app.outbox_events (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  aggregate_id uuid not null,
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4096),
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  state text not null default 'pending' check (state in ('pending', 'processing', 'done', 'dead')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  lease_until timestamptz,
  last_error_redacted text check (length(last_error_redacted) <= 500),
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  unique (tenant_id, dedupe_key)
);
create index outbox_events_pending on app.outbox_events (state, available_at) where state in ('pending', 'processing');

do $$
declare
  t text;
begin
  foreach t in array array['branch_order_counters', 'orders', 'order_items', 'order_item_modifiers',
                           'order_status_history', 'payments', 'order_idempotency_keys',
                           'order_tracking_tokens', 'outbox_events'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('alter table app.%I force row level security', t);
    execute format(
      'create policy %I on app.%I for all to app_runtime
         using (tenant_id = app.current_tenant_id())
         with check (tenant_id = app.current_tenant_id())',
      t || '_tenant_scope', t);
  end loop;
end
$$;

-- Placing an order only inserts, apart from taking the next number and completing the
-- duplicate-protection row. Staff status changes and payments add their grants with their
-- own slices. Nothing here may be deleted.
grant select, insert on app.branch_order_counters to app_runtime;
grant update (next_number) on app.branch_order_counters to app_runtime;
grant select, insert on app.orders to app_runtime;
grant select, insert on app.order_items to app_runtime;
grant select, insert on app.order_item_modifiers to app_runtime;
grant select, insert on app.order_status_history to app_runtime;
grant select, insert on app.payments to app_runtime;
grant select, insert on app.order_idempotency_keys to app_runtime;
grant update (order_id, response) on app.order_idempotency_keys to app_runtime;
grant select, insert on app.order_tracking_tokens to app_runtime;
grant select, insert on app.outbox_events to app_runtime;

-- >>> 20270102000100_app_order_status.sql

-- M4 slice 3 (ORD-003, spec 11.3 and 11.5): staff move orders through their statuses.
--
-- Status changes go through one core service that locks the order, checks the person's
-- permission and branch, the allowed transition and the version the screen last saw, then
-- appends history and an outbox event in the same transaction. The runtime login may change
-- only these three columns; prices, customer details and snapshots stay as placed.
--
-- Adds a grant only. No table, column or row changes.

grant update (status, version, updated_at) on app.orders to app_runtime;

-- >>> 20270103000100_app_cash_payments.sql

-- M4 slice 4 (PAY-001, spec 11.3 and 11.6): staff record cash received, and cash given back.
--
-- A payment is marked paid only when authorised staff confirm the cash arrived; who and when
-- are kept on the payment row. Cash given back is a separate refund row (spec 5.4 lists
-- `refunds`), so collected money and refunds stay distinguishable in reports. The payment
-- row keeps `paid` after a refund: the cash was collected, then returned.
--
-- Adds one table and three column grants. No existing row changes.

create table app.refunds (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  payment_id uuid not null,
  order_id uuid not null,
  method text not null check (method in ('cash')),
  amount_minor bigint not null check (amount_minor between 0 and 100000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  reason text not null check (length(reason) between 1 and 500),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, payment_id) references app.payments(tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  -- Full refunds only for now: one per payment, which also makes recording it safe to repeat.
  unique (tenant_id, payment_id)
);
create index refunds_by_order on app.refunds (tenant_id, order_id);

alter table app.refunds enable row level security;
alter table app.refunds force row level security;
create policy refunds_tenant_scope on app.refunds for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

grant select, insert on app.refunds to app_runtime;
-- Marking cash received: the payment's status and who/when, and the order's payment status.
grant update (status, recorded_by, recorded_at) on app.payments to app_runtime;
grant update (payment_status) on app.orders to app_runtime;

-- >>> 20270104000100_app_notifications.sql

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

-- >>> 20270105000100_app_branding_cover.sql

-- Storefront redesign: a cover photo for the storefront's hero banner, kept as a draft and
-- published with the rest of the branding, exactly like the logo (spec 7.4, ADR-021).
--
-- Adds two nullable columns to app.branding, each with a composite foreign key to
-- app.media_assets, so a business can only point at its own images. Widens the existing
-- column-limited update grant to the new columns. No existing rows change.

alter table app.branding
  add column draft_cover_asset_id uuid,
  add column published_cover_asset_id uuid,
  add foreign key (tenant_id, draft_cover_asset_id) references app.media_assets(tenant_id, id),
  add foreign key (tenant_id, published_cover_asset_id) references app.media_assets(tenant_id, id),
  add check (published_cover_asset_id is null or published_json is not null);

grant update (draft_cover_asset_id, published_cover_asset_id) on app.branding to app_runtime;

-- >>> 20270106000100_app_inventory_stock.sql

-- Inventory slice A (ADR-023): ingredients, stock per branch, and a permanent stock history.
--
-- app.ingredients         what the business buys or makes (Shami, Bun, Oil...), in one base
--                         unit: pieces, grams or millilitres. Shared by all branches.
-- app.ingredient_stock    the current balance and weighted average cost of one ingredient at
--                         one branch. Updated in the same transaction as each history entry,
--                         with the row locked, so simultaneous entries never mix up totals.
-- app.stock_movements     the permanent history: every purchase, waste, stock count (and,
--                         from slice B, sale and batch). Insert only: mistakes are fixed with
--                         a new entry, never by editing or deleting one.
--
-- Money: totals are whole minor units (bigint), as everywhere. Per-unit costs (a gram of
-- mince costs 1.25 paisa) need fractions, so `*_unit_cost` columns are numeric(20,6) minor
-- units per base unit; every total derived from them is rounded to whole minor units.
-- Stock may go below zero (ADR-023: a missed purchase never blocks a real sale).
--
-- Adds three tables. No existing row changes.

create table app.ingredients (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  unit text not null check (unit in ('piece', 'g', 'ml')),
  kind text not null default 'purchased' check (kind in ('purchased', 'prepared')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
-- One live ingredient per name; an archived one frees its name.
create unique index ingredients_live_name on app.ingredients (tenant_id, lower(name)) where archived_at is null;

create table app.ingredient_stock (
  tenant_id uuid not null references app.tenants(id),
  branch_id uuid not null,
  ingredient_id uuid not null,
  quantity numeric(14, 3) not null default 0 check (abs(quantity) <= 1000000000),
  avg_unit_cost numeric(20, 6) not null default 0 check (avg_unit_cost between 0 and 100000000000),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, branch_id, ingredient_id),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id),
  foreign key (tenant_id, ingredient_id) references app.ingredients(tenant_id, id)
);

create table app.stock_movements (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  branch_id uuid not null,
  ingredient_id uuid not null,
  kind text not null check (kind in ('purchase', 'waste', 'count', 'sale', 'batch_use', 'batch_make')),
  -- Signed, in the ingredient's base unit: + into stock, - out of it. A count that matched
  -- is recorded as 0 (the count happened).
  quantity numeric(14, 3) not null check (abs(quantity) <= 1000000000),
  -- Cost per base unit used for this entry (the purchase price, or the average at the time).
  unit_cost numeric(20, 6) not null check (unit_cost between 0 and 100000000000),
  -- quantity x unit_cost, rounded: + for stock in, - for stock out.
  value_minor bigint not null check (abs(value_minor) <= 100000000000),
  balance_after numeric(14, 3) not null,
  waste_reason text check (waste_reason in ('dropped', 'expired', 'burnt', 'spoiled', 'other')),
  supplier text check (length(supplier) between 1 and 120),
  note text check (length(note) between 1 and 300),
  order_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, branch_id) references app.branches(tenant_id, id),
  foreign key (tenant_id, ingredient_id) references app.ingredients(tenant_id, id),
  foreign key (tenant_id, order_id) references app.orders(tenant_id, id),
  check (kind <> 'purchase' or quantity > 0),
  check (kind <> 'waste' or (quantity < 0 and waste_reason is not null)),
  check (kind = 'count' or quantity <> 0),
  check (kind = 'waste' or waste_reason is null),
  check (kind = 'purchase' or supplier is null)
);
create index stock_movements_history on app.stock_movements (tenant_id, ingredient_id, branch_id, created_at desc, id);
create index stock_movements_by_branch_day on app.stock_movements (tenant_id, branch_id, created_at);

alter table app.ingredients enable row level security;
alter table app.ingredients force row level security;
create policy ingredients_tenant_scope on app.ingredients for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

alter table app.ingredient_stock enable row level security;
alter table app.ingredient_stock force row level security;
create policy ingredient_stock_tenant_scope on app.ingredient_stock for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

alter table app.stock_movements enable row level security;
alter table app.stock_movements force row level security;
create policy stock_movements_tenant_scope on app.stock_movements for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

grant select, insert on app.ingredients to app_runtime;
grant update (name, archived_at, updated_at) on app.ingredients to app_runtime;
grant select, insert on app.ingredient_stock to app_runtime;
grant update (quantity, avg_unit_cost, updated_at) on app.ingredient_stock to app_runtime;
-- The history is permanent: no update, no delete.
grant select, insert on app.stock_movements to app_runtime;

-- >>> 20270107000100_platform_domain_changes.sql

-- Storefront addresses chosen and changed by the platform owner (ADR-024).
-- Changing a business's address switches the old row off (status 'disabled', not primary) and
-- the new one on, so the control-plane login needs to update those two columns. Rows are never
-- deleted: the history of addresses stays, and a hostname stays tied to the business that had it.
-- No existing rows change.

grant update (status, is_primary) on platform.tenant_domains to platform_runtime;

-- >>> 20270108000100_app_storefront_merchandising.sql

-- APP: storefront merchandising (ADR-025). Category photos, featured items and item badges,
-- the storefront's offer bar, cart suggestion and section switches, and social links.
-- Adds nullable columns and columns with defaults; no existing values change (existing rows
-- take the defaults: not featured, no badges, sections shown).
--
-- Every new reference to another row is a composite foreign key with tenant_id, so a photo or
-- category can only belong to the same business. The existing grants already cover these
-- columns (app_runtime may select, insert and update these three tables).

-- A category's photo for the "Explore the menu" tiles (null = no photo).
alter table app.categories
  add column image_asset_id uuid,
  add foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id);

-- Featured items show in "Best sellers". Badges are a short fixed list, at most two per item.
alter table app.menu_items
  add column featured boolean not null default false,
  add column badges text[] not null default '{}'
    check (badges <@ array['new', 'bestseller', 'spicy', 'deal', 'vegetarian']::text[]
           and cardinality(badges) <= 2);

alter table app.business_settings
  -- One line above the storefront header, e.g. "Free dips on orders over Rs 1,500" (null = none).
  add column announcement_text text check (length(announcement_text) between 1 and 140),
  -- Optional: the category the offer bar links to.
  add column announcement_category_id uuid,
  -- The category whose items are suggested in the cart ("Add a drink or side?"); null = none.
  add column suggestion_category_id uuid,
  add column show_featured boolean not null default true,
  add column show_deals boolean not null default true,
  add column show_reorder boolean not null default true,
  -- Public profile links (https), validated by the server; null = not shown.
  add column social_instagram text check (length(social_instagram) between 12 and 300),
  add column social_facebook text check (length(social_facebook) between 12 and 300),
  add column social_tiktok text check (length(social_tiktok) between 12 and 300),
  add foreign key (tenant_id, announcement_category_id) references app.categories(tenant_id, id),
  add foreign key (tenant_id, suggestion_category_id) references app.categories(tenant_id, id);

-- >>> 20270109000100_app_storefront_banners.sql

-- APP: promo banners for the storefront carousel (ADR-025, slice 2). Adds one table; no
-- existing rows change.
--
-- Each banner is a wide photo (a checked branding upload), optional headline and text, and an
-- optional button that opens a menu item or jumps to a category of the same business. Banners
-- go live when saved (no draft). The server keeps at most 5 per business, under a lock on the
-- business's settings row; the checks here are a backstop.

create table app.storefront_banners (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  image_asset_id uuid not null,
  headline text check (length(headline) between 1 and 60),
  body text check (length(body) between 1 and 120),
  button_text text check (length(button_text) between 1 and 24),
  link_item_id uuid,
  link_category_id uuid,
  active boolean not null default true,
  sort_order integer not null default 0 check (sort_order between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id),
  foreign key (tenant_id, link_item_id) references app.menu_items(tenant_id, id),
  foreign key (tenant_id, link_category_id) references app.categories(tenant_id, id),
  -- At most one link, and a button only with a link.
  check (link_item_id is null or link_category_id is null),
  check (button_text is null or link_item_id is not null or link_category_id is not null)
);

create index storefront_banners_order on app.storefront_banners (tenant_id, sort_order);

alter table app.storefront_banners enable row level security;
alter table app.storefront_banners force row level security;
create policy storefront_banners_tenant_scope on app.storefront_banners
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- Deleting a banner is an ordinary action: it holds no money or history.
grant select, insert, delete on app.storefront_banners to app_runtime;
grant update (image_asset_id, headline, body, button_text, link_item_id, link_category_id, active,
              sort_order, updated_at) on app.storefront_banners to app_runtime;
