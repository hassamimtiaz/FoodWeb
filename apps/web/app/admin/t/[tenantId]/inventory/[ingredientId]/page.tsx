import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getBusinessSettings, getIngredient } from "@repo/core";
import { ENTRY_UNITS, formatQuantity } from "@repo/core/inventory-units";
import { formatMoney } from "@repo/core/money";
import { Alert, Badge, Button, Card, CardHeader, SelectField, StatCard, cn } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { InventoryFrame } from "../frame";
import { KIND_LABEL, MOVEMENT_LABEL, REASON_LABEL, costPerUnit } from "../format";
import { ManageIngredient } from "./manage-ingredient";
import { StockEntry } from "./stock-entry";

export const metadata: Metadata = { title: "Ingredient", robots: { index: false } };

const param = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function IngredientPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/inventory/[ingredientId]">) {
  const { tenantId, ingredientId } = await params;
  const query = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/inventory/${ingredientId}`);
  if (!ctx.permissions.has("inventory.read")) forbidden();
  const [detail, settings] = await Promise.all([
    getIngredient(pools(), ctx, ingredientId, { branchId: param(query.branch) || null }),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);

  const { ingredient: i, stock, currency } = detail;
  const many = detail.branches.length > 1;
  const money = detail.canManage;
  const branchName = detail.branches.find((b) => b.id === detail.branchId)?.name ?? "";
  const back = `/t/${tenantId}/inventory${many ? `?branch=${detail.branchId}` : ""}`;
  const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: settings.timezone });

  return (
    <InventoryFrame
      ctx={ctx}
      back={back}
      title={<span className="flex flex-wrap items-center gap-2">{i.name}{i.archived && <Badge>Archived</Badge>}</span>}
      description={`${KIND_LABEL[i.kind]} · stock at ${branchName}`}
    >
      {many && (
        <Card className="mb-6">
          <form method="get" className="flex flex-wrap items-end gap-4 p-5" aria-label="Choose a branch">
            <SelectField label="Branch" name="branch" defaultValue={detail.branchId} className="w-56">
              {detail.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </SelectField>
            <Button type="submit" variant="secondary">Show stock</Button>
          </form>
        </Card>
      )}

      {/* Costs and values only for people who manage stock; kitchen staff see quantities. */}
      <div className={cn("mb-6 grid gap-3", money && "sm:grid-cols-3")}>
        <StatCard label="In stock" value={formatQuantity(stock.quantity, i.unit)} tone={stock.quantity <= 0 ? "danger" : "success"} />
        {money && <StatCard label="Average cost" value={costPerUnit(stock.avgUnitCost, i.unit, currency)} />}
        {money && <StatCard label="Stock value" value={formatMoney(stock.valueMinor, currency)} tone="accent" />}
      </div>
      {stock.quantity < 0 && (
        <Alert tone="warning" className="mb-6">
          More has been used than was recorded. Record the missing purchase, or count the stock to set the real amount.
        </Alert>
      )}

      <div className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          {i.archived ? (
            <Card className="p-5 text-sm text-ink-muted">This ingredient is archived. Restore it to record stock.</Card>
          ) : (detail.canManage || detail.canWaste) && (
            <StockEntry
              key={detail.branchId}
              tenantId={tenantId}
              entry={{ ingredientId: i.id, branchId: detail.branchId }}
              units={[...ENTRY_UNITS[i.unit]]}
              canManage={detail.canManage}
              currency={currency}
            />
          )}
          {detail.canManage && <ManageIngredient tenantId={tenantId} ingredientId={i.id} name={i.name} archived={i.archived} />}
        </div>

        <Card className="overflow-x-auto">
          <CardHeader title="Stock history" description={`Every change at ${branchName}, newest first. Entries can't be edited or deleted; a count corrects mistakes.`} />
          {detail.movements.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-ink-faint">Nothing recorded yet.</p>
          ) : (
            <table className="w-full text-sm" aria-label="Stock history">
              <thead>
                <tr className="border-y border-line text-left text-xs text-ink-muted">
                  <th scope="col" className="px-5 py-2.5 font-medium">When</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Entry</th>
                  <th scope="col" className="px-5 py-2.5 text-right font-medium">Change</th>
                  {money && <th scope="col" className="px-5 py-2.5 text-right font-medium">Value</th>}
                  <th scope="col" className="px-5 py-2.5 text-right font-medium whitespace-nowrap">Stock after</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {detail.movements.map((m) => (
                  <tr key={m.id} className="align-top">
                    <td className="px-5 py-3 whitespace-nowrap text-ink-muted">{when.format(m.createdAt)}</td>
                    <td className="px-5 py-3">
                      <span className="font-medium text-ink">
                        {MOVEMENT_LABEL[m.kind]}
                        {m.wasteReason && ` · ${REASON_LABEL[m.wasteReason]}`}
                      </span>
                      <span className="block text-xs text-ink-faint">
                        {[m.supplier, m.note, m.createdBy].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className={cn("px-5 py-3 text-right whitespace-nowrap tabular-nums", m.quantity < 0 && "text-danger")}>
                      {m.quantity > 0 ? "+" : ""}{formatQuantity(m.quantity, i.unit)}
                    </td>
                    {money && <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums text-ink-muted">{formatMoney(m.valueMinor, currency)}</td>}
                    <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">{formatQuantity(m.balanceAfter, i.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {detail.movements.length >= 200 && <p className="px-5 py-3 text-xs text-ink-faint">Showing the latest 200 entries.</p>}
        </Card>
      </div>
      <p className="mt-6 text-xs text-ink-faint">
        <Link href={back} className="hover:underline">Back to all ingredients</Link>
      </p>
    </InventoryFrame>
  );
}
