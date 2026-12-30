-- Storefront redesign: a cover photo for the storefront's hero banner, kept as a draft and
-- published with the rest of the branding, exactly like the logo (spec 7.4, ADR-021).
--
-- Adds two nullable columns to app.branding, each with a composite foreign key to
-- app.media_assets, so a business can only point at its own images. Widens the existing
-- column-limited update grant to the new columns. No existing rows change.

alter table app.branding
  add column draft_cover_asset_id uuid,
  add column published_cover_asset_id uuid,
  add foreign key (tenant_id, draft_cover_asset_id) references app.media_assets(tenant_id, id),
  add foreign key (tenant_id, published_cover_asset_id) references app.media_assets(tenant_id, id),
  add check (published_cover_asset_id is null or published_json is not null);

grant update (draft_cover_asset_id, published_cover_asset_id) on app.branding to app_runtime;
