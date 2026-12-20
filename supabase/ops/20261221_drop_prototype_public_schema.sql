-- ONE-OFF, for the live project only. Removes everything the first prototype created
-- in the public schema (migrations 20261211000000 and 20261218000000).
-- Checked on 2026-12-21: those tables hold no rows and auth.users is empty.
-- Afterwards, mark those two migrations as reverted (see docs/runbooks/reset-prototype.md).
-- Runs as one transaction: any error undoes all of it.

begin;

-- Stops the old trigger from firing on new sign-ups once its function is gone.
drop trigger if exists on_auth_user_created on auth.users;

drop table if exists
  public.order_status_events, public.order_items, public.orders, public.tenant_order_counters,
  public.discounts, public.item_addon_groups, public.addon_options, public.addon_groups,
  public.item_variants, public.items, public.categories,
  public.tenant_invites, public.tenant_members, public.platform_admins, public.profiles,
  public.domains, public.tenants;

drop function if exists
  public.save_item, public.create_category, public.slugify, public.accept_invite,
  public.get_invite, public.set_tenant_status, public.create_tenant, public.create_owner_invite,
  public.set_item_availability, public.log_order_status, public.assign_order_number,
  public.is_tenant_manager, public.is_tenant_staff, public.has_tenant_role,
  public.is_platform_admin, public.handle_new_user, public.set_updated_at;

drop type if exists
  public.discount_scope, public.discount_type, public.fulfillment_type, public.order_channel,
  public.order_status, public.member_role, public.tenant_status;

drop extension if exists citext;

commit;
