-- TEST CLEANUP, LOCAL ONLY. Removes the test fixtures and everything the tests created,
-- leaving businesses and accounts you made yourself untouched. Run by
-- scripts/test-fixtures.mjs before loading fixtures and after each test run.
--
-- What counts as test data:
--   identities  email ends in @example.test, a foreign issuer, or no local Auth user
--               behind it (tests record some identities directly, without signing in)
--   businesses  the five fixture businesses, and any business created by a test identity
--   auth users  email ends in @example.test
-- Runs as postgres in the local container (bypasses RLS; the runtime roles can't delete).

begin;

create temp table test_identities on commit drop as
select i.id
from platform.identities i
where i.email like '%@example.test'
   or i.auth_issuer <> 'http://127.0.0.1:54321/auth/v1'
   or not exists (select 1 from auth.users u where u.id::text = i.auth_subject);

create temp table test_tenants on commit drop as
select t.id
from platform.tenants t
where t.id in ('00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-a000-00000000000b',
               '00000000-0000-4000-a000-00000000000c', '00000000-0000-4000-a000-00000000000d',
               '00000000-0000-4000-a000-00000000000e')
   or t.created_by in (select id from test_identities);

-- Data plane, children first.
delete from app.stock_movements where tenant_id in (select id from test_tenants);
delete from app.ingredient_stock where tenant_id in (select id from test_tenants);
delete from app.ingredients where tenant_id in (select id from test_tenants);
delete from app.order_item_modifiers where tenant_id in (select id from test_tenants);
delete from app.order_items where tenant_id in (select id from test_tenants);
delete from app.order_status_history where tenant_id in (select id from test_tenants);
delete from app.refunds where tenant_id in (select id from test_tenants);
delete from app.payments where tenant_id in (select id from test_tenants);
delete from app.order_tracking_tokens where tenant_id in (select id from test_tenants);
delete from app.order_idempotency_keys where tenant_id in (select id from test_tenants);
delete from app.notification_deliveries where tenant_id in (select id from test_tenants);
delete from app.outbox_events where tenant_id in (select id from test_tenants);
delete from app.orders where tenant_id in (select id from test_tenants);
delete from app.branch_order_counters where tenant_id in (select id from test_tenants);
-- Banners point at images, items and categories (ADR-025).
delete from app.storefront_banners where tenant_id in (select id from test_tenants);
delete from app.item_modifier_groups where tenant_id in (select id from test_tenants);
delete from app.modifier_options where tenant_id in (select id from test_tenants);
delete from app.modifier_groups where tenant_id in (select id from test_tenants);
delete from app.item_variants where tenant_id in (select id from test_tenants);
delete from app.menu_items where tenant_id in (select id from test_tenants);
-- Storefront links (ADR-025) point at categories and images; clear them before those go.
update app.business_settings set announcement_category_id = null, suggestion_category_id = null
 where tenant_id in (select id from test_tenants);
update app.categories set image_asset_id = null where tenant_id in (select id from test_tenants);
delete from app.branding where tenant_id in (select id from test_tenants);
delete from app.media_assets where tenant_id in (select id from test_tenants);
delete from app.categories where tenant_id in (select id from test_tenants);
delete from app.branch_hours where tenant_id in (select id from test_tenants);
delete from app.branch_closures where tenant_id in (select id from test_tenants);
delete from app.branches where tenant_id in (select id from test_tenants);
delete from app.business_settings where tenant_id in (select id from test_tenants);
delete from app.tenants where id in (select id from test_tenants);

-- Control plane, children first.
delete from platform.platform_audit_logs
 where tenant_id in (select id from test_tenants) or actor_id in (select id from test_identities);
delete from platform.provisioning_jobs
 where tenant_id in (select id from test_tenants) or created_by in (select id from test_identities);
delete from platform.invitations
 where tenant_id in (select id from test_tenants)
    or invited_by in (select id from test_identities) or redeemed_by in (select id from test_identities);
delete from platform.membership_branch_grants
 where tenant_id in (select id from test_tenants) or identity_id in (select id from test_identities);
delete from platform.tenant_memberships
 where tenant_id in (select id from test_tenants) or identity_id in (select id from test_identities);
delete from platform.tenant_domains where tenant_id in (select id from test_tenants);
delete from platform.tenants where id in (select id from test_tenants);
delete from platform.platform_memberships where identity_id in (select id from test_identities);
delete from platform.identities where id in (select id from test_identities);

-- Auth users; their identities and sessions cascade.
delete from auth.users where email like '%@example.test';

commit;
