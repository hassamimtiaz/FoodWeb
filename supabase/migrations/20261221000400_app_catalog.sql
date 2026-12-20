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
