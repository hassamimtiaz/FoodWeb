import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Avatar, Badge, Card, ChevronRightIcon, EmptyState, PageHeader, ProductMark, StoreIcon, ThemeToggle, cardStyles, cn,
} from "@/components/ui";
import { serverEnv } from "@/lib/server/env";
import { myBusinesses, requirePrincipal } from "@/lib/server/session";
import { roleLabel, tenantStatusBadge } from "./_components/labels";
import { SignOutButton } from "@/components/auth/sign-out-button";

export const metadata: Metadata = { title: "Your businesses", robots: { index: false } };

/**
 * Business picker (spec 13.2): only the signed-in person's own active memberships. Someone with
 * exactly one business goes straight to its start page (e.g. "Get ready to open" while it's
 * being set up); the list stays reachable from the business switcher.
 */
export default async function BusinessesPage({ searchParams }: PageProps<"/admin">) {
  const principal = await requirePrincipal("/");
  const businesses = await myBusinesses();
  const { pick } = await searchParams;
  if (businesses.length === 1 && pick === undefined) redirect(`/t/${businesses[0]!.tenantId}`);
  const product = serverEnv().PRODUCT_NAME;
  const who = principal.email ?? "This account";

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <ProductMark name={product} className="text-sm" />
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden max-w-56 truncate text-sm text-ink-muted sm:block">{principal.email}</span>
            <ThemeToggle />
            <SignOutButton collapse />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 lg:py-14">
        <PageHeader
          title="Your businesses"
          description={businesses.length > 0 ? "Choose a business to manage." : undefined}
        />

        {businesses.length === 0 ? (
          <Card>
            <EmptyState icon={StoreIcon} title="No businesses yet">
              {who} isn&apos;t part of any business yet. Ask the business owner for an invite.
            </EmptyState>
          </Card>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {businesses.map((b) => {
              const status = tenantStatusBadge(b.tenantStatus);
              return (
                <li key={b.tenantId}>
                  <Link
                    href={`/t/${b.tenantId}`} // The business's start page picks dashboard, orders or menu by role.
                    className={cn(
                      cardStyles,
                      "group flex h-full flex-col p-5 transition-[border-color,box-shadow,transform]",
                      "hover:-translate-y-0.5 hover:border-line-strong hover:shadow-pop",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <Avatar name={b.name} seed={b.tenantId} size="lg" />
                      <ChevronRightIcon className="mt-1 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
                    </div>
                    <p className="mt-4 truncate text-base font-semibold text-ink">{b.name}</p>
                    <p className="truncate text-sm text-ink-faint">{b.slug}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Badge tone="accent">{roleLabel(b.role)}</Badge>
                      {status && <Badge tone={status.tone} dot>{status.label}</Badge>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
