import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Avatar, Badge, ChevronsUpDownIcon, ProductMark, ThemeToggle, cn } from "@/components/ui";

export type ShellNavItem = {
  key: string;
  label: string;
  /** null until the page exists: shown as "Soon", not as a link. */
  href: string | null;
  icon: ComponentType<{ className?: string }>;
};

export type ShellContext = {
  /** Business name, or the portal's name. */
  title: string;
  subtitle: string;
  avatarSeed: string;
  href: string;
  /** Screen-reader text for the link, e.g. "Switch business". */
  linkLabel: string;
  /** Shows the up/down chevron when the link switches between several contexts. */
  switchable?: boolean;
};

function NavLinks({ items, active, layout }: { items: ShellNavItem[]; active: string; layout: "sidebar" | "bar" }) {
  const base =
    layout === "sidebar"
      ? "flex h-9 items-center gap-3 rounded-control px-3 text-sm"
      : "flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-control px-3 text-sm";
  return (
    <ul className={layout === "sidebar" ? "space-y-0.5" : "flex gap-1"}>
      {items.map(({ key, label, href, icon: Icon }) => (
        <li key={key}>
          {href ? (
            <Link
              href={href}
              aria-current={key === active ? "page" : undefined}
              className={cn(
                base,
                "transition-colors",
                key === active ? "bg-accent-soft font-medium text-accent-soft-fg" : "text-ink-muted hover:bg-hover hover:text-ink",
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

/**
 * Frame for signed-in portal pages: sidebar on large screens, top bar with scrolling
 * navigation on small ones. Each portal passes its own context card and navigation;
 * pages still check access on the server, the shell only decides what to show.
 */
export function AppShell({
  productName,
  context,
  navLabel,
  nav,
  active,
  user,
  notice,
  children,
}: {
  productName: string;
  context: ShellContext;
  navLabel: string;
  nav: ShellNavItem[];
  active: string;
  user: { email: string; subtitle: string };
  notice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center px-5">
          <ProductMark name={productName} className="text-sm" />
        </div>

        <div className="px-3">
          <Link
            href={context.href}
            className="group flex items-center gap-3 rounded-card border border-line p-2.5 transition-colors hover:border-line-strong hover:bg-subtle"
          >
            <Avatar name={context.title} seed={context.avatarSeed} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{context.title}</span>
              <span className="block truncate text-xs text-ink-muted">{context.subtitle}</span>
            </span>
            {context.switchable && <ChevronsUpDownIcon className="text-ink-faint group-hover:text-ink" />}
            <span className="sr-only">{context.linkLabel}</span>
          </Link>
        </div>

        <nav aria-label="Main" className="mt-5 flex-1 overflow-y-auto px-3">
          <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wider text-ink-faint">{navLabel}</p>
          <NavLinks items={nav} active={active} layout="sidebar" />
        </nav>

        <div className="space-y-3 border-t border-line p-3">
          <div className="flex items-center gap-3 px-1">
            <Avatar name={user.email} seed={user.email} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink">{user.email}</span>
              <span className="block text-xs text-ink-muted">{user.subtitle}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <ThemeToggle />
            <SignOutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center gap-3 px-4">
            <Link href={context.href} className="flex min-w-0 flex-1 items-center gap-2.5">
              <Avatar name={context.title} seed={context.avatarSeed} size="sm" />
              <span className="truncate text-sm font-semibold text-ink">{context.title}</span>
              {context.switchable && <ChevronsUpDownIcon className="text-ink-faint" />}
              <span className="sr-only">{context.linkLabel}</span>
            </Link>
            <ThemeToggle />
            <SignOutButton compact />
          </div>
          <nav aria-label="Main" className="overflow-x-auto px-3 pb-2">
            <NavLinks items={nav} active={active} layout="bar" />
          </nav>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
          <div className="mx-auto w-full max-w-5xl">
            {notice && <div className="mb-6">{notice}</div>}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
