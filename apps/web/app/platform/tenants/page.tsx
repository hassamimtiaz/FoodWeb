import type { Metadata } from "next";
import { listTenantsForPlatform, type TenantStatus } from "@repo/core";
import { Avatar, Badge, Card, EmptyState, PageHeader, StatCard, StoreIcon } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requirePlatformOwner } from "@/lib/server/session";
import { PlatformShell } from "../_components/platform-shell";
import { tenantStatus } from "../_components/labels";

export const metadata: Metadata = { title: "Businesses", robots: { index: false } };

const SETTING_UP: TenantStatus[] = ["approved", "provisioning", "onboarding"];
const ATTENTION: TenantStatus[] = ["provisioning_failed", "suspended"];

// Platform-wide dates are shown in UTC; businesses' own dates use their time zone.
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function TenantsPage() {
  const principal = await requirePlatformOwner("/tenants");
  const tenants = await listTenantsForPlatform(pools().platform, principal).catch(handleAppError);
  const count = (statuses: TenantStatus[]) => tenants.filter((t) => statuses.includes(t.status)).length;

  return (
    <PlatformShell principal={principal} active="tenants">
      <PageHeader title="Businesses" description="Every restaurant on the platform, with its status, owner and storefront address." />

      {tenants.length === 0 ? (
        <Card>
          <EmptyState icon={StoreIcon} title="No businesses yet">
            Businesses you onboard appear here.
          </EmptyState>
        </Card>
      ) : (
        <>
          <section aria-label="Summary" className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Businesses" value={tenants.length} tone="accent" />
            <StatCard label="Active" value={count(["active"])} tone="success" />
            <StatCard label="Setting up" value={count(SETTING_UP)} tone="warning" />
            <StatCard label="Need attention" value={count(ATTENTION)} tone="danger" />
          </section>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left text-sm">
                <thead className="bg-subtle text-xs font-medium uppercase tracking-wider text-ink-faint">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Business</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Storefront</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Owner</th>
                    <th scope="col" className="px-5 py-2.5 text-right font-medium">Staff</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {tenants.map((t) => {
                    const status = tenantStatus(t.status);
                    return (
                      <tr key={t.id} className="transition-colors hover:bg-hover">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <Avatar name={t.name} seed={t.id} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-ink">{t.name}</p>
                              <p className="truncate text-xs text-ink-faint">{t.slug}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-ink-muted">{t.primaryHost ?? "—"}</td>
                        <td className="px-5 py-3.5 text-ink-muted">{t.ownerEmail ?? "No owner yet"}</td>
                        <td className="px-5 py-3.5 text-right tabular-nums text-ink">{t.activeMembers}</td>
                        <td className="px-5 py-3.5">
                          <Badge tone={status.tone} dot>{status.label}</Badge>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">{dateFormat.format(t.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </PlatformShell>
  );
}
