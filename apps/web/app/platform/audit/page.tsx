import type { Metadata } from "next";
import Link from "next/link";
import { listPlatformAudit, listTenantsForPlatform } from "@repo/core";
import { AuditIcon, Button, Card, EmptyState, PageHeader, SelectField, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requirePlatformOwner } from "@/lib/server/session";
import { AUDIT_FILTERS, AuditList } from "../_components/audit";
import { PlatformShell } from "../_components/platform-shell";

export const metadata: Metadata = { title: "Audit log", robots: { index: false } };

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

/** Platform audit log (spec 13.1, ADM-001): every operator action, newest first. */
export default async function AuditPage({ searchParams }: PageProps<"/platform/audit">) {
  const principal = await requirePlatformOwner("/audit");
  const params = await searchParams;
  const filter = { tenantId: one(params.tenant), action: one(params.action), before: one(params.before) };
  const [{ entries, nextBefore }, tenants] = await Promise.all([
    listPlatformAudit(pools().platform, principal, filter),
    listTenantsForPlatform(pools().platform, principal),
  ]).catch(handleAppError);

  const query = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ tenant: filter.tenantId, action: filter.action, ...extra })) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/audit?${s}` : "/audit";
  };
  const filtered = !!(filter.tenantId || filter.action);

  return (
    <PlatformShell principal={principal} active="audit">
      <PageHeader title="Audit log" description="Every action taken in the platform console, newest first. Times are UTC." />

      {/* A plain GET form: filters live in the URL, so a filtered view can be linked and reloaded. */}
      <form method="get" action="/audit" className="mb-6 flex flex-wrap items-end gap-3">
        <SelectField label="Business" name="tenant" defaultValue={filter.tenantId ?? ""} className="w-full sm:w-64">
          <option value="">All businesses</option>
          {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </SelectField>
        <SelectField label="Action" name="action" defaultValue={filter.action ?? ""} className="w-full sm:w-56">
          <option value="">All actions</option>
          {AUDIT_FILTERS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </SelectField>
        <Button type="submit" variant="secondary">Apply</Button>
        {filtered && <Link href="/audit" className={buttonStyles({ variant: "ghost" })}>Clear</Link>}
      </form>

      <Card className="overflow-hidden">
        {entries.length > 0 ? <AuditList entries={entries} showTenant /> : (
          <EmptyState icon={AuditIcon} title={filtered || filter.before ? "No matching entries" : "No activity yet"}>
            {filtered ? "Try another business or action." : "Actions appear here as soon as they happen."}
          </EmptyState>
        )}
      </Card>

      {(filter.before || nextBefore) && (
        <nav aria-label="Pages" className="mt-4 flex justify-between gap-3">
          {filter.before ? <Link href={query({})} className={buttonStyles({ variant: "secondary", size: "sm" })}>Newest</Link> : <span />}
          {nextBefore && <Link href={query({ before: nextBefore })} className={buttonStyles({ variant: "secondary", size: "sm" })}>Older</Link>}
        </nav>
      )}
    </PlatformShell>
  );
}
