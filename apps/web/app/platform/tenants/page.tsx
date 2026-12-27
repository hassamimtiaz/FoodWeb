import type { Metadata } from "next";
import Link from "next/link";
import { listTenantsForPlatform, type TenantStatus } from "@repo/core";
import { Avatar, Badge, Card, EmptyState, PageHeader, PlusIcon, StatCard, StoreIcon, buttonStyles, cn } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requirePlatformOwner } from "@/lib/server/session";
import { PlatformShell } from "../_components/platform-shell";
import { tenantStatus } from "../_components/labels";

export const metadata: Metadata = { title: "Businesses", robots: { index: false } };

const SETTING_UP: TenantStatus[] = ["approved", "provisioning", "onboarding"];
const ATTENTION: TenantStatus[] = ["provisioning_failed", "suspended"];

/** List tabs. "All" leaves out archived businesses; they have their own tab. */
const TABS = [
  { key: "all", label: "All", match: (s: TenantStatus) => s !== "archived" },
  { key: "active", label: "Active", match: (s: TenantStatus) => s === "active" },
  { key: "setting-up", label: "Setting up", match: (s: TenantStatus) => SETTING_UP.includes(s) },
  { key: "attention", label: "Need attention", match: (s: TenantStatus) => ATTENTION.includes(s) },
  { key: "archived", label: "Archived", match: (s: TenantStatus) => s === "archived" },
] as const;

// Platform-wide dates are shown in UTC; businesses' own dates use their time zone.
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function TenantsPage({ searchParams }: PageProps<"/platform/tenants">) {
  const principal = await requirePlatformOwner("/tenants");
  const { status: requested } = await searchParams;
  const tab = TABS.find((t) => t.key === requested) ?? TABS[0];
  const tenants = await listTenantsForPlatform(pools().platform, principal).catch(handleAppError);
  const count = (statuses: TenantStatus[]) => tenants.filter((t) => statuses.includes(t.status)).length;
  const shown = tenants.filter((t) => tab.match(t.status));
  const newBusiness = (
    <Link href="/tenants/new" className={buttonStyles()}>
      <PlusIcon /> New business
    </Link>
  );

  return (
    <PlatformShell principal={principal} active="tenants">
      <PageHeader
        title="Businesses"
        description="Every restaurant on the platform, with its status, owner and storefront address."
        actions={tenants.length > 0 && newBusiness}
      />

      {tenants.length === 0 ? (
        <Card>
          <EmptyState icon={StoreIcon} title="No businesses yet" action={newBusiness}>
            Create the first business to start onboarding a restaurant.
          </EmptyState>
        </Card>
      ) : (
        <>
          <section aria-label="Summary" className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard label="Businesses" value={tenants.filter((t) => t.status !== "archived").length} tone="accent" />
            <StatCard label="Active" value={count(["active"])} tone="success" />
            <StatCard label="Setting up" value={count(SETTING_UP)} tone="warning" />
            <StatCard label="Need attention" value={count(ATTENTION)} tone="danger" />
          </section>

          <nav aria-label="Filter businesses" className="mb-4 flex gap-1 overflow-x-auto">
            {TABS.map((t) => {
              const n = tenants.filter((x) => t.match(x.status)).length;
              const current = t.key === tab.key;
              return (
                <Link
                  key={t.key}
                  href={t.key === "all" ? "/tenants" : `/tenants?status=${t.key}`}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-control px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                    current ? "bg-accent-soft text-accent-soft-fg" : "text-ink-muted hover:bg-hover hover:text-ink",
                  )}
                >
                  {t.label}
                  <span className={cn("tabular-nums text-xs", current ? "text-accent-soft-fg" : "text-ink-faint")}>{n}</span>
                </Link>
              );
            })}
          </nav>

          {shown.length === 0 ? (
            <Card>
              <EmptyState icon={StoreIcon} title="Nothing here">No businesses match this filter.</EmptyState>
            </Card>
          ) : (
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
                  {shown.map((t) => {
                    const status = tenantStatus(t.status);
                    return (
                      <tr key={t.id} className="relative transition-colors hover:bg-hover">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <Avatar name={t.name} seed={t.id} size="sm" />
                            <div className="min-w-0">
                              <Link href={`/tenants/${t.id}`} className="block truncate font-medium text-ink after:absolute after:inset-0 hover:underline">
                                {t.name}
                              </Link>
                              <p className="truncate text-xs text-ink-faint">{t.slug}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">{t.primaryHost ?? "—"}</td>
                        <td className="px-5 py-3.5 text-ink-muted">
                          {t.ownerEmail ?? (t.pendingOwnerEmail ? (
                            <span className="flex flex-wrap items-center gap-2">
                              {t.pendingOwnerEmail}
                              {t.inviteState === "pending" ? <Badge tone="warning">Invite pending</Badge>
                                : t.inviteState === "expired" ? <Badge tone="danger">Invite expired</Badge>
                                : <Badge tone="neutral">Not invited</Badge>}
                            </span>
                          ) : "No owner yet")}
                        </td>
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
          )}
        </>
      )}
    </PlatformShell>
  );
}
