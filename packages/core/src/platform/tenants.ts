import type pg from "pg";
import type { TenantStatus } from "../identity/access";
import type { Principal } from "../identity/identity";
import { requirePlatformOwner } from "./access";

/** One business as the platform console lists it (DTO: only these fields leave the core). */
export type PlatformTenantSummary = {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  /** Active primary storefront host, if any. */
  primaryHost: string | null;
  /** Email of the first owner on record; null before an owner is invited. */
  ownerEmail: string | null;
  activeMembers: number;
  createdAt: Date;
};

/** Every business in the registry, newest first (spec 12.4 GET /tenants). */
export async function listTenantsForPlatform(platform: pg.Pool, principal: Principal): Promise<PlatformTenantSummary[]> {
  requirePlatformOwner(principal);
  const { rows } = await platform.query<PlatformTenantSummary>(
    `select t.id, t.name, t.slug, t.status, t.created_at as "createdAt",
            d.hostname as "primaryHost",
            (select i.email
               from platform.tenant_memberships m
               join platform.identities i on i.id = m.identity_id
              where m.tenant_id = t.id and m.role = 'owner' and m.status <> 'disabled'
              order by m.created_at, i.id
              limit 1) as "ownerEmail",
            (select count(*)::int
               from platform.tenant_memberships m
              where m.tenant_id = t.id and m.status = 'active') as "activeMembers"
       from platform.tenants t
       left join platform.tenant_domains d
         on d.tenant_id = t.id and d.is_primary and d.status = 'active'
      order by t.created_at desc, t.name, t.id`,
  );
  return rows;
}
