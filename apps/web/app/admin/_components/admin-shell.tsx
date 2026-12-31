import type { ReactNode } from "react";
import Link from "next/link";
import type { Permission, TenantContext } from "@repo/core";
import { AppShell, type ShellNavItem } from "@/components/shell/app-shell";
import {
  Alert, BoxIcon, ChartIcon, CheckIcon, DashboardIcon, MenuBookIcon, OrdersIcon, SettingsIcon, StoreIcon, UsersIcon,
} from "@/components/ui";
import { serverEnv } from "@/lib/server/env";
import { getPrincipal } from "@/lib/server/session";
import { roleLabel } from "./labels";

export type NavKey = "launch" | "dashboard" | "orders" | "reports" | "menu" | "inventory" | "branches" | "staff" | "settings";

type AdminNavItem = Omit<ShellNavItem, "href" | "key"> & {
  key: NavKey;
  /** Path under /t/[tenantId]; null until the page exists. */
  path: string | null;
  permission: Permission;
  /** Shown only while the business is in this status. */
  onlyWhile?: TenantContext["tenantStatus"];
};

// Navigation follows permissions (spec 13.2). Pages still check access on the server.
const NAV: AdminNavItem[] = [
  { key: "launch", label: "Get ready to open", path: "/launch", permission: "branding.manage", icon: CheckIcon, onlyWhile: "onboarding" },
  { key: "dashboard", label: "Dashboard", path: "/dashboard", permission: "order.read", icon: DashboardIcon },
  { key: "orders", label: "Orders", path: "/orders", permission: "order.read", icon: OrdersIcon },
  { key: "reports", label: "Reports", path: "/reports", permission: "report.view", icon: ChartIcon },
  { key: "menu", label: "Menu", path: "/menu", permission: "menu.read", icon: MenuBookIcon },
  { key: "inventory", label: "Inventory", path: "/inventory", permission: "inventory.read", icon: BoxIcon },
  { key: "branches", label: "Branches", path: "/branches", permission: "branch.manage", icon: StoreIcon },
  { key: "staff", label: "Staff", path: null, permission: "staff.manage", icon: UsersIcon },
  { key: "settings", label: "Settings", path: "/settings/branding", permission: "branding.manage", icon: SettingsIcon },
];

const STATUS_NOTICE: Partial<Record<TenantContext["tenantStatus"], { tone: "warning" | "danger"; title: string; body: string }>> = {
  onboarding: { tone: "warning", title: "Still being set up", body: "The storefront isn't open to customers yet." },
  suspended: { tone: "danger", title: "This business is suspended", body: "The storefront is closed to customers. Contact support for details." },
};

/** Restaurant-admin frame for every page inside one business. */
export async function AdminShell({ ctx, active, children }: { ctx: TenantContext; active: NavKey; children: ReactNode }) {
  const principal = await getPrincipal();
  const notice = STATUS_NOTICE[ctx.tenantStatus];
  const nav: ShellNavItem[] = NAV.filter((i) => ctx.permissions.has(i.permission) && (!i.onlyWhile || i.onlyWhile === ctx.tenantStatus)).map((i) => ({
    key: i.key,
    label: i.label,
    icon: i.icon,
    href: i.path && `/t/${ctx.tenantId}${i.path}`,
  }));

  return (
    <AppShell
      productName={serverEnv().PRODUCT_NAME}
      context={{
        title: ctx.name,
        subtitle: roleLabel(ctx.role),
        avatarSeed: ctx.tenantId,
        href: "/?pick=1", // the list, even for someone with one business (who'd otherwise go straight back)
        linkLabel: "Switch business",
        switchable: true,
      }}
      navLabel="Manage"
      nav={nav}
      active={active}
      user={{ email: principal?.email ?? "Signed in", subtitle: roleLabel(ctx.role) }}
      notice={notice && (
        <Alert tone={notice.tone} title={notice.title}>
          {notice.body}
          {ctx.tenantStatus === "onboarding" && ctx.permissions.has("branding.manage") && active !== "launch" && (
            <> <Link href={`/t/${ctx.tenantId}/launch`} className="font-medium underline underline-offset-2">See what&apos;s left to do</Link></>
          )}
        </Alert>
      )}
    >
      {children}
    </AppShell>
  );
}
