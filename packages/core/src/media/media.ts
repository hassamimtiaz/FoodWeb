// Uploads for restaurant staff (spec 12.3 /media/upload-intent and /complete, 15.4; ADR-021).
// 1. startUpload: check permission, record a pending asset, sign one upload for a key the
//    server picked. 2. The browser uploads straight to Storage. 3. finishUpload: read the
//    object back, check and re-encode it, store the result, mark the asset ready.
import { randomUUID } from "node:crypto";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import type { Permission } from "../identity/permissions";
import { checkAndCleanImage, MAX_UPLOAD_BYTES, MIN_SIDE, UPLOAD_TYPES, type UploadType } from "./image";
import type { MediaStorage } from "./storage";

export type MediaDeps = { router: DeploymentRouter; storage: MediaStorage };
export type MediaPurpose = "menu" | "branding";
export type UploadIntent = { assetId: string; uploadUrl: string; contentType: UploadType };
export type ReadyAsset = { assetId: string; url: string; width: number; height: number };

const UPLOAD_TTL_SECONDS = 120;
/** Preview links for staff pages. Short: they are bearer links until they expire (spec 15.4). */
export const VIEW_TTL_SECONDS = 600;

const PERMISSION: Record<MediaPurpose, Permission> = { menu: "menu.manage", branding: "branding.manage" };
const MIN_SIDE_FOR: Record<MediaPurpose, number> = { menu: MIN_SIDE.photo, branding: MIN_SIDE.logo };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new AppError("NOT_FOUND", "Upload not found.");
const refused = (message: string) => new AppError("VALIDATION_FAILED", message, { file: message });

/** Step 1: a pending asset and a signed link for one upload of this type to a server-chosen key. */
export async function startUpload(
  deps: MediaDeps, ctx: TenantContext, purpose: MediaPurpose, file: { contentType: string; byteSize: number },
): Promise<UploadIntent> {
  requirePermission(ctx, PERMISSION[purpose]);
  // Early, friendly checks; the real check reads the file's bytes after upload.
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.contentType)) throw refused("Use a JPEG, PNG or WebP photo.");
  if (!Number.isSafeInteger(file.byteSize) || file.byteSize < 1) throw refused("Choose a photo to upload.");
  if (file.byteSize > MAX_UPLOAD_BYTES) throw refused("The photo is larger than 5 MB.");

  const assetId = randomUUID();
  const uploadKey = `tenants/${ctx.tenantId}/uploads/${assetId}`;
  await tenantTransaction(deps.router.poolFor(ctx), ctx, (db) =>
    db.query(
      `insert into app.media_assets (tenant_id, id, purpose, upload_key, created_by, upload_expires_at)
       values ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
      [ctx.tenantId, assetId, purpose, uploadKey, ctx.actorId, UPLOAD_TTL_SECONDS],
    ),
  );
  const uploadUrl = await deps.storage.signUpload(uploadKey, file.contentType, UPLOAD_TTL_SECONDS);
  return { assetId, uploadUrl, contentType: file.contentType as UploadType };
}

/**
 * Step 3: checks the uploaded file and makes the asset ready, or rejects it with a reason
 * staff can act on. Calling it again for a ready asset returns the same result.
 */
export async function finishUpload(deps: MediaDeps, ctx: TenantContext, assetId: string): Promise<ReadyAsset> {
  if (!UUID.test(assetId)) throw notFound();
  const pool = deps.router.poolFor(ctx);
  const row = await tenantTransaction(pool, ctx, async (db) =>
    (await db.query(
      `select purpose, status, upload_key, storage_key, width, height, rejection_reason,
              upload_expires_at < now() as expired
         from app.media_assets where tenant_id = $1 and id = $2`,
      [ctx.tenantId, assetId],
    )).rows[0],
  );
  if (!row) throw notFound();
  requirePermission(ctx, PERMISSION[row.purpose as MediaPurpose]);
  if (row.status === "ready") return readyAsset(deps, assetId, row.storage_key, row.width, row.height);
  if (row.status === "rejected") throw refused(row.rejection_reason ?? "This photo can't be used.");
  // Checked against the row's own clock, so a late "finished" for an old upload never counts.
  if (row.expired) return reject(deps, ctx, assetId, row.upload_key, "The upload took too long. Try again.");

  const original = await deps.storage.read(row.upload_key, MAX_UPLOAD_BYTES);
  if (!original) return reject(deps, ctx, assetId, row.upload_key, "The photo didn't arrive or is larger than 5 MB. Try again.");
  const checked = await checkAndCleanImage(original, MIN_SIDE_FOR[row.purpose as MediaPurpose]);
  if (!checked.ok) return reject(deps, ctx, assetId, row.upload_key, checked.reason);

  const { image } = checked;
  const storageKey = `tenants/${ctx.tenantId}/${row.purpose}/${assetId}.webp`;
  await deps.storage.write(storageKey, image.bytes, "image/webp");
  const updated = await tenantTransaction(pool, ctx, async (db) =>
    (await db.query(
      `update app.media_assets
          set status = 'ready', storage_key = $3, content_type = 'image/webp', byte_size = $4, width = $5, height = $6,
              checksum_sha256 = $7, ready_at = now()
        where tenant_id = $1 and id = $2 and status = 'pending'`,
      [ctx.tenantId, assetId, storageKey, image.bytes.length, image.width, image.height, image.checksum],
    )).rowCount,
  );
  // Only keep the cleaned file; the original may hold anything the browser sent.
  await deps.storage.remove(row.upload_key).catch(() => undefined);
  if (updated === 0) return finishUpload(deps, ctx, assetId); // finished by a parallel call
  return readyAsset(deps, assetId, storageKey, image.width, image.height);
}

async function reject(deps: MediaDeps, ctx: TenantContext, assetId: string, uploadKey: string, reason: string): Promise<never> {
  await tenantTransaction(deps.router.poolFor(ctx), ctx, (db) =>
    db.query(
      `update app.media_assets set status = 'rejected', rejection_reason = $3
        where tenant_id = $1 and id = $2 and status = 'pending'`,
      [ctx.tenantId, assetId, reason],
    ),
  );
  await deps.storage.remove(uploadKey).catch(() => undefined);
  throw refused(reason);
}

async function readyAsset(deps: MediaDeps, assetId: string, storageKey: string, width: number, height: number): Promise<ReadyAsset> {
  return { assetId, url: await deps.storage.signDownload(storageKey, VIEW_TTL_SECONDS), width, height };
}

/** Short-lived view links for ready assets of this business; unknown or other businesses' ids are skipped. */
export async function viewUrls(deps: MediaDeps, ctx: TenantContext, assetIds: string[]): Promise<Map<string, string>> {
  requirePermission(ctx, "menu.read");
  const ids = [...new Set(assetIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return new Map();
  const rows = await tenantTransaction(deps.router.poolFor(ctx), ctx, async (db) =>
    (await db.query<{ id: string; storage_key: string }>(
      `select id, storage_key from app.media_assets where tenant_id = $1 and id = any($2) and status = 'ready'`,
      [ctx.tenantId, ids],
    )).rows,
  );
  return new Map(
    await Promise.all(rows.map(async (r) => [r.id, await deps.storage.signDownload(r.storage_key, VIEW_TTL_SECONDS)] as const)),
  );
}
