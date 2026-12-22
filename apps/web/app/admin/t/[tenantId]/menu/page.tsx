import type { Metadata } from "next";
import { getBusinessSettings, listMenuItems, type AdminMenuItem } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { Badge, Card, CardHeader, EmptyState, MenuBookIcon, PageHeader, StatCard, type Tone } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";

export const metadata: Metadata = { title: "Menu", robots: { index: false } };

function itemStatus(item: AdminMenuItem): { label: string; tone: Tone } {
  if (!item.published) return { label: "Draft", tone: "neutral" };
  return item.available ? { label: "On menu", tone: "success" } : { label: "Unavailable", tone: "warning" };
}

/** Items grouped by category, keeping the category order from the query. */
function byCategory(items: AdminMenuItem[]) {
  const groups = new Map<string, { name: string; items: AdminMenuItem[] }>();
  for (const item of items) {
    const group = groups.get(item.categoryId) ?? { name: item.categoryName, items: [] };
    group.items.push(item);
    groups.set(item.categoryId, group);
  }
  return [...groups.entries()];
}

export default async function MenuPage({ params }: PageProps<"/admin/t/[tenantId]/menu">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu`);
  const [items, settings] = await Promise.all([
    listMenuItems(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);

  const live = items.filter((i) => i.published && i.available).length;
  const unavailable = items.filter((i) => i.published && !i.available).length;
  const drafts = items.filter((i) => !i.published).length;

  return (
    <AdminShell ctx={ctx} active="menu">
      <PageHeader title="Menu" description={`Everything on ${ctx.name}'s menu, with prices and what customers can order right now.`} />

      {items.length === 0 ? (
        <Card>
          <EmptyState icon={MenuBookIcon} title="No menu items yet">
            Items you add will appear here, grouped by category.
          </EmptyState>
        </Card>
      ) : (
        <>
          <section aria-label="Summary" className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Items" value={items.length} tone="accent" />
            <StatCard label="On menu" value={live} tone="success" />
            <StatCard label="Unavailable" value={unavailable} tone="warning" />
            <StatCard label="Drafts" value={drafts} />
          </section>

          <div className="space-y-6">
            {byCategory(items).map(([categoryId, group]) => (
              <Card key={categoryId} className="overflow-hidden">
                <CardHeader
                  title={group.name}
                  actions={<Badge>{group.items.length} {group.items.length === 1 ? "item" : "items"}</Badge>}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-subtle text-xs font-medium uppercase tracking-wider text-ink-faint">
                      <tr>
                        <th scope="col" className="px-5 py-2.5 font-medium">Item</th>
                        <th scope="col" className="px-5 py-2.5 text-right font-medium">Price</th>
                        <th scope="col" className="w-36 px-5 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {group.items.map((item) => {
                        const status = itemStatus(item);
                        return (
                          <tr key={item.id} className="transition-colors hover:bg-hover">
                            <td className="px-5 py-3.5 font-medium text-ink">{item.name}</td>
                            <td className="px-5 py-3.5 text-right tabular-nums text-ink">
                              {formatMoney(item.basePriceMinor, settings.currency)}
                            </td>
                            <td className="px-5 py-3.5">
                              <Badge tone={status.tone} dot>{status.label}</Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </AdminShell>
  );
}
