import type { ReactNode } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";
import type { TenantContext } from "@repo/core";
import { PageHeader, cn } from "@/components/ui";
import { AdminShell } from "../../../_components/admin-shell";

const TABS = [
  { key: "branding", label: "Branding", path: "/settings/branding" },
  { key: "storefront", label: "Storefront", path: "/settings/storefront" },
  { key: "contact", label: "Contact details", path: "/settings/contact" },
  { key: "notifications", label: "Notifications", path: "/settings/notifications" },
] as const;

/** Settings pages need `branding.manage` (owner, admin); the core checks again. */
export function requireSettingsEditor(ctx: TenantContext): void {
  if (!ctx.permissions.has("branding.manage")) forbidden();
}

/** Frame for the settings pages: title, tabs and the page's content. */
export function SettingsFrame({ ctx, active, description, actions, children }: {
  ctx: TenantContext;
  active: (typeof TABS)[number]["key"];
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AdminShell ctx={ctx} active="settings">
      <PageHeader title="Settings" description={description} actions={actions} />
      <nav aria-label="Settings sections" className="mb-6 flex gap-1 overflow-x-auto border-b border-line pb-3">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/t/${ctx.tenantId}${t.path}`}
            aria-current={t.key === active ? "page" : undefined}
            className={cn(
              "inline-flex shrink-0 items-center rounded-control px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
              t.key === active ? "bg-accent-soft text-accent-soft-fg" : "text-ink-muted hover:bg-hover hover:text-ink",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </AdminShell>
  );
}
