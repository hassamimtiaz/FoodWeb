-- LOCAL DEVELOPMENT ONLY (spec 18.4). Deterministic fixtures, fake data only.
-- Loaded by `pnpm db:reset:local`. Never run against a hosted project.
-- Every user's password: password123

-- Tenant A: Food Web     00000000-0000-4000-a000-00000000000a
-- Tenant B: Test Pizza   00000000-0000-4000-a000-00000000000b

-- ---------------------------------------------------------------------------
-- Auth users (local GoTrue). One row in auth.users and one email identity each.
-- ---------------------------------------------------------------------------
with u(id, email) as (values
  ('00000000-0000-4000-b000-000000000001'::uuid, 'platform@example.test'),
  ('00000000-0000-4000-b000-000000000002'::uuid, 'owner.foodweb@example.test'),
  ('00000000-0000-4000-b000-000000000003'::uuid, 'owner.pizza@example.test'),
  ('00000000-0000-4000-b000-000000000004'::uuid, 'multi@example.test'),
  ('00000000-0000-4000-b000-000000000005'::uuid, 'manager.gulberg@example.test'),
  ('00000000-0000-4000-b000-000000000006'::uuid, 'cashier.foodweb@example.test'),
  ('00000000-0000-4000-b000-000000000007'::uuid, 'kitchen.foodweb@example.test'),
  ('00000000-0000-4000-b000-000000000008'::uuid, 'disabled@example.test'),
  ('00000000-0000-4000-b000-000000000009'::uuid, 'nobody@example.test')
),
inserted as (
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  )
  select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
         extensions.crypt('password123', extensions.gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
  from u
  returning id, email
)
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, 'email',
       jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now()
from inserted;

-- ---------------------------------------------------------------------------
-- Control plane
-- ---------------------------------------------------------------------------
insert into platform.deployments (id, name, kind, environment, project_ref, region, db_secret_ref, storage_secret_ref, schema_version, status)
values ('00000000-0000-4000-c000-000000000001', 'shared-pool-001', 'shared', 'development', 'local', 'local',
        'env:APP_DATABASE_URL', 'env:LOCAL_STORAGE', '20261221000400', 'ready');

-- Identities as they would be recorded on first sign-in (issuer of the local Auth server).
insert into platform.identities (id, auth_issuer, auth_subject, email)
select ('00000000-0000-4000-d000-' || right(u.id::text, 12))::uuid, 'http://127.0.0.1:54321/auth/v1', u.id::text, u.email
from auth.users u
where u.email like '%@example.test' and u.email <> 'nobody@example.test';

insert into platform.platform_memberships (identity_id, role)
values ('00000000-0000-4000-d000-000000000001', 'owner');

insert into platform.tenants (id, name, slug, deployment_id, status) values
  ('00000000-0000-4000-a000-00000000000a', 'Food Web', 'foodweb', '00000000-0000-4000-c000-000000000001', 'active'),
  ('00000000-0000-4000-a000-00000000000b', 'Test Pizza', 'testpizza', '00000000-0000-4000-c000-000000000001', 'active');

insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at) values
  ('00000000-0000-4000-a000-00000000000a', 'foodweb.localhost', 'platform_subdomain', 'active', true, true, now()),
  ('00000000-0000-4000-a000-00000000000b', 'testpizza.localhost', 'platform_subdomain', 'active', true, true, now());

insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000002', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-d000-000000000003', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000004', 'admin', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-d000-000000000004', 'admin', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000005', 'branch_manager', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000006', 'cashier', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000007', 'kitchen', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000008', 'admin', 'all', 'disabled');

-- Branch A1 = Main, A2 = Gulberg. The Gulberg manager only sees A2.
insert into platform.membership_branch_grants (tenant_id, identity_id, branch_id) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000005', '00000000-0000-4000-e000-0000000000a2'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000006', '00000000-0000-4000-e000-0000000000a1'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000007', '00000000-0000-4000-e000-0000000000a1');

-- ---------------------------------------------------------------------------
-- Data plane
-- ---------------------------------------------------------------------------
insert into app.tenants (id) values
  ('00000000-0000-4000-a000-00000000000a'),
  ('00000000-0000-4000-a000-00000000000b');

insert into app.branches (tenant_id, id, name, slug) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-e000-0000000000a1', 'Main', 'main'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-e000-0000000000a2', 'Gulberg', 'gulberg'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-e000-0000000000b1', 'Downtown', 'downtown');

insert into app.categories (tenant_id, id, name, slug, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a1', 'Burgers', 'burgers', true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a2', 'Shawarma', 'shawarma', true, 20),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a3', 'Seasonal (draft)', 'seasonal', false, 30),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-f000-0000000000b1', 'Pizza', 'pizza', true, 10);

insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a1', '00000000-0000-4000-f000-0000000000a1', 'Anda Shami Burger', 'anda-shami-burger', 35000, true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a2', '00000000-0000-4000-f000-0000000000a2', 'Shawarma', 'shawarma', 30000, true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a3', '00000000-0000-4000-f000-0000000000a2', 'Shawarma Platter', 'shawarma-platter', 95000, true, 20),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9000-0000000000b1', '00000000-0000-4000-f000-0000000000b1', 'Margherita', 'margherita', 120000, true, 10);
