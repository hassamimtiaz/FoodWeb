import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { TenantContext } from "../identity/access";

/** Currencies a business can choose at onboarding (ISO 4217, two minor digits). */
export const SUPPORTED_CURRENCIES = ["PKR", "USD", "EUR", "GBP", "AED", "SAR", "CAD", "AUD"] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

const TIME_ZONES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);

/** IANA time zone names known to the runtime (spec: business hours use the tenant's zone). */
export const isValidTimeZone = (tz: string) => TIME_ZONES.has(tz);
export const timeZones = (): string[] => [...TIME_ZONES].sort();

export type BusinessSettings = { currency: string; timezone: string; publicEnabled: boolean; orderingEnabled: boolean };

/** The business's own settings; every staff role may read them. */
export async function getBusinessSettings(router: DeploymentRouter, ctx: TenantContext): Promise<BusinessSettings> {
  const row = await tenantTransaction(router.poolFor(ctx), ctx, async (db) =>
    (
      await db.query<BusinessSettings>(
        `select currency, timezone, public_enabled as "publicEnabled", ordering_enabled as "orderingEnabled"
           from app.business_settings where tenant_id = $1`,
        [ctx.tenantId],
      )
    ).rows[0],
  );
  // Every provisioned business has settings; a missing row means provisioning didn't finish.
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row;
}
