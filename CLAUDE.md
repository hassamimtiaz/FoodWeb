# Restaurant platform

White-label, multi-tenant restaurant ordering SaaS. Food Web is the first customer (pilot).
The product name will change: never hardcode a brand in code; brands come from tenant config.

## Source of truth

1. `docs/architecture/Restaurant-SaaS-Technical-Specification.md` (the spec)
2. `docs/adr/`: decisions that add to or change the spec. ADR-015 to ADR-025 matter most today:
   - **ADR-015:** no NestJS yet. Next.js server code is the backend, but all business logic
     and SQL live in `packages/core` (no Next.js imports there), so NestJS can wrap it later.
   - **ADR-016:** one migration folder; each migration touches one plane, named
     `<timestamp>_platform_<name>.sql` or `<timestamp>_app_<name>.sql`.
   - **ADR-017:** local Supabase in Docker for development and tests; the hosted project is production.
   - **ADR-018:** one Next.js app (`apps/web`) for storefront, restaurant admin and platform admin.
   - **ADR-019:** UI uses the design system in `apps/web/components/ui` (read its README):
     semantic color tokens only, no raw colors, light and dark themes.
   - **ADR-020:** invitation emails go straight to Resend (no outbox yet) and never to
     reserved test domains; email config is `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_URL`.
   - **ADR-021:** media lives in a private Supabase Storage bucket (`media`), reached only
     through `packages/core/src/media/storage.ts` with S3 access keys (`STORAGE_S3_*`), never
     the service-role key. The server picks every object key under `tenants/{tenant}/` and
     checks and re-encodes uploads with `sharp`.
   - **ADR-022:** the outbox worker (`packages/core/src/notifications/outbox.ts`) runs inside the
     Next.js app: after each order change with `after()`, and on a schedule through the admin
     host's `/internal/outbox` (needs `WORKER_SECRET`), as `app_runtime` one business at a time.
   - **ADR-023:** inventory and costing come before M5, in slices A–E. Stock history
     (`app.stock_movements`) is insert-only; stock is per branch in one base unit (piece, g, ml);
     cost is a weighted average kept as fractional minor units per base unit; totals are whole
     minor units; stock may go below zero; stock leaves when an order is completed.
   - **ADR-024:** the platform owner picks each storefront address (own domain, or a subdomain
     of `PLATFORM_BASE_DOMAIN`) when creating a business and can change it later
     (`platform/domains.ts`); active at once, no ownership check; old addresses are switched
     off, never deleted. Restaurant-requested domains with a TXT check (DOM-002) come later.
   - **ADR-025:** storefront merchandising: `featured` and `badges` (fixed list, at most two)
     on menu items, category photos, and on `business_settings` an offer bar, a cart
     suggestion category, section switches and social links (Settings -> Storefront,
     `storefront/settings.ts`); up to 5 promo banners (`app.storefront_banners`, `storefront/banners.ts`). One-tap add, pickup/delivery up front and "Order again" are
     browser-only (`@repo/core/storefront-rules`); checkout still prices on the server.

Never change the data model or a security rule silently. If the spec doesn't fit, write an ADR.

## Current milestone

M0 (scaffold) is done. M1 (tenancy and authentication, spec section 21) is built locally:
registry and catalog tables, isolation tests, core identity/access services, and admin
sign-in with browser tests. Not yet in production. M2 (onboarding and platform admin) is
done except platform MFA. Done: slice 1 (platform console sign-in, owner-only access,
business list) and slice 2 (create a business: provisioning job with retry, business
settings, detail page) and slice 3 (owner invitations: emailed through Resend or copied,
accepted on the admin host's `/invite/<token>` page; ADR-020) and slice 4 (suspend, resume
and archive a business in one audited service; platform audit log page). M3 (branding,
domains, menu, storefront) is in progress. Done: slice 1 (menu management in the restaurant
admin: categories, items and sizes in `packages/core/src/catalog/manage.ts`; sold-out
switch, reorder, archive) and slice 2 (option groups such as dips and add-ons, with min/max
choices, linked to items; `catalog/modifiers.ts`) and slice 3 (uploads and item photos;
ADR-021) and slice 4 (branding: name, logo, colours, font and corners as a draft with
publish, plus contact details; `branding/`, `business/contact.ts`) and slice 5 (branches:
order methods, fees, ordering pause, weekly hours with overnight times, closures;
`branches/`; open/closed logic in `branches/schedule.ts`) and slice 6 (public storefront on
the restaurant's own host, read-only menu with published branding, images through
`/media/<id>`, staff preview with the draft branding; `storefront/`) and slice 7 (publish
checklist worked out from current data, and owner-only publishing from Setting up to Active,
audited as `tenant.publish`; `business/publish.ts`). Custom domains (DOM-002, on Vercel) and
branch price overrides are deferred until deployment. M3 is done otherwise. M4 (checkout and
orders) is done. Done: slice 1 (orders tables, cart pricing and guest order placement with
duplicate protection, per-branch numbers, frozen item copies, cash payment row, tracking code
and outbox event; `orders/pricing.ts`, `orders/checkout.ts`; no tax, cash only, no delivery
zones yet) and slice 2 (storefront cart kept in the browser, checkout page with live quotes,
order tracking at `/order#<code>` refreshed every 20 seconds, `orders/tracking.ts`; checkout and
order pages are no-store and no-referrer; in-memory rate limits per server for now) and slice 3
(staff order queue and order page in the restaurant admin, refreshed every 10 seconds; status
changes in `orders/staff.ts` with the rules in `orders/status.ts`: role per step, branch scope,
expected version, history and outbox event; kitchen sees no customer contact or totals) and
slice 4 (cash payments in `orders/payments.ts`: staff with `cash.record` mark the full total
received, safe to repeat; cancelling a paid order must say whether the cash was given back, and
an `app.refunds` row records it, managers only; printable receipt from the order's copies,
`orders/receipt.ts`) and slice 5 (order notifications through the outbox, ADR-022: `runOutbox` in
`notifications/outbox.ts` claims events with a lease, emails a new-order alert to up to three
addresses and the customer's updates through Resend, retries with backoff, gives up after 6 tries;
runs after each order change with `after()` and on a schedule via the admin host's `/internal/outbox`
with `WORKER_SECRET`; `pnpm worker` locally; failed emails and Retry on Settings → Notifications).
Slice 6: the sales report on the admin's Reports page (`reports/sales.ts`, `report.view`: orders
placed on local days in the business's time zone, by status, day, branch and popular item; completed
sales, cash collected, refunds and completed-but-unpaid kept apart; branch managers see their branches;
up to 92 days, no export yet) and the remaining M4 browser checks (duplicate checkout, the full exit
flow). After M4: storefront redesign (hero with an optional cover photo kept as a draft and
published with the branding, `app.branding.*_cover_asset_id`; menu search and category tabs; item
sheet; cart panel; closed restaurants can be browsed but not added to; tab icon and link previews
from the logo and cover) and cropping before upload for item photos, logos and cover photos, and the
fast-food style storefront (ADR-025, slice 1: offer bar, info strip with pickup/delivery and an
"Hours & locations" dialog, category tiles, Best sellers and Deals shelves, bigger cards with badges,
one-tap add with a stepper, "Order again", cart suggestions, social links; slice 2: a promo banner
carousel in place of the hero, up to 5 banners on Settings -> Storefront, `app.storefront_banners`,
`storefront/banners.ts`), and forgot password on
both staff hosts (Supabase Auth emails a one-time link back to that host's `/auth/confirm`,
which opens `/reset-password` with a 15-minute reset cookie; templates in `supabase/templates/`,
production steps in `docs/runbooks/email-and-auth.md`; local emails land in Mailpit at
http://127.0.0.1:54324), and the restaurant dashboard (`reports/dashboard.ts`, `order.read`:
branch open state, queue and attention counts, latest orders; money only for front of house,
sales only with `report.view`, from the same sales report; the start page for owners, admins and
branch managers), and CSV downloads on Reports (`reports/export.ts`, `reports/csv.ts`: orders,
daily summary and items sold, same access, dates and branch scope as the report, no customer
details, formula-safe cells, 20,000-row cap; downloads logged on the server until a business
audit log exists). Staff logins are deferred by the project owner. Inventory and costing (ADR-023) come
first, in slices: A (stock: ingredients per branch, purchases, waste and counts on the admin's
Inventory page; `inventory/stock.ts`, `inventory/units.ts`; permissions `inventory.read`,
`inventory.manage`, `inventory.waste`) is done; next B (recipes, batches, deduction on
completion), C (low-stock alerts), D (expenses), E (profit and loss). Then M5 (pilot release); its deployment steps wait until the project owner asks. Platform MFA is deferred
by the project owner; it must be built before any production deployment (spec requires
MFA for platform owners).
Build one milestone at a time; isolation tests come
before more tenant features.

## Layout

- `apps/web`: Next.js 16 (App Router). Read `apps/web/AGENTS.md` and the bundled docs in
  `node_modules/next/dist/docs/` before using unfamiliar Next.js APIs. Middleware is `proxy.ts`.
- `packages/core`: business logic, SQL, tenancy. `src/**/*.test.ts` are unit tests;
  `test/` are database tests against the local stack.
- `supabase/migrations`: schema. `supabase/full_schema.sql` is generated, never edited.
- `supabase/ops`: one-off scripts the project owner runs by hand.
- `docs/`: spec, ADRs, runbooks.

## Commands

- `pnpm dev`, `pnpm build`
- `pnpm check`: lint, typecheck and unit tests
- `pnpm db:start` / `pnpm db:stop`: local Supabase (Docker)
- `pnpm db:reset:local`: rebuild the local DB from migrations with no business data: runtime
  logins, the local deployment row and one platform owner (`owner@platform.test` /
  `password123`; set `PLATFORM_OWNER_EMAIL` / `PLATFORM_OWNER_PASSWORD` to choose)
- Test data: `pnpm test:db` and `pnpm test:e2e` load the fixtures
  (`scripts/sql/test-fixtures.sql`) before a run and remove them after
  (`test-fixtures-clean.sql`). Test accounts end in `@example.test`; don't use that
  domain for real accounts. Don't run both suites at the same time.
- `pnpm worker`: with `pnpm dev` running, retries order notifications every 15 seconds (ADR-022)
- `pnpm test:db`: database safety tests (local stack must be running)
- `pnpm test:e2e`: browser tests (Chrome). If `pnpm dev` is already running, add `E2E_PORT=3000`;
  Next.js allows one dev server per app folder
- `pnpm db:schema`: regenerate `supabase/full_schema.sql` after adding a migration
- `pnpm db:status`, `pnpm db:check`: read-only views of production migrations
- `pnpm db:push`: apply migrations to production. **Project owner only, never Claude.**
- Going live: `docs/runbooks/deploy-production.md` (Vercel + hosted Supabase, all on
  foodweb.store for the pilot), done by the project owner by hand.

## Database rules

- If `pnpm db:start` fails pulling a `postgrest` image that doesn't exist, delete
  `supabase/.temp/rest-version` (a version the CLI cached from the hosted project) and retry.

- Claude never writes to the hosted database: no `db push`, no `db reset --remote`, no write
  queries. Read-only queries (`--read-only`) are fine. The project owner applies every change.
- Never edit an applied migration; add a new one. Run it locally (`pnpm db:reset:local`,
  `pnpm test:db`) before handing it over, then `pnpm db:schema`.
- Production holds live data: call out anything that drops or rewrites data before it ships.
- Tables live in `platform` (control plane) or `app` (data plane), never `public`. Browser
  roles (`anon`, `authenticated`, `service_role`) get no access to either schema.
- Requests use the `app_runtime` / `platform_runtime` logins, never `postgres` or the
  service-role key. Tenant data is only touched inside `tenantTransaction()`.
- Every tenant-owned table: `tenant_id` not null, composite `(tenant_id, id)` keys and
  composite foreign keys, RLS enabled and forced against `app.current_tenant_id()`,
  narrow grants to `app_runtime`, an isolation test.
- Money: integer minor units (bigint) plus ISO currency. Timestamps: timestamptz (UTC);
  business hours use the tenant's IANA time zone.

## Pilot details (Food Web)

Slug `foodweb`, PKR, Asia/Karachi. Menu: Anda Shami Burger, Shawarma, Shawarma Pocket,
Shawarma Platter, Wrap, Fries (S/M/L), Chicken Strips (1/3/5 pc), Wings (6 pc), Loaded Fries
with chicken; Add Ons, Dips and Drinks. Brand colors: mustard, black, white, orange.
Test fixtures use fictional tenants ("Test Grill", "Test Pizza", "Test Cafe", empty menu, for status and menu-editing tests, and "Test Bakery", in Setting up, for the publish test, and "Test Diner", open around the clock with Main and Uptown branches and its own staff, for ordering tests, plus a fixed order history on 1–2 December 2026 for the report tests) with fake data only,
never Food Web's real name or menu, so the real business can be onboarded locally.

## Git

Work on a branch, one logical change per commit. The project owner makes every commit;
Claude never commits, tags or pushes.
