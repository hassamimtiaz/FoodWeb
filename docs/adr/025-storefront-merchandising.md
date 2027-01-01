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
- Promo banners (a carousel with its own table) are the next slice.
