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
