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
