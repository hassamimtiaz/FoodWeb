import type { ReactNode } from "react";
import type { Principal } from "@repo/core";
import { AppShell, type ShellNavItem } from "@/components/shell/app-shell";
import { AuditIcon, InboxIcon, PlansIcon, ServerIcon, StoreIcon } from "@/components/ui";
import { serverEnv } from "@/lib/server/env";

export type PlatformNavKey = "tenants" | "requests" | "audit" | "plans" | "deployments";

// Platform routes (spec 13.4). null = not built yet.
const NAV: ShellNavItem[] = [
  { key: "tenants", label: "Businesses", href: "/tenants", icon: StoreIcon },
  { key: "requests", label: "Requests", href: null, icon: InboxIcon },
  { key: "audit", label: "Audit log", href: "/audit", icon: AuditIcon },
  { key: "plans", label: "Plans", href: null, icon: PlansIcon },
  { key: "deployments", label: "Deployments", href: null, icon: ServerIcon },
];

/** Frame for every platform console page. Pages call requirePlatformOwner() first. */
export function PlatformShell({ principal, active, children }: { principal: Principal; active: PlatformNavKey; children: ReactNode }) {
  return (
    <AppShell
      productName={serverEnv().PRODUCT_NAME}
      context={{
        title: "Platform console",
        subtitle: "Platform owner",
        avatarSeed: "platform-console",
        href: "/tenants",
        linkLabel: "Platform home",
      }}
      navLabel="Platform"
      nav={NAV}
      active={active}
      user={{ email: principal.email ?? "Signed in", subtitle: "Platform owner" }}
    >
      {children}
    </AppShell>
  );
}
