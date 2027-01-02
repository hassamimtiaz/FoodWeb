-- APP: promo banners for the storefront carousel (ADR-025, slice 2). Adds one table; no
-- existing rows change.
--
-- Each banner is a wide photo (a checked branding upload), optional headline and text, and an
-- optional button that opens a menu item or jumps to a category of the same business. Banners
-- go live when saved (no draft). The server keeps at most 5 per business, under a lock on the
-- business's settings row; the checks here are a backstop.

create table app.storefront_banners (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  image_asset_id uuid not null,
  headline text check (length(headline) between 1 and 60),
  body text check (length(body) between 1 and 120),
  button_text text check (length(button_text) between 1 and 24),
  link_item_id uuid,
  link_category_id uuid,
  active boolean not null default true,
  sort_order integer not null default 0 check (sort_order between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id),
  foreign key (tenant_id, link_item_id) references app.menu_items(tenant_id, id),
  foreign key (tenant_id, link_category_id) references app.categories(tenant_id, id),
  -- At most one link, and a button only with a link.
  check (link_item_id is null or link_category_id is null),
  check (button_text is null or link_item_id is not null or link_category_id is not null)
);

create index storefront_banners_order on app.storefront_banners (tenant_id, sort_order);

alter table app.storefront_banners enable row level security;
alter table app.storefront_banners force row level security;
create policy storefront_banners_tenant_scope on app.storefront_banners
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- Deleting a banner is an ordinary action: it holds no money or history.
grant select, insert, delete on app.storefront_banners to app_runtime;
grant update (image_asset_id, headline, body, button_text, link_item_id, link_category_id, active,
              sort_order, updated_at) on app.storefront_banners to app_runtime;
