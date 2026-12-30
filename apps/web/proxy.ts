import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * Picks the surface from the host and rewrites to its internal route tree (ADR-018):
 *   ADMIN_HOST    -> /admin/...     restaurant admin
 *   PLATFORM_HOST -> /platform/...  platform admin (M2)
 *   anything else -> /site/{host}/... storefront (M3; resolved against the registry there)
 * One exception: Vercel Cron calls /internal/outbox on the project's own deployment address,
 * not ADMIN_HOST, so that one path goes to the admin route from the scheduler (ADR-022). The
 * route itself still requires the WORKER_SECRET bearer token.
 * The host only picks the surface. Access is checked on the server for every request.
 */
const INTERNAL = /^\/(admin|platform|site)(\/|$)/;
const PRIVATE_STOREFRONT = /^\/(checkout|order)(\/|$)/;

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Internal trees are reachable only through a rewrite, never by typing the path.
  if (INTERNAL.test(pathname)) return new NextResponse(null, { status: 404 });

  // The Host header as received; forwarded headers are not trusted (spec 7.3).
  const host = (request.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  const adminHost = process.env.ADMIN_HOST;
  const platformHost = process.env.PLATFORM_HOST;

  const scheduler = pathname === "/internal/outbox" && (request.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  const surface = host === adminHost || scheduler ? "admin" : host === platformHost ? "platform" : "site";
  const target = request.nextUrl.clone();
  target.pathname = surface === "site" ? `/site/${encodeURIComponent(host)}${pathname}` : `/${surface}${pathname}`;
  target.search = search;

  let response = NextResponse.rewrite(target);
  if (surface === "site") {
    // Storefront is public: no session cookies. Checkout and order pages carry personal
    // details or a tracking code: never cached, and no referrer to other sites (spec 11.4).
    if (PRIVATE_STOREFRONT.test(pathname)) {
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
    }
    return response;
  }

  // Refresh the Supabase session cookie (host-only) on staff surfaces.
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet, headers) {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.rewrite(target, { request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
