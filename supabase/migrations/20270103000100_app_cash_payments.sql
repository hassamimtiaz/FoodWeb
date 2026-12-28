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
