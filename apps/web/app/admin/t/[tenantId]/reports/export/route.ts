import type { NextRequest } from "next/server";
import { exportReport, isAppError, requireTenantAccess } from "@repo/core";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

/**
 * CSV downloads from the Reports page: /t/<id>/reports/export?kind=orders|daily|items&from&to&branch.
 * Same access, dates and branch scope as the report; no customer details in any file. Bad dates
 * send the person back to the Reports page, which shows the same message. Each download is
 * written to the server log (who, business, file, dates; never order data) until the business
 * audit log exists.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const q = request.nextUrl.searchParams;
  const get = (key: string) => (q.get(key) ?? "").slice(0, 40);
  const input = { from: get("from"), to: get("to"), branchId: get("branch") || null };
  const plain = (status: number, text: string) =>
    new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

  const reportPage = () => {
    const back = new URLSearchParams({ from: input.from, to: input.to });
    if (input.branchId) back.set("branch", input.branchId);
    return `/t/${tenantId}/reports?${back}`;
  };
  const principal = await getPrincipal();
  if (!principal) {
    return new Response(null, { status: 303, headers: { Location: `/login?next=${encodeURIComponent(`/t/${tenantId}/reports`)}`, "Cache-Control": "no-store" } });
  }

  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    const file = await exportReport(pools().router, ctx, get("kind"), input);
    console.info("report export", {
      tenantId: ctx.tenantId, actorId: ctx.actorId, kind: get("kind"), from: input.from, to: input.to,
      branchId: input.branchId, rows: file.rows, truncated: file.truncated,
    });
    return new Response(file.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (!isAppError(e)) throw e;
    if (e.code === "VALIDATION_FAILED") return new Response(null, { status: 303, headers: { Location: reportPage(), "Cache-Control": "no-store" } });
    if (e.code === "FORBIDDEN") return plain(403, "You don't have access to reports for this business.");
    if (e.code === "NOT_FOUND") return plain(404, "Not found.");
    if (e.code === "UNAUTHENTICATED") return new Response(null, { status: 303, headers: { Location: "/login" } });
    throw e;
  }
}
