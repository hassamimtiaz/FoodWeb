-- APP: uploaded media (menu photos now, logos with branding) and an optional photo per menu
-- item (spec 9.2, 15.4; ADR-021). Adds one table and one nullable column. Changes no
-- existing rows.
--
-- Files live in the deployment's private Storage bucket; this table holds only references.
-- The server picks every object key (tenants/{tenant}/...), never the browser. An asset is
-- "pending" until the server has checked and re-encoded the upload, then "ready" (usable)
-- or "rejected".

create table app.media_assets (
  tenant_id uuid not null references app.tenants(id),
  id uuid not null default gen_random_uuid(),
  purpose text not null check (purpose in ('menu', 'branding')),
  status text not null default 'pending' check (status in ('pending', 'ready', 'rejected')),
  -- Where the browser uploads the original; removed after checking.
  upload_key text not null check (upload_key ~ '^tenants/[0-9a-f-]{36}/uploads/[0-9a-f-]{36}$'),
  -- The checked, re-encoded file; set when ready.
  storage_key text check (storage_key ~ '^tenants/[0-9a-f-]{36}/(menu|branding)/[0-9a-f-]{36}\.webp$'),
  content_type text check (content_type in ('image/webp')),
  byte_size integer check (byte_size between 1 and 5242880),
  width integer check (width between 1 and 10000),
  height integer check (height between 1 and 10000),
  checksum_sha256 text check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  -- Shown to staff; never a stack trace or a storage URL.
  rejection_reason text check (length(rejection_reason) <= 200),
  -- Platform identity of the uploader (control plane, so no foreign key across planes).
  created_by uuid not null,
  -- A pending upload not completed by then is never accepted.
  upload_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  primary key (tenant_id, id),
  unique (upload_key),
  -- Object keys always sit under the row's own tenant.
  check (upload_key like 'tenants/' || tenant_id::text || '/uploads/%'),
  check (storage_key is null or storage_key like 'tenants/' || tenant_id::text || '/%'),
  check (status <> 'ready' or (storage_key is not null and content_type is not null and byte_size is not null
                               and width is not null and height is not null and checksum_sha256 is not null))
);

alter table app.media_assets enable row level security;
alter table app.media_assets force row level security;
create policy media_assets_tenant_scope on app.media_assets
  for all to app_runtime
  using (tenant_id = app.current_tenant_id())
  with check (tenant_id = app.current_tenant_id());

-- No DELETE: old assets are cleaned up later by an audited job (spec 15.4), never by requests.
grant select, insert on app.media_assets to app_runtime;
grant update (status, storage_key, content_type, byte_size, width, height, checksum_sha256, rejection_reason, ready_at)
  on app.media_assets to app_runtime;

-- An item's photo must be one of its own business's assets (composite FK; null = no photo).
alter table app.menu_items
  add column image_asset_id uuid,
  add foreign key (tenant_id, image_asset_id) references app.media_assets(tenant_id, id);
