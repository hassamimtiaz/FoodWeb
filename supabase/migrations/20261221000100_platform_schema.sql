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
