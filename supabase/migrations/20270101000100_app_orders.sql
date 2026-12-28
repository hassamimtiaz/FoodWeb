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
