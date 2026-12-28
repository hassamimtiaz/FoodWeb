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
