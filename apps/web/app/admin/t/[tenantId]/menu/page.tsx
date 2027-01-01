import type { Metadata } from "next";
import Link from "next/link";
import { getAdminMenu, getBusinessSettings, viewUrls, type AdminMenuEntry } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import {
  Badge, Card, CardHeader, EmptyState, MenuBookIcon, PageHeader, PlusIcon, StatCard, buttonStyles, type Tone,
} from "@/components/ui";
import { mediaDeps, pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { ArchiveCategoryButton, AvailabilityButton, CategoryDialogButton, MoveButtons } from "./menu-controls";

export const metadata: Metadata = { title: "Menu", robots: { index: false } };

function itemStatus(item: AdminMenuEntry): { label: string; tone: Tone } {
  if (!item.published) return { label: "Draft", tone: "neutral" };
  return item.available ? { label: "On menu", tone: "success" } : { label: "Sold out", tone: "warning" };
}

/** "Rs 250", or "Rs 250 – Rs 450" when the offered sizes cost different amounts. */
function priceText(item: AdminMenuEntry, currency: string): string {
  const prices = item.variants.filter((v) => v.enabled).map((v) => item.basePriceMinor + v.priceDeltaMinor);
  if (prices.length === 0) return formatMoney(item.basePriceMinor, currency);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high ? formatMoney(low, currency) : `${formatMoney(low, currency)} – ${formatMoney(high, currency)}`;
}

/** A small square photo, or an empty tile so names stay aligned. */
function Thumbnail({ url }: { url?: string }) {
  return (
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-subtle">
      {/* Plain <img>: the signed link is short-lived and can't go through image optimization. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt="" className="size-full object-cover" />}
    </span>
  );
}

export default async function MenuPage({ params }: PageProps<"/admin/t/[tenantId]/menu">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu`);
  const [categories, settings] = await Promise.all([
    getAdminMenu(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  const canEdit = ctx.permissions.has("menu.manage");
  const photoIds = categories.flatMap((c) => [
    ...(c.imageAssetId ? [c.imageAssetId] : []),
    ...c.items.flatMap((i) => (i.imageAssetId ? [i.imageAssetId] : [])),
  ]);
  const photos = await viewUrls(mediaDeps(), ctx, photoIds).catch(handleAppError);

  const items = categories.flatMap((c) => c.items.map((i) => ({ ...i, categoryPublished: c.published })));
  const live = items.filter((i) => i.categoryPublished && i.published && i.available).length;
  const soldOut = items.filter((i) => i.published && !i.available).length;
  const drafts = items.filter((i) => !i.published).length;
  const newItem = (categoryId: string) => `/t/${tenantId}/menu/items/new?category=${categoryId}`;

  return (
    <AdminShell ctx={ctx} active="menu">
      <PageHeader
        title="Menu"
        description={
          canEdit
            ? `Build ${ctx.name}'s menu: categories, items, sizes and prices. Only items on the menu are shown to customers.`
            : `Everything on ${ctx.name}'s menu, with prices and what customers can order right now.`
        }
        actions={
          <>
            <Link href={`/t/${tenantId}/menu/options`} className={buttonStyles({ variant: "secondary" })}>Option groups</Link>
            {canEdit && categories.length > 0 && <CategoryDialogButton tenantId={tenantId} primary />}
          </>
        }
      />

      {categories.length === 0 ? (
        <Card>
          <EmptyState icon={MenuBookIcon} title={canEdit ? "Start your menu" : "No menu items yet"}>
            {canEdit
              ? "Add a category first, for example Burgers or Drinks. Then add items to it."
              : "Items added by the owner or an admin will appear here, grouped by category."}
          </EmptyState>
          {canEdit && (
            <div className="flex justify-center pb-10">
              <CategoryDialogButton tenantId={tenantId} primary />
            </div>
          )}
        </Card>
      ) : (
        <>
          <section aria-label="Summary" className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Items" value={items.length} tone="accent" />
            <StatCard label="On menu" value={live} tone="success" />
            <StatCard label="Sold out" value={soldOut} tone="warning" />
            <StatCard label="Drafts" value={drafts} />
          </section>

          <div className="space-y-6">
            {categories.map((category, ci) => (
              <Card key={category.id} role="region" aria-label={category.name} className="overflow-hidden">
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <span className="truncate">{category.name}</span>
                      {!category.published && <Badge>Hidden</Badge>}
                    </span>
                  }
                  description={`${category.items.length} ${category.items.length === 1 ? "item" : "items"}`}
                  actions={
                    canEdit && (
                      <>
                        <MoveButtons
                          tenantId={tenantId} kind="category" id={category.id} name={category.name}
                          first={ci === 0} last={ci === categories.length - 1}
                        />
                        <CategoryDialogButton
                          tenantId={tenantId}
                          category={category}
                          photo={category.imageAssetId && photos.get(category.imageAssetId)
                            ? { assetId: category.imageAssetId, url: photos.get(category.imageAssetId)! } : null}
                        />
                        <ArchiveCategoryButton tenantId={tenantId} category={category} itemCount={category.items.length} />
                      </>
                    )
                  }
                />
                {category.items.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-ink-muted">No items in this category yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-subtle text-xs font-medium uppercase tracking-wider text-ink-faint">
                        <tr>
                          <th scope="col" className="px-5 py-2.5 font-medium">Item</th>
                          <th scope="col" className="px-5 py-2.5 text-right font-medium">Price</th>
                          <th scope="col" className="w-32 px-5 py-2.5 font-medium">Status</th>
                          {canEdit && <th scope="col" className="w-44 px-5 py-2.5 text-right font-medium"><span className="sr-only">Actions</span></th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {category.items.map((item, ii) => {
                          const status = itemStatus(item);
                          const sizes = item.variants.filter((v) => v.enabled).map((v) => v.name);
                          return (
                            <tr key={item.id} className="transition-colors hover:bg-hover">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-3">
                                <Thumbnail url={item.imageAssetId ? photos.get(item.imageAssetId) : undefined} />
                                <div className="min-w-0">
                                {canEdit ? (
                                  <Link href={`/t/${tenantId}/menu/items/${item.id}`} className="font-medium text-ink hover:text-accent hover:underline">
                                    {item.name}
                                  </Link>
                                ) : (
                                  <span className="font-medium text-ink">{item.name}</span>
                                )}
                                {sizes.length > 0 && <p className="mt-0.5 text-xs text-ink-faint">{sizes.join(" · ")}</p>}
                                {item.modifierGroups.length > 0 && (
                                  <p className="mt-0.5 text-xs text-ink-faint">Options: {item.modifierGroups.map((g) => g.name).join(" · ")}</p>
                                )}
                                </div>
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-ink">
                                {priceText(item, settings.currency)}
                              </td>
                              <td className="px-5 py-3.5">
                                <Badge tone={status.tone} dot>{status.label}</Badge>
                              </td>
                              {canEdit && (
                                <td className="px-5 py-2.5">
                                  <div className="flex items-center justify-end gap-1">
                                    {item.published && (
                                      <AvailabilityButton tenantId={tenantId} itemId={item.id} name={item.name} available={item.available} />
                                    )}
                                    <MoveButtons
                                      tenantId={tenantId} kind="item" id={item.id} name={item.name}
                                      first={ii === 0} last={ii === category.items.length - 1}
                                    />
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {canEdit && (
                  <div className="border-t border-line px-5 py-3">
                    <Link href={newItem(category.id)} className={buttonStyles({ variant: "ghost", size: "sm" })} aria-label={`Add item to ${category.name}`}>
                      <PlusIcon /> Add item
                    </Link>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
    </AdminShell>
  );
}
