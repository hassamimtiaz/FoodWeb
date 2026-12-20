import type { Metadata } from "next";
import Link from "next/link";
import { listMenuItems } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";

export const metadata: Metadata = { title: "Menu", robots: { index: false } };

// TODO(M3): currency comes from app.business_settings; PKR until that table exists.
const CURRENCY = "PKR";

export default async function MenuPage({ params }: PageProps<"/admin/t/[tenantId]/menu">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId);
  const items = await listMenuItems(pools().router, ctx).catch(handleAppError);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <Link href="/" className="text-sm text-neutral-600 underline">All businesses</Link>
      <h1 className="mt-2 text-2xl font-semibold">{ctx.name} · Menu</h1>
      <p className="mb-6 text-sm text-neutral-600">Signed in as {ctx.role.replace("_", " ")}.</p>
      {items.length === 0 ? (
        <p className="text-neutral-600">No menu items yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="border-b text-neutral-600">
            <tr><th className="py-2">Item</th><th>Category</th><th>Price</th><th>Status</th></tr>
          </thead>
          <tbody className="divide-y">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="py-2 font-medium">{item.name}</td>
                <td>{item.categoryName}</td>
                <td>{formatMoney(item.basePriceMinor, CURRENCY)}</td>
                <td>{item.published ? (item.available ? "On menu" : "Unavailable") : "Draft"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
