import type { Metadata } from "next";
import Link from "next/link";
import { myBusinesses, requirePrincipal } from "@/lib/server/session";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Your businesses", robots: { index: false } };

/** Business picker (spec 13.2): only the signed-in person's own active memberships. */
export default async function BusinessesPage() {
  const principal = await requirePrincipal("/");
  const businesses = await myBusinesses();

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your businesses</h1>
        <SignOutButton />
      </div>
      {businesses.length === 0 ? (
        <p className="text-neutral-600">
          {principal.email ?? "This account"} isn&apos;t part of any business yet. Ask the business owner for an invite.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {businesses.map((b) => (
            <li key={b.tenantId}>
              <Link href={`/t/${b.tenantId}/menu`} className="flex items-center justify-between p-4 hover:bg-neutral-50">
                <span className="font-medium">{b.name}</span>
                <span className="text-sm text-neutral-600">{b.role.replace("_", " ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
