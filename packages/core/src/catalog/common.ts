// Shared plumbing for the catalog services (menu, option groups). Internal to the core.
import type pg from "pg";
import { z } from "zod";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { MAX_MINOR } from "../money";

export type Db = pg.PoolClient;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const nameSchema = (max: number) =>
  z.string().trim().min(1, "Enter a name.").max(max, `Use at most ${max} characters.`);

// A typed price the form couldn't read arrives as NaN and gets the same message.
export const priceSchema = (message: string) =>
  z.number({ error: message }).int(message).min(-MAX_MINOR, message).max(MAX_MINOR, message);

// Field names the forms use: basePriceMinor -> basePrice, variants.0.priceDeltaMinor -> variants.0.price.
const FIELD_NAMES: Record<string, string> = { basePriceMinor: "basePrice", priceDeltaMinor: "price" };

export const invalid = (fields: Record<string, string>) =>
  new AppError("VALIDATION_FAILED", "Check the highlighted fields.", fields);

function validationError(error: z.ZodError): AppError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map((p) => FIELD_NAMES[String(p)] ?? String(p)).join(".") || "form";
    fields[key] ??= issue.message;
  }
  return invalid(fields);
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

/** Staff reads: every role with `menu.read`. */
export function readCatalog<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "menu.read");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

/** Catalog changes: `menu.manage` only (owner, admin). */
export function writeCatalog<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "menu.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}
