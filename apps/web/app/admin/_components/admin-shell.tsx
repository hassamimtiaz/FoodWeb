import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import type { Permission, TenantContext } from "@repo/core";
import {
  Alert, Avatar, Badge, ChevronsUpDownIcon, DashboardIcon, MenuBookIcon, OrdersIcon,
  ProductMark, SettingsIcon, StoreIcon, ThemeToggle, UsersIcon, cn,
} from "@/components/ui";
import { serverEnv } from "@/lib/server/env";
import { getPrincipal } from "@/lib/server/session";
import { SignOutButton } from "../sign-out-button";
import { roleLabel } from "./labels";

export type NavKey = "dashboard" | "orders" | "menu" | "branches" | "staff" | "settings";

type NavItem = {
  key: NavKey;
  label: string;
  /** Path under /t/[tenantId]; null until the page exists. */
  path: string | null;
  permission: Permission;
  icon: ComponentType<{ className?: string }>;
};

// Navigation follows permissions (spec 13.2). Pages still check access on the server.
const NAV: NavItem[] = [
  { key: "dashboard", label: "Dashboard", path: null, permission: "order.read", icon: DashboardIcon },
  { key: "orders", label: "Orders", path: null, permission: "order.read", icon: OrdersIcon },
  { key: "menu", label: "Menu", path: "/menu", permission: "menu.read", icon: MenuBookIcon },
  { key: "branches", label: "Branches", path: null, permission: "branch.manage", icon: StoreIcon },
  { key: "staff", label: "Staff", path: null, permission: "staff.manage", icon: UsersIcon },
  { key: "settings", label: "Settings", path: null, permission: "branding.manage", icon: SettingsIcon },
];

function NavLinks({ items, active, tenantId, layout }: {
  items: NavItem[];
  active: NavKey;
  tenantId: string;
  layout: "sidebar" | "bar";
}) {
  const base = layout === "sidebar"
    ? "flex h-9 items-center gap-3 rounded-control px-3 text-sm"
    : "flex h-8 shrink-0 items-center gap-2 rounded-control px-3 text-sm";
  return (
    <ul className={layout === "sidebar" ? "space-y-0.5" : "flex gap-1"}>
      {items.map(({ key, label, path, icon: Icon }) => (
        <li key={key}>
          {path ? (
            <Link
              href={`/t/${tenantId}${path}`}
              aria-current={key === active ? "page" : undefined}
              className={cn(
                base,
                "transition-colors",
                key === active
                  ? "bg-accent-soft font-medium text-accent-soft-fg"
                  : "text-ink-muted hover:bg-hover hover:text-ink",
              )}
            >
              <Icon />
              {label}
            </Link>
          ) : (
            <span aria-disabled="true" className={cn(base, "cursor-default text-ink-faint")}>
              <Icon />
              {label}
              {layout === "sidebar" && <Badge className="ml-auto">Soon</Badge>}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

const STATUS_NOTICE: Partial<Record<TenantContext["tenantStatus"], { tone: "warning" | "danger"; title: string; body: string }>> = {
  onboarding: { tone: "warning", title: "Still being set up", body: "The storefront isn't open to customers yet." },
  suspended: { tone: "danger", title: "This business is suspended", body: "The storefront is closed to customers. Contact support for details." },
};

/** Frame for every page inside one business: sidebar on large screens, top bar on small. */
export async function AdminShell({ ctx, active, children }: { ctx: TenantContext; active: NavKey; children: ReactNode }) {
  const principal = await getPrincipal();
  const product = serverEnv().PRODUCT_NAME;
  const items = NAV.filter((i) => ctx.permissions.has(i.permission));
  const notice = STATUS_NOTICE[ctx.tenantStatus];
  const email = principal?.email ?? "Signed in";

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)]">
      {/* Sidebar (large screens) */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center px-5">
          <ProductMark name={product} className="text-sm" />
        </div>

        <div className="px-3">
          <Link
            href="/"
            className="group flex items-center gap-3 rounded-card border border-line p-2.5 transition-colors hover:border-line-strong hover:bg-subtle"
          >
            <Avatar name={ctx.name} seed={ctx.tenantId} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{ctx.name}</span>
              <span className="block truncate text-xs text-ink-muted">{roleLabel(ctx.role)}</span>
            </span>
            <ChevronsUpDownIcon className="text-ink-faint group-hover:text-ink" />
            <span className="sr-only">Switch business</span>
          </Link>
        </div>

        <nav aria-label="Main" className="mt-5 flex-1 overflow-y-auto px-3">
          <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wider text-ink-faint">Manage</p>
          <NavLinks items={items} active={active} tenantId={ctx.tenantId} layout="sidebar" />
        </nav>

        <div className="space-y-3 border-t border-line p-3">
          <div className="flex items-center gap-3 px-1">
            <Avatar name={email} seed={email} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink">{email}</span>
              <span className="block text-xs text-ink-muted">{roleLabel(ctx.role)}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <ThemeToggle />
            <SignOutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        {/* Top bar (small screens) */}
        <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center gap-3 px-4">
            <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5">
              <Avatar name={ctx.name} seed={ctx.tenantId} size="sm" />
              <span className="truncate text-sm font-semibold text-ink">{ctx.name}</span>
              <ChevronsUpDownIcon className="text-ink-faint" />
              <span className="sr-only">Switch business</span>
            </Link>
            <ThemeToggle />
            <SignOutButton compact />
          </div>
          <nav aria-label="Main" className="overflow-x-auto px-3 pb-2">
            <NavLinks items={items} active={active} tenantId={ctx.tenantId} layout="bar" />
          </nav>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
          <div className="mx-auto w-full max-w-5xl">
            {notice && (
              <Alert tone={notice.tone} title={notice.title} className="mb-6">
                {notice.body}
              </Alert>
            )}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
