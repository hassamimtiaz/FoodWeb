-- APP: storefront merchandising (ADR-025). Category photos, featured items and item badges,
-- the storefront's offer bar, cart suggestion and section switches, and social links.
-- Adds nullable columns and columns with defaults; no existing values change (existing rows
-- take the defaults: not featured, no badges, sections shown).
--
-- Every new reference to another row is a composite foreign key with tenant_id, so a photo or
-- category can only belong to the same business. The existing grants already cover these
-- columns (app_runtime may select, insert and update these three tables).

-- A category's photo for the "Explore the menu" tiles (null = no photo).
alter table app.categories
  add column image_asset_id uuid,
  add foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id);

-- Featured items show in "Best sellers". Badges are a short fixed list, at most two per item.
alter table app.menu_items
  add column featured boolean not null default false,
  add column badges text[] not null default '{}'
    check (badges <@ array['new', 'bestseller', 'spicy', 'deal', 'vegetarian']::text[]
           and cardinality(badges) <= 2);

alter table app.business_settings
  -- One line above the storefront header, e.g. "Free dips on orders over Rs 1,500" (null = none).
  add column announcement_text text check (length(announcement_text) between 1 and 140),
  -- Optional: the category the offer bar links to.
  add column announcement_category_id uuid,
  -- The category whose items are suggested in the cart ("Add a drink or side?"); null = none.
  add column suggestion_category_id uuid,
  add column show_featured boolean not null default true,
  add column show_deals boolean not null default true,
  add column show_reorder boolean not null default true,
  -- Public profile links (https), validated by the server; null = not shown.
  add column social_instagram text check (length(social_instagram) between 12 and 300),
  add column social_facebook text check (length(social_facebook) between 12 and 300),
  add column social_tiktok text check (length(social_tiktok) between 12 and 300),
  add foreign key (tenant_id, announcement_category_id) references app.categories(tenant_id, id),
  add foreign key (tenant_id, suggestion_category_id) references app.categories(tenant_id, id);
