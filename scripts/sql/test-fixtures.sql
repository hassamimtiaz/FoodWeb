-- TEST FIXTURES, LOCAL ONLY (spec 18.4). Five fictional businesses, fake data only.
-- Loaded by scripts/test-fixtures.mjs before a test run and removed after it
-- (test-fixtures-clean.sql), so they never mix with businesses you onboard yourself.
-- Never run against a hosted project. Every user's password: password123.
--
-- Tenant A: Test Grill   00000000-0000-4000-a000-00000000000a   PKR, Asia/Karachi
-- Tenant B: Test Pizza   00000000-0000-4000-a000-00000000000b   USD, America/New_York
-- Tenant C: Test Cafe    00000000-0000-4000-a000-00000000000c   PKR; starts with an empty menu. For
--           status tests (suspend/resume) and menu-editing tests, so they never disturb A
--           and B, which other tests read at the same time.
-- Tenant D: Test Bakery  00000000-0000-4000-a000-00000000000d   PKR; still Setting up, ready to publish
--           except for a phone number. Only the publish browser test uses it.
-- Tenant E: Test Diner   00000000-0000-4000-a000-00000000000e   PKR; active and open all week,
--           with sizes and option groups, two branches (Main and Uptown) and its own staff
--           (owner, cashier, kitchen, and a manager for Uptown only). For checkout and order tests.
-- Every account ends in @example.test: the cleanup removes exactly those.

-- ---------------------------------------------------------------------------
-- Auth users (local GoTrue). One row in auth.users and one email identity each.
-- ---------------------------------------------------------------------------
with u(id, email) as (values
  ('00000000-0000-4000-b000-000000000001'::uuid, 'platform@example.test'),
  ('00000000-0000-4000-b000-000000000002'::uuid, 'owner.grill@example.test'),
  ('00000000-0000-4000-b000-000000000003'::uuid, 'owner.pizza@example.test'),
  ('00000000-0000-4000-b000-000000000004'::uuid, 'multi@example.test'),
  ('00000000-0000-4000-b000-000000000005'::uuid, 'manager.grill@example.test'),
  ('00000000-0000-4000-b000-000000000006'::uuid, 'cashier.grill@example.test'),
  ('00000000-0000-4000-b000-000000000007'::uuid, 'kitchen.grill@example.test'),
  ('00000000-0000-4000-b000-000000000008'::uuid, 'disabled@example.test'),
  ('00000000-0000-4000-b000-000000000009'::uuid, 'nobody@example.test'),
  ('00000000-0000-4000-b000-000000000010'::uuid, 'owner.cafe@example.test'),
  ('00000000-0000-4000-b000-000000000011'::uuid, 'owner.bakery@example.test'),
  ('00000000-0000-4000-b000-000000000012'::uuid, 'admin.bakery@example.test'),
  ('00000000-0000-4000-b000-000000000013'::uuid, 'owner.diner@example.test'),
  ('00000000-0000-4000-b000-000000000014'::uuid, 'cashier.diner@example.test'),
  ('00000000-0000-4000-b000-000000000015'::uuid, 'kitchen.diner@example.test'),
  ('00000000-0000-4000-b000-000000000016'::uuid, 'manager.diner@example.test')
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
-- Control plane. The deployment row comes from scripts/sql/local-deployment.sql.
-- ---------------------------------------------------------------------------

-- Identities as they would be recorded on first sign-in (issuer of the local Auth server).
insert into platform.identities (id, auth_issuer, auth_subject, email)
select ('00000000-0000-4000-d000-' || right(u.id::text, 12))::uuid, 'http://127.0.0.1:54321/auth/v1', u.id::text, u.email
from auth.users u
where u.email like '%@example.test' and u.email <> 'nobody@example.test';

-- The tests' own platform owner (separate from the local owner db:reset:local creates).
insert into platform.platform_memberships (identity_id, role)
values ('00000000-0000-4000-d000-000000000001', 'owner');

insert into platform.tenants (id, name, slug, deployment_id, status, created_by) values
  ('00000000-0000-4000-a000-00000000000a', 'Test Grill', 'testgrill', '00000000-0000-4000-c000-000000000001', 'active', '00000000-0000-4000-d000-000000000001'),
  ('00000000-0000-4000-a000-00000000000b', 'Test Pizza', 'testpizza', '00000000-0000-4000-c000-000000000001', 'active', '00000000-0000-4000-d000-000000000001'),
  ('00000000-0000-4000-a000-00000000000c', 'Test Cafe', 'testcafe', '00000000-0000-4000-c000-000000000001', 'active', '00000000-0000-4000-d000-000000000001'),
  ('00000000-0000-4000-a000-00000000000d', 'Test Bakery', 'testbakery', '00000000-0000-4000-c000-000000000001', 'onboarding', '00000000-0000-4000-d000-000000000001'),
  ('00000000-0000-4000-a000-00000000000e', 'Test Diner', 'testdiner', '00000000-0000-4000-c000-000000000001', 'active', '00000000-0000-4000-d000-000000000001');

insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at) values
  ('00000000-0000-4000-a000-00000000000a', 'testgrill.localhost', 'platform_subdomain', 'active', true, true, now()),
  ('00000000-0000-4000-a000-00000000000b', 'testpizza.localhost', 'platform_subdomain', 'active', true, true, now()),
  ('00000000-0000-4000-a000-00000000000c', 'testcafe.localhost', 'platform_subdomain', 'active', true, true, now()),
  ('00000000-0000-4000-a000-00000000000d', 'testbakery.localhost', 'platform_subdomain', 'active', true, true, now()),
  ('00000000-0000-4000-a000-00000000000e', 'testdiner.localhost', 'platform_subdomain', 'active', true, true, now());

insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000002', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-d000-000000000003', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000c', '00000000-0000-4000-d000-000000000010', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-d000-000000000011', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-d000-000000000012', 'admin', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000004', 'admin', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-d000-000000000004', 'admin', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000005', 'branch_manager', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000006', 'cashier', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000007', 'kitchen', 'assigned', 'active'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000008', 'admin', 'all', 'disabled'),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-d000-000000000013', 'owner', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-d000-000000000014', 'cashier', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-d000-000000000015', 'kitchen', 'all', 'active'),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-d000-000000000016', 'branch_manager', 'assigned', 'active');

-- Branch A1 = Main, A2 = Riverside. The Riverside manager only sees A2.
insert into platform.membership_branch_grants (tenant_id, identity_id, branch_id) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000005', '00000000-0000-4000-e000-0000000000a2'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000006', '00000000-0000-4000-e000-0000000000a1'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-d000-000000000007', '00000000-0000-4000-e000-0000000000a1'),
  -- Test Diner: the manager only sees Uptown (E2). Branches are created further down, so this
  -- grant refers to it by id only.
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-d000-000000000016', '00000000-0000-4000-e000-0000000000e2');

-- ---------------------------------------------------------------------------
-- Data plane
-- ---------------------------------------------------------------------------
insert into app.tenants (id) values
  ('00000000-0000-4000-a000-00000000000a'),
  ('00000000-0000-4000-a000-00000000000b'),
  ('00000000-0000-4000-a000-00000000000c'),
  ('00000000-0000-4000-a000-00000000000d'),
  ('00000000-0000-4000-a000-00000000000e');

insert into app.business_settings (tenant_id, currency, timezone) values
  ('00000000-0000-4000-a000-00000000000a', 'PKR', 'Asia/Karachi'),
  ('00000000-0000-4000-a000-00000000000b', 'USD', 'America/New_York'),
  ('00000000-0000-4000-a000-00000000000c', 'PKR', 'Asia/Karachi'),
  ('00000000-0000-4000-a000-00000000000d', 'PKR', 'Asia/Karachi');
insert into app.business_settings (tenant_id, currency, timezone, public_enabled, contact_phone) values
  ('00000000-0000-4000-a000-00000000000e', 'PKR', 'Asia/Karachi', true, '+92 300 1112223');

insert into app.branches (tenant_id, id, name, slug) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-e000-0000000000a1', 'Main', 'main'),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-e000-0000000000a2', 'Riverside', 'riverside'),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-e000-0000000000b1', 'Downtown', 'downtown'),
  ('00000000-0000-4000-a000-00000000000c', '00000000-0000-4000-e000-0000000000c1', 'Main', 'main');

insert into app.categories (tenant_id, id, name, slug, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a1', 'Burgers', 'burgers', true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a2', 'Wraps', 'wraps', true, 20),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-f000-0000000000a3', 'Seasonal (draft)', 'seasonal', false, 30),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-f000-0000000000b1', 'Pizza', 'pizza', true, 10);

insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a1', '00000000-0000-4000-f000-0000000000a1', 'Grill Burger', 'grill-burger', 35000, true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a2', '00000000-0000-4000-f000-0000000000a2', 'Chicken Wrap', 'chicken-wrap', 30000, true, 10),
  ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-9000-0000000000a3', '00000000-0000-4000-f000-0000000000a2', 'Wrap Platter', 'wrap-platter', 95000, true, 20),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9000-0000000000b1', '00000000-0000-4000-f000-0000000000b1', 'Margherita', 'margherita', 1200, true, 10);

-- Sizes: only Test Pizza has them, for the isolation tests.
insert into app.item_variants (tenant_id, id, item_id, name, price_delta_minor, sort_order) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9100-0000000000b1', '00000000-0000-4000-9000-0000000000b1', 'Small', 0, 10),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9100-0000000000b2', '00000000-0000-4000-9000-0000000000b1', 'Large', 500, 20);

-- Option groups: only Test Pizza has one, linked to Margherita, for the isolation tests.
insert into app.modifier_groups (tenant_id, id, name, min_selections, max_selections) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9200-0000000000b1', 'Toppings', 0, 3);
insert into app.modifier_options (tenant_id, id, group_id, name, price_delta_minor, sort_order) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9300-0000000000b1', '00000000-0000-4000-9200-0000000000b1', 'Olives', 100, 10),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9300-0000000000b2', '00000000-0000-4000-9200-0000000000b1', 'Mushrooms', 150, 20);
insert into app.item_modifier_groups (tenant_id, item_id, group_id, display_order) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-9000-0000000000b1', '00000000-0000-4000-9200-0000000000b1', 10);

-- Hours: Test Pizza only (isolation tests). Weekdays 11:00-22:00, Friday late until 01:00, and
-- one closure a year ahead. Test Grill and Test Cafe start with no hours (always closed).
insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-e000-0000000000b1', 1, '11:00', '22:00', false),
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-e000-0000000000b1', 5, '11:00', '01:00', true);
insert into app.branch_closures (tenant_id, branch_id, starts_at, ends_at, reason, created_by) values
  ('00000000-0000-4000-a000-00000000000b', '00000000-0000-4000-e000-0000000000b1',
   now() + interval '365 days', now() + interval '366 days', 'Fake holiday', '00000000-0000-4000-b000-000000000003');

-- Branding: only Test Pizza has a stored (and published) theme, for the isolation tests. Test
-- Grill and Test Cafe start from the defaults, as a business with no saved draft does.
insert into app.branding (tenant_id, draft_json, draft_revision, published_json, published_revision, published_at,
                          published_by, updated_by) values
  ('00000000-0000-4000-a000-00000000000b',
   '{"schemaVersion":1,"brandName":"Test Pizza","tagline":"Fake slices","template":"modern","primaryColor":"#B91C1C","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"lora","radius":"small"}',
   1,
   '{"schemaVersion":1,"brandName":"Test Pizza","tagline":"Fake slices","template":"modern","primaryColor":"#B91C1C","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"lora","radius":"small"}',
   1, now(), '00000000-0000-4000-b000-000000000003', '00000000-0000-4000-b000-000000000003');

-- ---------------------------------------------------------------------------
-- Test Bakery: ready to publish except for a phone number (publish browser test only).
-- ---------------------------------------------------------------------------
insert into app.branches (tenant_id, id, name, slug, address, pickup_enabled) values
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-e000-0000000000d1', 'Main', 'main', '1 Fake Lane', true);
insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day) values
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-e000-0000000000d1', 2, '08:00', '18:00', false);
insert into app.categories (tenant_id, id, name, slug, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-f000-0000000000d1', 'Breads', 'breads', true, 10);
insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000d', '00000000-0000-4000-9000-0000000000d1', '00000000-0000-4000-f000-0000000000d1', 'Fake Loaf', 'fake-loaf', 25000, true, 10);
insert into app.branding (tenant_id, draft_json, draft_revision, published_json, published_revision, published_at,
                          published_by, updated_by) values
  ('00000000-0000-4000-a000-00000000000d',
   '{"schemaVersion":1,"brandName":"Test Bakery","tagline":"","template":"modern","primaryColor":"#B45309","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"inter","radius":"small"}',
   1,
   '{"schemaVersion":1,"brandName":"Test Bakery","tagline":"","template":"modern","primaryColor":"#B45309","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"inter","radius":"small"}',
   1, now(), '00000000-0000-4000-b000-000000000011', '00000000-0000-4000-b000-000000000011');

-- ---------------------------------------------------------------------------
-- Test Diner: active, open all week (00:00 to 00:00 the next day), pickup and delivery.
-- Checkout browser tests order from it; the price-change test edits only Diner Shake.
-- ---------------------------------------------------------------------------
insert into app.branches (tenant_id, id, name, slug, address, pickup_enabled, delivery_enabled, delivery_fee_minor) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-e000-0000000000e1', 'Main', 'main', '9 Fake Avenue', true, true, 15000),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-e000-0000000000e2', 'Uptown', 'uptown', '12 Fake Road', true, true, 15000);
insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day)
select '00000000-0000-4000-a000-00000000000e', b, d, '00:00', '00:00', true
from generate_series(1, 7) d,
     unnest(array['00000000-0000-4000-e000-0000000000e1', '00000000-0000-4000-e000-0000000000e2']::uuid[]) b;
insert into app.categories (tenant_id, id, name, slug, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-f000-0000000000e1', 'Mains', 'mains', true, 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-f000-0000000000e2', 'Drinks', 'drinks', true, 20);
insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published, sort_order) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9000-0000000000e1', '00000000-0000-4000-f000-0000000000e1', 'Diner Burger', 'diner-burger', 50000, true, 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9000-0000000000e2', '00000000-0000-4000-f000-0000000000e1', 'Diner Fries', 'diner-fries', 20000, true, 20),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9000-0000000000e3', '00000000-0000-4000-f000-0000000000e2', 'Diner Shake', 'diner-shake', 30000, true, 10);
insert into app.item_variants (tenant_id, id, item_id, name, price_delta_minor, sort_order) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9100-0000000000e1', '00000000-0000-4000-9000-0000000000e2', 'Regular', 0, 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9100-0000000000e2', '00000000-0000-4000-9000-0000000000e2', 'Large', 10000, 20);
insert into app.modifier_groups (tenant_id, id, name, min_selections, max_selections) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9200-0000000000e1', 'Sauces', 0, 2),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9200-0000000000e2', 'Dip', 1, 1);
insert into app.modifier_options (tenant_id, id, group_id, name, price_delta_minor, sort_order) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9300-0000000000e1', '00000000-0000-4000-9200-0000000000e1', 'Cheese', 5000, 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9300-0000000000e2', '00000000-0000-4000-9200-0000000000e1', 'Garlic mayo', 0, 20),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9300-0000000000e3', '00000000-0000-4000-9200-0000000000e2', 'Ketchup', 0, 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9300-0000000000e4', '00000000-0000-4000-9200-0000000000e2', 'Chilli', 2000, 20);
insert into app.item_modifier_groups (tenant_id, item_id, group_id, display_order) values
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9000-0000000000e1', '00000000-0000-4000-9200-0000000000e1', 10),
  ('00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-9000-0000000000e2', '00000000-0000-4000-9200-0000000000e2', 10);
insert into app.branding (tenant_id, draft_json, draft_revision, published_json, published_revision, published_at,
                          published_by, updated_by) values
  ('00000000-0000-4000-a000-00000000000e',
   '{"schemaVersion":1,"brandName":"Test Diner","tagline":"Fake food, real orders","template":"modern","primaryColor":"#0F766E","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"inter","radius":"medium"}',
   1,
   '{"schemaVersion":1,"brandName":"Test Diner","tagline":"Fake food, real orders","template":"modern","primaryColor":"#0F766E","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"inter","radius":"medium"}',
   1, now(), '00000000-0000-4000-a000-00000000000e', '00000000-0000-4000-a000-00000000000e');
