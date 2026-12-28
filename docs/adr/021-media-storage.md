# ADR-021: Business media in a private Supabase Storage bucket, reached with S3 access keys

**Date:** 2026-12-29 · **Status:** Accepted (revisit when the API moves to NestJS, ADR-015)

## Context

Menu photos now, and logos with branding next, need file storage. The spec (4, 12.3, 15.4,
spec ADR-014) asks for Supabase Storage with private buckets, short-lived signed links,
object keys chosen by the server under the tenant's id, file checks by content, and opaque
asset ids in the business database instead of permanent URLs. The server needs a Storage
credential that bypasses Storage's own access rules to sign uploads. CLAUDE.md says request
code never uses the service-role key, which also controls Auth users and the Data API.

## Decision

- **Bucket:** one private bucket per deployment, `media` (5 MB limit; JPEG, PNG, WebP).
  Declared in `supabase/config.jsonc` for the local stack and recreated by
  `pnpm db:reset:local`; created by hand in production (runbook `media-storage.md`). No
  public buckets.
- **Credential:** Supabase Storage's **S3 access keys**, not the service-role key. They reach
  file storage only. Settings: `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`,
  `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`, `STORAGE_BUCKET`; server only.
- **One adapter:** `packages/core/src/media/storage.ts` is the only code that holds the keys.
  It signs, reads, writes and removes single objects. Callers build every key from a verified
  tenant context; a key from the browser is never used.
- **Assets:** `app.media_assets` (tenant-owned, forced RLS) records each upload: purpose,
  status (pending, ready, rejected), keys, size, dimensions, checksum, uploader. Check
  constraints keep both keys under `tenants/{tenant_id}/`. Items point at assets through a
  composite foreign key, so another business's asset is refused by the database too.
- **Upload flow** (spec 12.3 upload-intent and complete):
  1. The server checks permission (`menu.manage` or `branding.manage`), records a pending
     asset and returns a presigned PUT for `tenants/{tenant}/uploads/{asset}` with the
     declared content type, valid 2 minutes.
  2. The browser uploads straight to Storage.
  3. The server reads the object back, judges it by its bytes (JPEG, PNG or WebP; no SVG),
     checks size and dimensions (200 to 6000 px), re-encodes it with `sharp` to WebP at
     most 1600 px (dropping all metadata, such as GPS location), stores it at
     `tenants/{tenant}/{purpose}/{asset}.webp`, removes the original and marks the asset
     ready. Otherwise it marks it rejected with a reason staff can act on.
- **Viewing:** staff pages get presigned GET links valid 10 minutes. Customers will see
  photos through the storefront, which checks the photo belongs to that restaurant and to
  published content; the bucket stays private. That route is built with the storefront.

## Consequences

- Photos never pass through our server on upload. The server downloads each one once to
  check it, which is fine at 5 MB and pilot volume.
- The S3 keys bypass Storage policies, so the adapter's discipline (server-built keys,
  tenant-scoped rows) is the protection, backed by tests for cross-tenant keys, expired and
  re-pointed upload links, disguised files, and permission checks.
- Pending, rejected and replaced assets accumulate. A cleanup job (spec 15.4: audited,
  never deleting referenced assets) comes with background jobs; until then they only use
  storage space.
- Moving a business to another deployment must copy objects as well as rows (spec 17).
- When the API moves to NestJS, the adapter and media service move with `packages/core`
  unchanged.
