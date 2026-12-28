import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getBusinessSettings, listBranches } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { Badge, Card, ChevronRightIcon, EmptyState, PageHeader, StoreIcon } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { branchStatus } from "./status";

export const metadata: Metadata = { title: "Branches", robots: { index: false } };

export default async function BranchesPage({ params }: PageProps<"/admin/t/[tenantId]/branches">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/branches`);
  if (!ctx.permissions.has("branch.manage")) forbidden();
  const [branches, settings] = await Promise.all([
    listBranches(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);

  return (
    <AdminShell ctx={ctx} active="branches">
      <PageHeader title="Branches" description={`Opening hours, closures and how each branch takes orders. Times are in ${settings.timezone}.`} />
      {branches.length === 0 ? (
        <Card><EmptyState icon={StoreIcon} title="No branches">You aren&apos;t assigned to a branch yet.</EmptyState></Card>
      ) : (
        <ul className="space-y-3">
          {branches.map((b) => {
            const status = branchStatus(b, settings.timezone);
            return (
              <li key={b.id}>
                <Link
                  href={`/t/${tenantId}/branches/${b.id}`}
                  className="flex items-center gap-4 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-line-strong"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-control bg-subtle text-ink-muted"><StoreIcon /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">{b.name}</span>
                    <span className="block truncate text-sm text-ink-muted">{b.address ?? "No address yet"}</span>
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone={status.tone} dot>{status.label}</Badge>
                      {b.pickupEnabled && <Badge>Pickup</Badge>}
                      {b.deliveryEnabled && <Badge>Delivery · {formatMoney(b.deliveryFeeMinor, settings.currency)}</Badge>}
                    </span>
                  </span>
                  <ChevronRightIcon className="shrink-0 text-ink-faint" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </AdminShell>
  );
}
