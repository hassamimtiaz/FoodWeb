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
