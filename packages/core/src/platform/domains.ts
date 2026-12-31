import type pg from "pg";
import { AppError } from "../errors";
import type { Principal } from "../identity/identity";
import { isReservedSlug, isValidSlug, normalizeHost } from "../tenancy/host";
import { requirePlatformOwner } from "./access";
import { recordPlatformAudit } from "./audit";

/*
 * Storefront addresses chosen by the platform owner (ADR-024), when a business is created and
 * later from its detail page. Either a subdomain of the platform's domain
 * (`burgerhub.foodweb.store`) or a whole domain the restaurant owns (`foodweb.store`).
 * The platform owner connects a domain in hosting and DNS by hand, so an address entered here
 * is trusted at once: there is no ownership check yet (that comes with DOM-002). A business has
 * one working address; changing it switches the old one off, keeping its row.
 */

export type AddressKind = "subdomain" | "custom";
export type AddressChoice = { kind: AddressKind; subdomain?: string; domain?: string };
export type DomainDeps = {
  platform: pg.Pool;
  /** PLATFORM_BASE_DOMAIN: subdomains are `{name}.{baseDomain}`. */
  baseDomain: string;
  /** ADMIN_HOST and PLATFORM_HOST: never a storefront. */
  staffHosts: readonly string[];
};
export type ResolvedAddress = { hostname: string; type: "platform_subdomain" | "custom" };

const TLD = /^(xn--[a-z0-9-]{2,59}|[a-z]{2,63})$/;

/**
 * A domain as typed or pasted: "https://FoodWeb.store/" -> "foodweb.store". Null when it isn't
 * a plain domain name with at least two parts (ports, IP addresses, paths with content).
 */
export function normalizeDomainInput(raw: string): string | null {
  let value = raw.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const slash = value.indexOf("/");
  if (slash >= 0) {
    if (value.slice(slash).replace(/\/+$/, "") !== "") return null;
    value = value.slice(0, slash);
  }
  if (value.includes(":")) return null;
  const host = normalizeHost(value);
  if (!host) return null;
  const labels = host.split(".");
  return labels.length >= 2 && TLD.test(labels.at(-1)!) ? host : null;
}

/**
 * The hostname for a choice, or field errors keyed `subdomain` / `domain`. The subdomain field
 * is named by the caller (the create form calls it `slug`).
 */
export function resolveAddress(
  choice: AddressChoice,
  deps: Pick<DomainDeps, "baseDomain" | "staffHosts">,
  subdomainField = "subdomain",
): ResolvedAddress {
  if (choice.kind === "subdomain") {
    const name = (choice.subdomain ?? "").trim().toLowerCase();
    let message: string | null = null;
    if (name.length < 3) message = "Use at least 3 characters.";
    else if (name.length > 40) message = "Use at most 40 characters.";
    else if (!isValidSlug(name)) message = "Use lowercase letters, numbers and single hyphens, starting and ending with a letter or number.";
    else if (isReservedSlug(name)) message = "That address is reserved. Choose another.";
    if (message) throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { [subdomainField]: message });
    return { hostname: `${name}.${deps.baseDomain}`, type: "platform_subdomain" };
  }
  if (choice.kind !== "custom") throw new AppError("VALIDATION_FAILED", "Choose a kind of address.", { addressType: "Choose a kind of address." });

  const domain = normalizeDomainInput(choice.domain ?? "");
  const refuse = (message: string) => new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { domain: message });
  if (!choice.domain?.trim()) throw refuse("Enter the domain, like restaurant.com.");
  if (!domain) throw refuse("Enter a domain like restaurant.com, without https:// or a path.");
  if (deps.staffHosts.includes(domain)) throw refuse("That address is used by the platform itself.");
  // "www." in front: the storefront is the bare domain; www sends visitors there (set in Vercel).
  if (domain.startsWith("www.") && domain.split(".").length > 2) {
    throw refuse(`Enter it without www, like ${domain.slice(4)}. The www address sends visitors there.`);
  }
  if (domain.endsWith(`.${deps.baseDomain}`)) {
    throw refuse(`For an address ending in .${deps.baseDomain}, choose "Subdomain" instead.`);
  }
  return { hostname: domain, type: "custom" };
}

/** Field error when another business already has (or had) this hostname; null when it's free. */
export async function addressTakenError(db: pg.Pool | pg.PoolClient, hostname: string, tenantId: string | null, field: string) {
  const { rows } = await db.query<{ tenant_id: string }>("select tenant_id from platform.tenant_domains where hostname = $1", [hostname]);
  const owner = rows[0]?.tenant_id;
  return owner && owner !== tenantId
    ? new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { [field]: "That address is already taken." })
    : null;
}

/**
 * Makes `choice` the business's one storefront address. The old address stops working (its row
 * is switched off, not deleted); an address this business had before is switched back on.
 * Audited as `tenant.domain.change`. Safe to repeat: the same address again changes nothing.
 */
export async function changeStorefrontAddress(
  deps: DomainDeps,
  principal: Principal,
  tenantId: string,
  choice: AddressChoice,
): Promise<{ hostname: string; changed: boolean }> {
  requirePlatformOwner(principal);
  const address = resolveAddress(choice, deps);
  const db = await deps.platform.connect();
  try {
    await db.query("BEGIN");
    const tenant = await db.query<{ status: string }>(
      "select status from platform.tenants where id = $1 for update",
      [/^[0-9a-f-]{36}$/i.test(tenantId) ? tenantId : "00000000-0000-0000-0000-000000000000"],
    );
    const status = tenant.rows[0]?.status;
    if (!status) throw new AppError("NOT_FOUND", "Business not found.");
    if (status === "archived") throw new AppError("VALIDATION_FAILED", "An archived business can't get a new address.");
    if (!["onboarding", "active", "suspended"].includes(status)) {
      throw new AppError("VALIDATION_FAILED", "Wait until setup has finished, then change the address.");
    }

    const taken = await addressTakenError(db, address.hostname, tenantId, choice.kind === "custom" ? "domain" : "subdomain");
    if (taken) throw taken;

    const current = await db.query<{ hostname: string }>(
      "select hostname from platform.tenant_domains where tenant_id = $1 and status = 'active' and is_primary",
      [tenantId],
    );
    const from = current.rows[0]?.hostname ?? null;
    if (from === address.hostname) {
      await db.query("ROLLBACK");
      return { hostname: from, changed: false };
    }

    // Old addresses off first: one active main address per business (unique index).
    await db.query(
      "update platform.tenant_domains set status = 'disabled', is_primary = false where tenant_id = $1 and status = 'active'",
      [tenantId],
    );
    const reused = await db.query(
      `update platform.tenant_domains set status = 'active', is_primary = true
        where tenant_id = $1 and hostname = $2 and tls_ready and verified_at is not null`,
      [tenantId, address.hostname],
    );
    if (reused.rowCount === 0) {
      await db.query(
        `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
         values ($1, $2, $3, 'active', true, true, now())`,
        [tenantId, address.hostname, address.type],
      );
    }
    await db.query(
      "update platform.tenants set routing_revision = routing_revision + 1, updated_at = now() where id = $1",
      [tenantId],
    );
    await recordPlatformAudit(db, {
      actorId: principal.identityId, tenantId, action: "tenant.domain.change", target: `tenant:${tenantId}`,
      result: "success", metadata: { from, to: address.hostname, type: address.type },
    });
    await db.query("COMMIT");
    return { hostname: address.hostname, changed: true };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    // Two businesses claiming the same address at once: the loser hits the unique hostname.
    if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
      throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", {
        [choice.kind === "custom" ? "domain" : "subdomain"]: "That address is already taken.",
      });
    }
    throw error;
  } finally {
    db.release();
  }
}
