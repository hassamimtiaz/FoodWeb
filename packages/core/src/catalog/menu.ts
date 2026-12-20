import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { requirePermission, type TenantContext } from "../identity/access";

/** Staff view of a menu item (DTO: only these fields leave the core). */
export type AdminMenuItem = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  basePriceMinor: number;
  published: boolean;
  available: boolean;
};

/** Every non-archived item of the tenant, for staff (spec 12.3 GET /menu-items). */
export async function listMenuItems(router: DeploymentRouter, ctx: TenantContext): Promise<AdminMenuItem[]> {
  requirePermission(ctx, "menu.read");
  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    // The explicit tenant filter stays even with RLS: clarity and index use (spec 10.5).
    const { rows } = await db.query(
      `select i.id, i.category_id as "categoryId", c.name as "categoryName", i.name,
              i.base_price_minor::int as "basePriceMinor", i.published, i.available
       from app.menu_items i
       join app.categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
       where i.tenant_id = $1 and i.archived_at is null and c.archived_at is null
       order by c.sort_order, c.id, i.sort_order, i.id`,
      [ctx.tenantId],
    );
    return rows;
  });
}
