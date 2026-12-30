import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { listStock } from "@repo/core";
import { formatQuantity } from "@repo/core/inventory-units";
import { formatMoney } from "@repo/core/money";
import {
  Badge, BoxIcon, Button, Card, EmptyState, PageHeader, PlusIcon, SelectField, StatCard, buttonStyles, cn,
} from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { KIND_LABEL, costPerUnit } from "./format";

export const metadata: Metadata = { title: "Inventory", robots: { index: false } };

const param = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function InventoryPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/inventory">) {
  const { tenantId } = await params;
  const query = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/inventory`);
  if (!ctx.permissions.has("inventory.read")) forbidden();
  const archived = param(query.show) === "archived";
  const stock = await listStock(pools().router, ctx, { branchId: param(query.branch) || null, archived }).catch(handleAppError);

  const base = `/t/${tenantId}/inventory`;
  const withBranch = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...(stock.branches.length > 1 ? { branch: stock.branchId } : {}), ...extra });
    return q.size ? `?${q}` : "";
  };
  const branchName = stock.branches.find((b) => b.id === stock.branchId)?.name ?? "";
  const out = stock.rows.filter((r) => r.quantity <= 0).length;
  // Costs and values only for people who manage stock; kitchen staff see quantities.
  const money = stock.canManage;

  return (
    <AdminShell ctx={ctx} active="inventory">
      <PageHeader
        title="Inventory"
        description={`Stock of each ingredient at ${branchName}. Purchases, waste and counts keep it up to date.`}
        actions={stock.canManage ? (
          <Link href={`${base}/new`} className={buttonStyles({ variant: "primary" })}><PlusIcon /> Add ingredient</Link>
        ) : undefined}
      />

      {stock.branches.length > 1 && (
        <Card className="mb-6">
          <form method="get" className="flex flex-wrap items-end gap-4 p-5" aria-label="Choose a branch">
            <SelectField label="Branch" name="branch" defaultValue={stock.branchId} className="w-56">
              {stock.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </SelectField>
            {archived && <input type="hidden" name="show" value="archived" />}
            <Button type="submit" variant="secondary">Show stock</Button>
          </form>
        </Card>
      )}

      {!archived && (
        <div className={cn("mb-6 grid gap-3", money ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          <StatCard label="Ingredients" value={stock.rows.length} />
          {money && <StatCard label="Stock value" value={formatMoney(stock.totalValueMinor, stock.currency)} tone="accent" />}
          <StatCard label="Out of stock" value={out} tone={out > 0 ? "danger" : "success"} />
        </div>
      )}

      <nav aria-label="Ingredient list" className="mb-4 flex gap-1 border-b border-line">
        {[{ label: "Current", href: `${base}${withBranch()}`, on: !archived },
          { label: "Archived", href: `${base}${withBranch({ show: "archived" })}`, on: archived }].map((t) => (
          <Link key={t.label} href={t.href} aria-current={t.on ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium",
              t.on ? "border-accent text-ink" : "border-transparent text-ink-muted hover:text-ink")}>
            {t.label}
          </Link>
        ))}
      </nav>

      {stock.rows.length === 0 ? (
        <Card>
          <EmptyState icon={BoxIcon} title={archived ? "No archived ingredients" : "No ingredients yet"}>
            {archived
              ? "Ingredients you archive appear here with their history."
              : stock.canManage
                ? "Add the things you buy or make, such as buns, shami or garlic sauce, then record your first purchase."
                : "Nothing has been added yet."}
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Stock">
            <thead>
              <tr className="border-b border-line text-left text-xs text-ink-muted">
                <th scope="col" className="px-5 py-2.5 font-medium">Ingredient</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium whitespace-nowrap">In stock</th>
                {money && <th scope="col" className="px-5 py-2.5 text-right font-medium whitespace-nowrap">Average cost</th>}
                {money && <th scope="col" className="px-5 py-2.5 text-right font-medium">Value</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {stock.rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3">
                    <Link href={`${base}/${r.id}${withBranch()}`} className="font-medium text-ink hover:underline">{r.name}</Link>
                    <span className="mt-0.5 block text-xs text-ink-faint">{KIND_LABEL[r.kind]}</span>
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">
                    {r.quantity <= 0 && <Badge tone="danger" className="mr-2">Out</Badge>}
                    <span className={cn(r.quantity < 0 && "text-danger")}>{formatQuantity(r.quantity, r.unit)}</span>
                  </td>
                  {money && <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums text-ink-muted">{costPerUnit(r.avgUnitCost, r.unit, stock.currency)}</td>}
                  {money && <td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">{formatMoney(r.valueMinor, stock.currency)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </AdminShell>
  );
}
