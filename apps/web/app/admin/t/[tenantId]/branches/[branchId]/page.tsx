import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getBranch, getBusinessSettings, type AdminClosure } from "@repo/core";
import { localTime } from "@repo/core/hours";
import { ArrowLeftIcon, Badge, PageHeader } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../../_components/admin-shell";
import { branchStatus } from "../status";
import { BranchForm } from "./branch-form";
import { Closures, type ClosureRow } from "./closures";
import { HoursForm } from "./hours-form";

export const metadata: Metadata = { title: "Branch", robots: { index: false } };

/** "Mon 4 Jan 2027" or "Mon 4 Jan – Tue 5 Jan 2027", in the business's time zone. */
function closureDays(c: AdminClosure, timeZone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone });
  const first = c.startsAt;
  const last = new Date(c.endsAt.getTime() - 1);
  return localTime(first, timeZone).date === localTime(last, timeZone).date
    ? day.format(first)
    : `${day.format(first)} – ${day.format(last)}`;
}

export default async function BranchPage({ params }: PageProps<"/admin/t/[tenantId]/branches/[branchId]">) {
  const { tenantId, branchId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/branches/${branchId}`);
  if (!ctx.permissions.has("branch.manage")) forbidden();
  // Another business's branch, one outside this person's branches, or a made-up id: 404.
  const [branch, settings] = await Promise.all([
    getBranch(pools().router, ctx, branchId),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  const status = branchStatus(branch, settings.timezone);
  const closures: ClosureRow[] = branch.closures.map((c) => ({ id: c.id, days: closureDays(c, settings.timezone), reason: c.reason }));

  return (
    <AdminShell ctx={ctx} active="branches">
      <Link href={`/t/${tenantId}/branches`} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> Branches
      </Link>
      <PageHeader title={branch.name} description={branch.address ?? undefined} actions={<Badge tone={status.tone} dot>{status.label}</Badge>} />
      <div className="max-w-3xl space-y-6">
        <BranchForm tenantId={tenantId} branch={branch} currency={settings.currency} />
        <HoursForm tenantId={tenantId} branchId={branch.id} hours={branch.hours} timeZone={settings.timezone} />
        <Closures tenantId={tenantId} branchId={branch.id} closures={closures} today={localTime(new Date(), settings.timezone).date} />
      </div>
    </AdminShell>
  );
}
