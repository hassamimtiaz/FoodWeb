-- APP: business branding with a draft and a published version (spec 7.4, 9.2 `branding`,
-- 13.2; M3 BRAND-001), and public contact details on the business settings (spec 9.2
-- `business_settings.contact`). Adds one table and four nullable columns. Changes no
-- existing rows.
--
-- Staff edit the draft; publishing copies the reviewed draft into `published_json`. Public
-- pages only ever read the published columns. The JSON holds the validated theme (name,
-- tagline, colours, font, corners, template); the server validates it, the checks here are a
-- backstop. The logo is a column, not JSON, so a composite foreign key proves it belongs to
-- the same business.

create table app.branding (
  tenant_id uuid primary key references app.tenants(id),
  draft_json jsonb not null check (jsonb_typeof(draft_json) = 'object' and pg_column_size(draft_json) <= 8192),
  draft_logo_asset_id uuid,
  -- Goes up by one on every saved draft; a save names the revision it started from.
  draft_revision integer not null default 1 check (draft_revision >= 1),
  published_json jsonb check (jsonb_typeof(published_json) = 'object' and pg_column_size(published_json) <= 8192),
  published_logo_asset_id uuid,
  -- The draft revision that was published.
  published_revision integer,
  published_at timestamptz,
  -- Platform identities (control plane, so no foreign key across planes).
  published_by uuid,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, draft_logo_asset_id) references app.media_assets(tenant_id, id),
  foreign key (tenant_id, published_logo_asset_id) references app.media_assets(tenant_id, id),
  -- Published columns are all set or all empty.
  check ((published_json is null) = (published_revision is null)
     and (published_json is null) = (published_at is null)
     and (published_json is null) = (published_by is null)),
  check (published_logo_asset_id is null or published_json is not null),
  check (published_revision is null or published_revision between 1 and draft_revision)
);

alter table app.branding enable row level security;
alter table app.branding force row level security;
create policy branding_tenant_scope on app.branding
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- No DELETE: a business always keeps its branding row.
grant select, insert on app.branding to app_runtime;
grant update (draft_json, draft_logo_asset_id, draft_revision, published_json, published_logo_asset_id,
              published_revision, published_at, published_by, updated_by, updated_at)
  on app.branding to app_runtime;

-- Public contact details shown on the storefront. Validated by the server; null = not shown.
alter table app.business_settings
  add column contact_phone text check (length(contact_phone) between 1 and 30),
  add column contact_whatsapp text check (length(contact_whatsapp) between 1 and 30),
  add column contact_email text check (length(contact_email) between 3 and 254),
  add column contact_address text check (length(contact_address) between 1 and 300);
