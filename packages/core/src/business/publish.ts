// The publish checklist and publishing (spec 8.2 onboarding -> active, 8.3 checklist; FE-002).
// The checklist is worked out from the current data every time, never from ticked boxes.
// Publishing runs the checks again, then moves the business from Setting up to Active in
// the registry under a row lock, so a second publish changes nothing.
import type pg from "pg";
import type { Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext, type TenantStatus } from "../identity/access";
import { recordPlatformAudit } from "../platform/audit";

export type LaunchCheckKey = "branding" | "contact" | "branches" | "menu" | "address" | "logo" | "photos" | "email";

export type LaunchCheck = {
  key: LaunchCheckKey;
  /** Required checks block publishing; the others are recommendations. */
  required: boolean;
  ok: boolean;
  title: string;
  /** What is done, or what is missing, in plain words. */
  detail: string;
};

export type LaunchChecklist = {
  status: TenantStatus;
  checks: LaunchCheck[];
  /** Every required check passes. */
  ready: boolean;
  /** The person may publish (owner): `business.manage`. */
  canPublish: boolean;
  currency: string;
  timeZone: string;
  /** The storefront's address, when it's active in the registry. */
  storefrontHost: string | null;
};

/**
 * The wording the owner agrees to before publishing, versioned so the audit entry says which
 * one they saw. Change the version whenever the wording changes. Not legal terms: the product
 * has none yet.
 */
export const PUBLISH_CONFIRMATION = {
  version: "pilot-1",
  text: "I've checked the menu, prices and details, and I want to open my storefront to customers.",
} as const;

export type PublishDeps = { platform: pg.Pool; router: DeploymentRouter };

type BranchRow = { name: string; has_address: boolean; has_hours: boolean; has_method: boolean };
type DataPlaneFacts = {
  currency: string;
  timezone: string;
  brandingPublished: boolean;
  hasLogo: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  branches: BranchRow[];
  sellableItems: number;
  itemsWithoutPhoto: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function readFacts(db: Db, tenantId: string): Promise<DataPlaneFacts> {
  const settings = (await db.query<{
    currency: string; timezone: string; has_phone: boolean; has_email: boolean;
  }>(
    `select currency, timezone,
            coalesce(nullif(trim(contact_phone), ''), nullif(trim(contact_whatsapp), '')) is not null as has_phone,
            nullif(trim(contact_email), '') is not null as has_email
       from app.business_settings where tenant_id = $1`,
    [tenantId],
  )).rows[0];
  if (!settings) throw new AppError("TENANT_UNAVAILABLE", "This business isn't set up yet.");

  const branding = (await db.query<{ published: boolean; has_logo: boolean }>(
    `select published_json is not null as published, published_logo_asset_id is not null as has_logo
       from app.branding where tenant_id = $1`,
    [tenantId],
  )).rows[0];

  const branches = (await db.query<BranchRow>(
    `select b.name,
            nullif(trim(b.address), '') is not null as has_address,
            exists (select 1 from app.branch_hours h where h.tenant_id = b.tenant_id and h.branch_id = b.id) as has_hours,
            (b.pickup_enabled or b.delivery_enabled) as has_method
       from app.branches b
      where b.tenant_id = $1 and b.active
      order by b.name`,
    [tenantId],
  )).rows;

  // An item customers could order: visible on the storefront, available, and with a price
  // above zero (its own, or one of its enabled sizes').
  const menu = (await db.query<{ sellable: string; without_photo: string }>(
    `with visible as (
       select i.id, i.base_price_minor, i.available, i.image_asset_id
         from app.menu_items i
         join app.categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
        where i.tenant_id = $1 and i.published and i.archived_at is null
          and c.published and c.archived_at is null
     )
     select
       count(*) filter (where v.available and (
         case when exists (select 1 from app.item_variants s
                            where s.tenant_id = $1 and s.item_id = v.id and s.enabled and s.archived_at is null)
              then exists (select 1 from app.item_variants s
                            where s.tenant_id = $1 and s.item_id = v.id and s.enabled and s.archived_at is null
                              and v.base_price_minor + s.price_delta_minor > 0)
              else v.base_price_minor > 0 end)) as sellable,
       count(*) filter (where v.image_asset_id is null) as without_photo
     from visible v`,
    [tenantId],
  )).rows[0]!;

  return {
    currency: settings.currency,
    timezone: settings.timezone,
    brandingPublished: branding?.published ?? false,
    hasLogo: branding?.has_logo ?? false,
    hasPhone: settings.has_phone,
    hasEmail: settings.has_email,
    branches,
    sellableItems: Number(menu.sellable),
    itemsWithoutPhoto: Number(menu.without_photo),
  };
}

/** The business's primary active storefront address. Also used by the dashboard. */
export async function readStorefrontHost(platform: pg.Pool, tenantId: string): Promise<string | null> {
  const { rows } = await platform.query<{ hostname: string }>(
    `select hostname from platform.tenant_domains
      where tenant_id = $1 and status = 'active'
      order by is_primary desc, type = 'platform_subdomain' desc, hostname limit 1`,
    [tenantId],
  );
  return rows[0]?.hostname ?? null;
}

function buildChecks(f: DataPlaneFacts, host: string | null): LaunchCheck[] {
  const unready = f.branches.flatMap((b) => {
    const missing = [!b.has_address && "an address", !b.has_hours && "opening hours", !b.has_method && "pickup or delivery"].filter(Boolean);
    return missing.length ? [`${b.name} needs ${missing.join(", ")}`] : [];
  });
  return [
    {
      key: "branding", required: true, ok: f.brandingPublished, title: "Publish your branding",
      detail: f.brandingPublished ? "Your name and colours are published." : "Save and publish your name and colours on the Branding page.",
    },
    {
      key: "contact", required: true, ok: f.hasPhone, title: "Add a phone or WhatsApp number",
      detail: f.hasPhone ? "Customers can reach you." : "Customers need a way to reach you about their order.",
    },
    {
      key: "branches", required: true, ok: f.branches.length > 0 && unready.length === 0, title: "Set up your branch",
      detail: f.branches.length === 0 ? "There's no open branch."
        : unready.length ? `${unready.join(". ")}.`
        : f.branches.length === 1 ? "Address, opening hours and ordering are set." : `All ${f.branches.length} branches are ready.`,
    },
    {
      key: "menu", required: true, ok: f.sellableItems > 0, title: "Add an item customers can order",
      detail: f.sellableItems > 0
        ? `${plural(f.sellableItems, "item")} on sale.`
        : "Publish at least one category with a published, available item that has a price.",
    },
    {
      key: "address", required: true, ok: host !== null, title: "Storefront address",
      detail: host ? `Your storefront will open at ${host}.` : "Your storefront address isn't active yet. Contact support.",
    },
    {
      key: "logo", required: false, ok: f.hasLogo, title: "Add a logo",
      detail: f.hasLogo ? "Your logo is published." : "Your first letter is shown until you publish a logo.",
    },
    {
      key: "photos", required: false, ok: f.sellableItems > 0 && f.itemsWithoutPhoto === 0, title: "Add item photos",
      detail: f.itemsWithoutPhoto === 0 ? (f.sellableItems > 0 ? "Every item has a photo." : "Add items first.") : `${plural(f.itemsWithoutPhoto, "item")} without a photo.`,
    },
    {
      key: "email", required: false, ok: f.hasEmail, title: "Add an email address",
      detail: f.hasEmail ? "Customers can email you." : "Optional: shown on your storefront.",
    },
  ];
}

async function evaluate(deps: PublishDeps, ctx: TenantContext) {
  const [facts, host] = await Promise.all([
    tenantTransaction(deps.router.poolFor(ctx), ctx, (db) => readFacts(db, ctx.tenantId)),
    readStorefrontHost(deps.platform, ctx.tenantId),
  ]);
  const checks = buildChecks(facts, host);
  return { facts, host, checks, ready: checks.every((c) => !c.required || c.ok) };
}

/** The checklist for the "Get ready to open" page. Owners and admins. */
export async function getLaunchChecklist(deps: PublishDeps, ctx: TenantContext): Promise<LaunchChecklist> {
  if (!ctx.permissions.has("business.manage")) requirePermission(ctx, "branding.manage");
  const { facts, host, checks, ready } = await evaluate(deps, ctx);
  return {
    status: ctx.tenantStatus,
    checks,
    ready,
    canPublish: ctx.permissions.has("business.manage"),
    currency: facts.currency,
    timeZone: facts.timezone,
    storefrontHost: host,
  };
}

/**
 * Opens the storefront: Setting up -> Active (spec 8.2). Owner only, after agreeing to
 * PUBLISH_CONFIRMATION. Every required check runs again first. Publishing an active business
 * again changes nothing; a suspended or archived one is refused.
 */
export async function publishStorefront(
  deps: PublishDeps,
  ctx: TenantContext,
  input: { confirmed: boolean },
): Promise<{ alreadyActive: boolean }> {
  requirePermission(ctx, "business.manage");
  if (input.confirmed !== true) {
    throw new AppError("VALIDATION_FAILED", "Tick the box to confirm.", { confirmed: "Tick the box to confirm." });
  }
  const { checks, ready } = await evaluate(deps, ctx);
  if (!ready) {
    const missing = checks.filter((c) => c.required && !c.ok).map((c) => c.title.toLowerCase());
    throw new AppError("VALIDATION_FAILED", `Finish these steps first: ${missing.join("; ")}.`);
  }

  const client = await deps.platform.connect();
  let alreadyActive = false;
  try {
    await client.query("begin");
    const { rows } = await client.query<{ status: TenantStatus }>(
      "select status from platform.tenants where id = $1 for update",
      [ctx.tenantId],
    );
    const status = rows[0]?.status;
    if (!status) throw new AppError("NOT_FOUND", "Business not found.");
    if (status === "active") {
      alreadyActive = true;
    } else if (status !== "onboarding") {
      throw new AppError("VALIDATION_FAILED", "This business can't be published while it's " + (status === "suspended" ? "suspended." : `${status}.`));
    } else {
      await client.query(
        `update platform.tenants
            set status = 'active', status_reason = null, status_changed_at = now(), status_changed_by = $2,
                routing_revision = routing_revision + 1, updated_at = now()
          where id = $1`,
        [ctx.tenantId, ctx.actorId],
      );
      await recordPlatformAudit(client, {
        actorId: ctx.actorId, tenantId: ctx.tenantId, action: "tenant.publish", target: `tenant:${ctx.tenantId}`, result: "success",
        metadata: {
          from: "onboarding", to: "active", confirmation: PUBLISH_CONFIRMATION.version,
          recommendedMissing: checks.filter((c) => !c.required && !c.ok).map((c) => c.key).join(",") || null,
        },
      });
    }
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  // Mirror in the business's own data (spec 9.2 public_enabled). Ordering stays off until M4.
  // Runs on every publish, so a repeat fixes it if this step failed before.
  await tenantTransaction(deps.router.poolFor(ctx), ctx, (db) =>
    db.query("update app.business_settings set public_enabled = true, updated_at = now() where tenant_id = $1 and not public_enabled", [ctx.tenantId]),
  );
  return { alreadyActive };
}
