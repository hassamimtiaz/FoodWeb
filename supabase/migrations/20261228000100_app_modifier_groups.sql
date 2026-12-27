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
