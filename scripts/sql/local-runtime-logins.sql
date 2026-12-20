-- LOCAL DEVELOPMENT ONLY. Login users for the runtime roles, with throwaway passwords.
-- Production logins are created by hand with generated passwords (docs/runbooks).
do $$
begin
  if not exists (select from pg_roles where rolname = 'app_runtime_login') then
    create role app_runtime_login login inherit nobypassrls password 'local-app-runtime';
  end if;
  if not exists (select from pg_roles where rolname = 'platform_runtime_login') then
    create role platform_runtime_login login inherit nobypassrls password 'local-platform-runtime';
  end if;
end
$$;
grant app_runtime to app_runtime_login;
grant platform_runtime to platform_runtime_login;
