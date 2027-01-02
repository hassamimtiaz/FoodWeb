# ADR-025: Storefront merchandising: featured items, badges, category photos, offer bar and suggestions

**Date:** 2027-01-01 · **Status:** Accepted

## Context

The pilot restaurant found the storefront plain next to the ordering sites of large fast-food
chains. Those sites share a few patterns: an offer line at the top, category tiles with photos,
"best sellers" and "deals" rows, labels such as *New* or *Spicy*, one-tap add for simple items,
pickup or delivery chosen up front, "order again", and a suggestion in the cart. The spec's
storefront (13.3) is configuration-driven but has no data for any of this. Only the layout
ideas are taken; no brand's look, wording or assets.

## Decision

- **Item flags on `app.menu_items`:** `featured` (shown in *Best sellers*) and `badges`, a
  fixed list (`new`, `bestseller`, `spicy`, `deal`, `vegetarian`), at most two per item, checked
  by the server and by a database check. Items with the *Deal* badge also show in *Deals*.
  Staff with `menu.manage` set them on the item form.
- **Category photo:** `app.categories.image_asset_id`, a ready *menu* image of the same business
  (composite foreign key), cropped square. It is public only while the category is public.
- **Storefront settings on `app.business_settings`:** an offer bar (`announcement_text`, one
  line, at most 140 characters, optionally linking to a category), the category whose items are
  suggested in the cart (`suggestion_category_id`), and switches for the *Best sellers*,
  *Deals* and *Order again* sections. Category references are composite foreign keys; archived
  or hidden categories are simply not linked or suggested. Managed with `branding.manage` on
  Settings -> Storefront, live at once (not drafted like branding).
- **Social links** (`social_instagram`, `social_facebook`, `social_tiktok`) with the contact
  details: https links to that network's own site only.
- **Browser-only features, no new data:** one-tap add for items with no sizes and no option
  groups; pickup/delivery chosen on the storefront and remembered for checkout; *Order again*
  rebuilt from the last order kept in the browser and re-priced from today's menu (checkout
  still prices on the server).

## Consequences

- One migration adds columns only; existing rows take the defaults (not featured, no badges,
  sections shown). The existing grants already cover the columns.
- Nothing here changes prices, ordering rules or security: suggestions and "order again" only
  fill the cart; checkout re-checks everything.
- Promo banners are added in slice 2 (below).

## Slice 2: promo banners

- **New table `app.storefront_banners`** (migration `20270109000100_app_storefront_banners`):
  a wide photo (a ready *branding* image of the same business, at least 800 pixels across and
  wider than tall), optional headline (60) and text (120), and an optional button (24) that
  opens a menu item or jumps to a category. At most one link, and a button only with a link
  (database checks). Composite foreign keys to `media_assets`, `menu_items` and `categories`;
  forced RLS on `app.current_tenant_id()`; `app_runtime` may select, insert and delete, and
  update only the banner's own fields. Deleting is allowed: banners hold no money or history.
- **At most 5 per business**, checked by the server while holding a lock on the business's
  settings row, so saves at the same moment can't pass the limit. Order is kept as 0..n-1.
- **Live when saved**, like the other storefront settings (`branding.manage`, Settings ->
  Storefront); no draft and no start or end dates yet.
- **Storefront:** switched-on banners with a ready photo replace the hero as a carousel (every
  6 seconds; stops on hover, focus, pause or reduced motion). A button whose item or category
  isn't public is left out; the banner still shows. Customers get photo links only for
  switched-on banners. No links to outside websites.
