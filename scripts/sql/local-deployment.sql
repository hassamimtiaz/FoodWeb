-- LOCAL DEVELOPMENT ONLY. Registers the local database as the shared deployment that new
-- businesses are placed on (spec 16.1, manual provider). Its id is APP_DEPLOYMENT_ID in
-- apps/web/.env.local. Production registers its own: docs/runbooks/register-deployment.md.
insert into platform.deployments (id, name, kind, environment, project_ref, region, db_secret_ref, storage_secret_ref, schema_version, status)
values ('00000000-0000-4000-c000-000000000001', 'shared-pool-001', 'shared', 'development', 'local', 'local',
        'env:APP_DATABASE_URL', 'env:LOCAL_STORAGE', 'local', 'ready')
on conflict (id) do nothing;
