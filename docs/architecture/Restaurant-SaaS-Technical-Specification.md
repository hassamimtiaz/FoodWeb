# White-label Restaurant Management SaaS — Product & Technical Specification

**Version:** 1.0 (implementation baseline)  
**Prepared for:** Hassam Imtiaz  
**Date:** 18 December 2026  
**Initial pilot:** Food Web  
**Status:** Proposed architecture, implementation guide, and prioritized backlog

> **Purpose:** Use this document as the source of truth when developing the product, planning implementation tickets, or working with Claude Code/Codex. It specifies intended behavior and security invariants. It is not a deployed application, and the illustrative SQL and TypeScript snippets must be implemented, reviewed, migrated, and tested before production use.

## 1. How to use this document

1. Read sections 2–6 and approve the architecture decisions.
2. Audit the existing Supabase project and application before modifying them (section 20).
3. Implement one milestone at a time using the acceptance criteria in section 21.
4. Treat tenant isolation, authorization, order integrity, migration reproducibility, and secret handling as acceptance requirements, not optional improvements.
5. Record material deviations in architecture decision records (ADRs). Never silently change the data model or public contract.
6. Deploy Food Web first, validate real operational workflows, then onboard a second test restaurant to validate isolation before recruiting external customers.

### Contents

- [2. Product scope](#2-product-scope)
- [3. Architecture decisions](#3-architecture-decisions)
- [4. System architecture](#4-system-architecture)
- [5. Tenancy and deployment model](#5-tenancy-and-deployment-model)
- [6. Identity, permissions and security boundary](#6-identity-permissions-and-security-boundary)
- [7. Domain routing and white-label storefront](#7-domain-routing-and-white-label-storefront)
- [8. Onboarding and tenant lifecycle](#8-onboarding-and-tenant-lifecycle)
- [9. Logical data model and ERD](#9-logical-data-model-and-erd)
- [10. Database schema and isolation implementation](#10-database-schema-and-isolation-implementation)
- [11. Business workflows and integrity](#11-business-workflows-and-integrity)
- [12. HTTP API contracts](#12-http-api-contracts)
- [13. Frontend architecture and UX](#13-frontend-architecture-and-ux)
- [14. Files, notifications and asynchronous work](#14-files-notifications-and-asynchronous-work)
- [15. Pricing, subscriptions and entitlements](#15-pricing-subscriptions-and-entitlements)
- [16. Provisioning and dedicated infrastructure](#16-provisioning-and-dedicated-infrastructure)
- [17. Tenant migration and disaster recovery](#17-tenant-migration-and-disaster-recovery)
- [18. Repository and developer workflow](#18-repository-and-developer-workflow)
- [19. Deployment, observability and scaling](#19-deployment-observability-and-scaling)
- [20. Existing project migration plan](#20-existing-project-migration-plan)
- [21. Development backlog and acceptance gates](#21-development-backlog-and-acceptance-gates)
- [22. Testing and security release checklist](#22-testing-and-security-release-checklist)
- [23. Open decisions and references](#23-open-decisions-and-references)
- [24. Coding-agent kickoff instructions](#24-coding-agent-kickoff-instructions)

## 2. Product scope

### 2.1 Vision

Build a multi-tenant, white-label restaurant operations and online ordering SaaS. A food business requests access, the platform owner assesses its needs, assigns shared or dedicated resources and invites the business owner. The owner configures its branding, branches, menus, ordering settings, people and operations. Consumers visit a branded public storefront on a platform subdomain or the restaurant's custom domain and place orders.

One codebase should serve many independent businesses: a food stall, café, cloud kitchen, takeaway, restaurant, or multi-branch chain. Deployment topology, custom domain, branding and purchased features are independent configurations.

### 2.2 Product surfaces

| Application | Audience | Responsibilities |
|---|---|---|
| Platform admin | SaaS owner, platform operations | Requests, tenants, provisioning, domains, plans, entitlements, account status, audit, usage and support |
| Restaurant admin | Business owner, managers, staff | Setup wizard, branding, branches, menus, orders, customer records, operational settings, sales |
| Storefront | Restaurant customers | Discover restaurant, browse menu, configure items, cart, guest checkout, pickup/delivery, order tracking |
| Worker (internal) | System | Onboarding, media processing, notifications, outbox jobs, provisioning and maintenance |

Use a responsive web experience first. POS, kitchen display, mobile apps, marketplace and delivery-driver app can be new clients of the same backend.

### 2.3 MVP scope and exclusions

| MVP — ship | Later — design for but do not build now |
|---|---|
| Assisted business onboarding, invites, tenant status | Self-service signup, automated credit checks |
| Shared project with isolation; deployment registry | Automated dedicated provisioning, multiple pools, region selection |
| One default branch; data model supports more | Advanced branch routing, multi-brand corporate hierarchy |
| Wildcard platform subdomain; verified custom domains | Fully dedicated frontend and API deployments, vanity staff portal domains |
| Logo, primary and secondary color, template, contact details | Drag-and-drop site builder, custom scripts, theme marketplace |
| Categories, items, variants, modifiers, price, availability | Recipe costing, inventory procurement, ingredient-level stock |
| Guest checkout, cash/manual-payment workflows, pickup and optional delivery | Gateway payments, loyalty, vouchers, POS, dine-in QR workflows |
| Order queue, guarded statuses, order tracking, notifications | Kitchen stations, drivers, delivery aggregators, scheduled ordering |
| Basic role permissions, sales summary, audit | Fine-grained permission editor, accounting/ERP integrations |
| Manual plan management and feature flags | Automatic billing, metering, enterprise SLA, AI features |

Start with pickup and, if Food Web requires it, simple delivery fees and supported areas. Online payment is a separate milestone: do not claim a payment is settled based on a customer redirect or client input.

### 2.4 Guiding requirements

- **Isolation:** no user, order, media, report, notification, cache entry or job crosses tenant boundaries unintentionally.
- **Configurability:** no restaurant-specific branches in the source code. Tenant-specific preferences are typed configurations and entitlements.
- **Consistency:** orders use server-verified price and option snapshots; monetary amounts are integer minor units with explicit ISO currency.
- **Reproducibility:** infrastructure and database schema are versioned and recoverable. No ad hoc production changes without migrations.
- **Portability:** changing tenant deployment must not change its public domain, tenant ID, business URLs or user identity.
- **Operations:** failed provisioning, notification and webhook operations are visible and retryable.
- **Accessibility:** responsive layout, keyboard navigation, clear labels, sufficient contrast, and readable menu/order statuses.

### 2.5 Pilot success criteria

- Food Web and a fictional second tenant use the same frontend and API code.
- The super admin can invite owners and configure a verified subdomain without code changes.
- Each owner can configure branding/menu independently and publish their own storefront.
- A guest can place an order; only the correct restaurant can accept and fulfill it.
- A duplicate checkout request creates exactly one order.
- Isolation tests prove attempts to access another tenant's data, files, tracking links, branch or order fail.
- Staff can temporarily disable a category/item (e.g. fried items unavailable), without disabling the rest of the store.
- Confirm sales totals against test orders before accepting live customer orders.

## 3. Architecture decisions

| ADR | Decision | Reason |
|---|---|---|
| ADR-001 | Hybrid (bridge) tenancy, shared first | Low entry cost, dedicated option without product forks |
| ADR-002 | One hosted Supabase production project initially; local development Supabase | Preserve existing investment; logical separation precedes physical separation |
| ADR-003 | Control plane and data plane have distinct schemas, connections and migration streams | Enables moving business data independently |
| ADR-004 | NestJS modular monolith owns business APIs and authorization | Consistent tenant routing, trusted order processing, future dedicated projects |
| ADR-005 | Central Supabase Auth issuer (the initial project remains the identity/control project) | Portable user identities and memberships across data deployments |
| ADR-006 | PostgreSQL access from the API via a non-owner runtime role, parameterized queries and tenant-scoped RLS | Defense in depth in all pools, without assuming cross-project JWT compatibility |
| ADR-007 | Next.js shared deployments for storefront and admin; domain resolution is server-side | Independent branding and custom domains at scale |
| ADR-008 | Tenant ID on every business row, including dedicated databases | Consistent schema, composite keys and migratability |
| ADR-009 | Configuration-driven brands, one or two templates initially | Avoid bespoke builds and arbitrary executable themes |
| ADR-010 | Stable REST API and typed DTOs; background job/outbox pattern | Clear contracts without premature microservices |
| ADR-011 | PostgreSQL integer minor-unit money; UTC timestamps and IANA business time zone | Reliable financial math and local operating schedules |
| ADR-012 | Manual infrastructure provisioning initially; state machine is designed now | Avoid premature automation and irreversible operations |
| ADR-013 | Explicit feature and limit checks based on entitlements, not plan names | Custom commercial agreements and predictable enforcement |
| ADR-014 | Server-controlled storage signing and scoped media references | Prevent cross-project or cross-tenant access |

**Chosen architecture detail (important):** Previous designs may have proposed direct Supabase CRUD from the browser. This specification intentionally prefers API-mediated business writes and reads. Use Supabase Auth in the browser/server session workflow, PostgreSQL for data, and Supabase Storage for media, but do not scatter project-specific business CRUD across Next.js components. This simplifies portability and security. Existing direct CRUD should be audited and progressively routed behind the API. A direct Data API approach using user JWTs and native RLS is an acceptable alternative for a shared-only MVP, but do not mix its security model with the database-context approach below without a deliberate ADR and tests.

### 3.1 Stack

| Layer | Recommendation |
|---|---|
| Web | Next.js, React, TypeScript, Tailwind CSS, accessible shared components |
| API | NestJS, TypeScript, class-validator or Zod (one consistent DTO strategy) |
| Databases | Supabase PostgreSQL, SQL migrations; node-postgres (pg), optionally a typed SQL query builder |
| Auth | Central Supabase Auth, server-validated tokens, invitation flow |
| Asset storage | Supabase Storage, private buckets by default, short-lived signed uploads/downloads |
| Background jobs | PostgreSQL transactional outbox + worker initially; optional Redis/BullMQ later |
| Order updates | Polling MVP (e.g. 5–15 seconds when visible), authorized SSE/WebSocket later |
| Hosting | Vercel for Next.js; container/managed Node hosting for NestJS and worker |
| Domains | Hosting provider's domain APIs; registrar/DNS as required; Cloudflare optional if compatible |
| Monorepo | pnpm workspaces + Turborepo |
| Tests | Vitest/Jest, integration tests on local PostgreSQL/Supabase, Playwright |
| CI/CD | GitHub Actions; immutable builds, migration automation |
| Observability | Structured logs, OpenTelemetry optional, metrics, Sentry or equivalent |
| Secrets | Managed secrets store in production; environment configuration for local development |

Do not introduce Kafka, Kubernetes, Terraform, microservices or a separate Redis cluster just to satisfy a diagram. Introduce them when a demonstrated requirement warrants them.

## 4. System architecture

### 4.1 Target architecture

```mermaid
flowchart TD
  SA[Platform admin]
  RA[Restaurant admin]
  SF[Customer storefront]
  SA --> API[NestJS modular API]
  RA --> API
  SF --> EDGE[Domain edge / Next.js]
  EDGE --> API
  API --> AUTH[Central Supabase Auth]
  API --> CP[(Control plane: private registry)]
  API --> ROUTER[Tenant deployment router]
  CP --> ROUTER
  ROUTER --> POOL1[(Shared data pool 1)]
  ROUTER -. future .-> POOL2[(Shared data pool 2)]
  ROUTER -. future .-> DED[(Dedicated tenant database)]
  POOL1 --> WORKER[Outbox / internal worker]
  POOL2 -. future .-> WORKER
  DED -. future .-> WORKER
  API --> STORAGE[Resolved deployment storage]
  WORKER --> EXT[Email / WhatsApp / payment providers]
```

### 4.2 Initial deployment

One hosted Supabase project contains both logical parts, but separate schemas and service responsibilities:

- `auth`: Supabase-managed central identity.
- `platform`: private control-plane tables. Never expose via the Supabase Data API.
- `app`: private tenant business tables. No browser grants in the selected API-mediated architecture.
- `storage`: Supabase-managed object metadata, accessed via Storage APIs.
- `public`: legacy tables only until reviewed/migrated; do not assume it is safe or private.

Use one deployment registry row (shared-pool-001). The registry stores logical identifiers and secret references; it does not contain actual database passwords or service-role keys. Create local Supabase environments with Docker for development and tests. Add an isolated hosted staging project before a real multi-tenant rollout; never test migrations against production first.

### 4.3 Future deployment

Retain the original control/identity project. Data-plane pools and dedicated projects use the same versioned `app` schema. The API resolves every request to a deployment ID before obtaining its database and storage adapter. If an enterprise requires independently hosted API/worker processes, route to the enterprise-specific runtime with the same contracts and code; a dedicated database alone is not a fully dedicated application.

### 4.4 Separation of concerns

| Control plane | Data plane |
|---|---|
| Tenant registry, domain ownership, deployment mapping | Business branding, menu, branches |
| Identity mapping, staff memberships, grants | Orders, customer contacts, order tracking |
| Provisioning, plans/entitlements, suspension | Payments, refunds, operational settings |
| Platform audit, usage summaries | Tenant audit, outbox, operational reports |

No SQL foreign key spans two physical databases. Global keys such as tenant ID, actor ID and branch grants must be explicitly mapped and validated. Avoid direct joins between control and data schemas in application features, even when they physically share one database; this is important for later splitting. Reporting across tenants uses purpose-limited aggregate projections, not unrestricted scans of order PII.

### 4.5 Request pipeline

1. Validate ingress, correlation ID and request shape.
2. Resolve domain or selected tenant from registry (no default tenant for an unknown domain).
3. Validate authentication if the route requires it.
4. Authorize role, tenant membership, entitlement, branch scope, resource ownership and tenant status.
5. Resolve deployment and schema compatibility; use trusted secret references.
6. Open a DB transaction with verified tenant context using the runtime role.
7. Execute business logic with parameterized SQL, scoped filters and database constraints.
8. Commit; write side-effect events to outbox inside the transaction.
9. Return a DTO containing only allowed fields.
10. Emit structured telemetry with IDs, but no tokens, secrets or unnecessary personal data.

## 5. Tenancy and deployment model

### 5.1 Terms

- **Tenant:** one restaurant business organization, not an individual branch.
- **Branch:** a physical/virtual location with operating hours, order queue and availability.
- **Deployment:** a data-plane database and storage project; may be shared among tenants or assigned to one.
- **Environment:** dev, staging or production lifecycle. Not synonymous with deployment.
- **Domain:** public hostname bound to a tenant; no implicit relation to infrastructure type.
- **Principal:** a central authenticated identity or purpose-limited system actor.
- **Membership:** a principal's tenant-specific role and branch scope.

Example: Food Web -> tenant UUID T1 -> shared-pool-001 -> branches A and B -> foodweb.example.com and order.foodweb.pk.

### 5.2 Routing model

| Tenant | Domain | Placement |
|---|---|---|
| Food Web | foodweb.example.com | shared-pool-001 |
| Burger House | orders.burgerhouse.pk | shared-pool-001 |
| Future restaurant chain | order.chain.example | dedicated-chain-001 |

A custom domain does not imply a dedicated database. A shared tenant can have many verified domains; a dedicated tenant can use a platform subdomain. Only one active deployment per tenant. Store the active deployment reference and monotonically increasing routing revision in the central registry. Keep deployment history for migration, recovery and audits. The registry is the authoritative routing source; local tenant records are stable copies used for FK integrity, not another assignment source.

### 5.3 Tenant context interface

```ts
type DeploymentKind = 'shared' | 'dedicated';
type TenantStatus = 'requested' | 'approved' | 'provisioning'
  | 'provisioning_failed' | 'onboarding' | 'active'
  | 'suspended' | 'migrating' | 'archived';

interface TenantContext {
  tenantId: string;
  slug: string;
  tenantStatus: TenantStatus;
  deploymentId: string;
  deploymentKind: DeploymentKind;
  routingRevision: number;
  actorId: string | null;
  permissions: ReadonlySet<string>;
  allowedBranchIds: readonly string[] | 'all';
  entitlements: Readonly<Record<string, boolean | number>>;
}
```

Use a request-scoped context (explicit method arguments or carefully tested AsyncLocalStorage). Never mutate a global Supabase/ORM client to change tenant credentials. Pool DB clients by deployment ID + DB role with bounded connections, idle eviction and rotation. A stale registry mapping must not quietly trigger writes to the wrong project.

### 5.4 Isolation invariants

1. Every tenant-owned table has a non-null `tenant_id` for the complete lifetime of the row.
2. Every tenant-to-tenant relationship uses a composite FK including `tenant_id`.
3. Every DB transaction uses verified tenant context; RLS fails closed on missing context.
4. The runtime DB role is not the owner, superuser, migration role or BYPASSRLS role.
5. Membership and branch authorization are checked before invoking the repository.
6. Storage object paths include tenant ID; object reference must be verified by API.
7. Cache keys include tenant ID, deployment/routing revision, and every relevant branch/locale/visibility dimension.
8. Async jobs include tenant ID, scoped resource ID, deployment revision and idempotency key; routing is checked again at execution.
9. Domain host resolution is not authorization; a user must be permitted within the resolved tenant.
10. Cross-tenant platform activity uses explicitly authorized control-plane APIs and supports audit trails, not arbitrary tenant queries.

## 6. Identity, permissions and security boundary

### 6.1 Central identity

Use Supabase Auth from the initial control/identity project. One email/account may belong to multiple businesses. Do not create separate credentials per restaurant or assume a token from project A can be verified by project B.

- Map verified issuer + subject to an internal stable UUID (`platform.identities.id`); never use email as a durable user key.
- Validate JWT signature, expected issuer, audience, expiration and relevant token type. Use the official SDK or a vetted verifier and trusted JWKS for asymmetric signing; follow the provider-specific verification workflow for legacy symmetric signing. Do not accept token claims merely because they can be decoded.
- The API reads current membership, role and branch scope from the control plane; token claims are not the sole source of tenant permissions or suspension state.
- Authenticated staff access through `admin.example.com`; platform admins use `platform.example.com` with separate application permissions, not a shared unrestricted admin flag.
- Guest checkout is unauthenticated and uses a deliberately limited API. Restaurant customers need not be staff Auth users. Add optional centralized customer accounts later.
- Sessions: use official Supabase SSR session pattern, secure host-only cookies where session storage permits, HTTPS, short-lived access tokens, refresh handling, CSRF defenses for cookie-authenticated writes, and exact Origin allowlists. For bearer-token API requests, transmit only over HTTPS; never log tokens or persist them in URLs.
- Require MFA for platform administrators and sensitive tenant-owner actions before broad commercial rollout. Enforce reauthentication/approval for destructive actions, domain changes and placement migrations.
- Account invitation links should terminate on an allowlisted canonical admin host; never redirect to user-supplied arbitrary URLs.

### 6.2 Roles and capabilities

| Principal | Example permissions | Scope |
|---|---|---|
| Platform owner | tenant.approve, deployment.manage, plan.manage, support.grant | Platform |
| Platform support | tenant.view_metadata, support.read (if granted) | Explicit tenant/time-bound |
| Business owner | business.manage, staff.manage, menu.manage, order.manage, report.view | All business branches |
| Business admin | branding.manage, menu.manage, order.manage, report.view | Assigned business/branches |
| Branch manager | branch.manage, order.manage, report.view | Assigned branches |
| Cashier | order.create, order.read, order.accept, cash.record | Assigned branch |
| Kitchen staff | order.read, order.prepare, order.ready | Assigned branch |
| Customer / guest | catalog.read, checkout.create, order.track | Published catalog, own capability |
| Worker | Purpose-specific system permission | Job tenant + operation |

Use stable permission slugs, a server-side role-to-permission mapping, and explicit membership status. MVP roles can be fixed in code, with database-backed memberships. Later add custom roles. Permission checks must be on the backend; frontend navigation is only a UX convenience.

Do not allow a restaurant administrator to grant platform privileges or assign permissions beyond their own authority. Prevent deleting/deactivating the last active tenant owner; require explicit ownership transfer. Recheck membership for sensitive operations. Membership revocation, role changes, suspension and domain changes invalidate caches immediately or use a deliberately short bounded TTL.

### 6.3 Context-specific access rules

| Route family | Access rule |
|---|---|
| Public storefront/menu | Active, published tenant, verified host; explicit published DTO only |
| Guest checkout | Active tenant, enabled checkout, valid branch/menu, rate limit, server-calculated quote |
| Public tracking | High-entropy capability bound to exactly one order; no PII beyond what's needed |
| Tenant admin | Auth + active membership + capability + branch scope |
| Platform admin | Auth + platform role + MFA/sensitive action checks; separate routes |
| Provisioning/webhooks | Service identity or cryptographic provider verification; never browser-callable privileged operation |

Support access should default to no access to customer-level tenant records. For troubleshooting, require explicit reason, time-limited grant, scoped permissions, audited actor identity, and visible support session state; do not impersonate users invisibly.

### 6.4 Security guardrails

- Separate migration/owner credentials, control-plane runtime, business runtime, and provisioning credentials. Store them outside source code and client bundles.
- Never use the Supabase secret/service-role key in a client. It bypasses native RLS; only server-side narrowly scoped Storage/admin actions should use it when required.
- Use API-mediated authorization and database RLS as independent layers. Tenant context GUCs (section 10) protect against accidental missing filters, but trusted server code can set them; they are not a substitute for preventing SQL injection or protecting runtime credentials.
- Revoke browser API access to private schemas; review legacy grants and Data API exposure even when RLS is enabled.
- Validate payloads, limit body sizes, parameterize queries, use precise API DTO allowlists, rate-limit auth/checkout/tracking and reject arbitrary host headers.
- No cross-tenant PII in logs, error messages, analytics, caching or notifications. Encrypt transport, use managed encryption at rest and provider secrets. Never store card data.
- Add configurable retention, deletion/export procedures, access logs, data minimization and a privacy policy. Local legal/payment/tax requirements require independent validation before launch.

## 7. Domain routing and white-label storefront

### 7.1 Hostnames

Replace all example domains with the product's registered domain. Assume:

- `example.com` — marketing and onboarding request.
- `platform.example.com` — super admin.
- `admin.example.com` — restaurant admin; tenant chooser after login.
- `api.example.com` — server API.
- `*.example.com` — tenant storefronts, e.g. `foodweb.example.com`.
- `order.foodweb.pk` — optional customer-owned custom domain.

Reserve names such as www, api, admin, platform, auth, assets, mail, status, support, staging, localhost, and all operational hostnames. Use lowercase ASCII slugs, enforce a maximum length and allowed pattern, and require uniqueness. Do not recycle a suspended/deleted tenant's subdomain automatically; maintain a tombstone/retention policy.

### 7.2 Domain registration

1. Immediately assign a unique platform subdomain when the tenant is created. DNS wildcard and certificates must already be configured.
2. Restaurant submits a desired custom hostname and confirms ownership.
3. Normalize host (lowercase, IDNA ASCII if support is required, strip terminal dot and valid port; reject credentials, path, query, IP literals and malformed labels). Reject reserved and duplicate names.
4. Create local `tenant_domains` record as pending; call the frontend provider's domain registration API or perform manual setup.
5. Give the restaurant the exact provider-generated DNS verification and routing records. Do not use one generic CNAME target for every provider.
6. Poll/check verification, routing and TLS readiness. A CNAME alone is not sufficient proof of ownership. Confirm current verification when moving/rebinding.
7. Only activate once verified and serving HTTPS; optionally choose a canonical domain and 308 redirect additional active domains to a registry-controlled URL.
8. On suspension, serve a branded unavailable state without cross-tenant fallback; on removal, revoke routing and invalidate caches, remove provider binding and prevent dangling domain takeover.

Apex domains may require provider-specific A/ALIAS/ANAME records. Vercel wildcard domain verification/certificates require following its nameserver instructions; test DNS design with your chosen host. A restaurant storefront domain is configured at the frontend host, not by assigning a separate Supabase API custom domain.

### 7.3 Resolution

```mermaid
sequenceDiagram
  participant C as Customer
  participant E as Next.js edge/server
  participant A as Trusted API
  participant R as Private registry
  participant D as Resolved data plane
  C->>E: GET https://order.foodweb.pk/menu
  E->>E: Normalize trusted hostname
  E->>A: Resolve registered hostname
  A->>R: Lookup active verified domain
  R-->>A: tenantId + deploymentId + revision
  A->>D: Tenant-scoped query
  D-->>A: Published branding/menu DTO
  A-->>E: Public response (no credentials)
  E-->>C: Branded storefront
```

Use Next.js edge routing (Proxy/Middleware depending on selected version) for lightweight routing, but make the registry and API authoritative. An internal route such as `/_sites/[tenantSlug]/...` can aid rendering/cache segmentation; prevent public bypass of hostname resolution. Reject lookups for unknown/non-active hosts. Host headers from untrusted proxies are spoofable: trust forwarded headers only from configured ingress, validate against registry, and bind canonical hostname to server-issued tenant context. Customer-supplied tenant/deployment header values cannot authorize anything.

Public API calls should either go through a same-origin Next.js BFF (recommended for custom domains) with protected service-to-service credentials and verified tenant binding, or use validated direct-origin requests with careful CORS. BFF credentials do not replace authorization; distinguish internal traffic from public requests. Tenant admin route tenant ID is a requested selection, never an authority to bypass membership.

Do not send database connection strings, service-role keys or internal deployment metadata to the frontend. Cache rendered public pages by verified hostname/tenant ID, domain revision, published menu/brand revision and branch. Disable caching for personalized checkout, tracking and staff data (private/no-store). Invalidate published menu/brand/domain cache on change. Never use a shared cache entry keyed only by pathname like /menu.

### 7.4 Theme and publication data

```json
{
  "schemaVersion": 1,
  "brandName": "Food Web",
  "tagline": "Get trapped in a web of flavours",
  "logoAssetId": "00000000-0000-4000-8000-000000000001",
  "theme": {
    "template": "modern",
    "primaryColor": "#DC2626",
    "secondaryColor": "#171717",
    "backgroundColor": "#FFFFFF",
    "fontFamily": "Inter",
    "radius": "12px"
  },
  "storefront": {
    "showHero": true,
    "showFeaturedItems": true,
    "showCategories": true,
    "enableOnlineOrdering": true
  }
}
```

Validate allowed font, template, radius, colors, text length, logo ownership and contrast. Render via CSS custom properties; do not accept arbitrary CSS, executable scripts, HTML or unrestricted external URLs. Store a draft and published snapshot/revision for branding. Menu items have publish/availability flags; menu publication occurs explicitly via validated admin actions, with cache invalidation and version bump. Public pages never read unpublished draft fields. A preview link requires authenticated membership or a short-lived, scoped preview token and must not be indexed.

## 8. Onboarding and tenant lifecycle

### 8.1 Assisted onboarding flow

| Step | Actor | Result |
|---|---|---|
| Request | Prospective owner | Business name, contact, location, branches, expected volume, desired domain, requested features; protected public form |
| Review | Platform owner | Contact business, clarify requirements, select plan/limits and placement |
| Approve | Platform owner | Tenant UUID/slug reserved, subscription record, deployment selection and provisioning job |
| Provision | Worker / operator | Validate deployment; create local tenant row, default branch, settings, theme draft |
| Invite | Platform owner/worker | Central Auth invite + pending membership/invitation tied to intended identity/email |
| Setup | Restaurant owner | Profile/branding, first branch, hours, currency/time zone, menu, taxes/fees, order methods |
| Preview / test | Restaurant owner | Storefront preview and test checkout; checklist completed |
| Publish | Restaurant owner with permission | Public storefront enabled; tenant active, domains active and verified |

Use an invitation record containing hashed random token, intended email/identity, role, expiry, one-time use timestamp and inviter. Consume only after matching authenticated user verifies intended email/account; do not trust the email passed in the redeem request. Never email reusable DB credentials. Store staff invitation events in audit logs.

### 8.2 Lifecycle state machine

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> approved
  approved --> provisioning
  provisioning --> provisioning_failed
  provisioning_failed --> provisioning
  provisioning --> onboarding
  onboarding --> active
  active --> suspended
  suspended --> active
  active --> migrating
  suspended --> migrating
  migrating --> active
  migrating --> suspended
  onboarding --> archived
  suspended --> archived
  archived --> [*]
```

`requested` belongs to the onboarding request in the MVP; the tenant record is created at approval. Requests can also be rejected or withdrawn, with reason and no active tenant. Tenant state is separate from request state, provisioning job state, domain state and subscription state. Enforce allowed transitions in one service, using version/row locking and audit records.

- **onboarding:** staff may edit; no public checkout until publish.
- **active:** subject to subscription/feature settings, accept new orders.
- **suspended:** deny new orders; explicitly allow authorized fulfillment of existing orders and export access if business policy permits. Do not silently delete data.
- **migrating:** maintenance window; freeze mutation routes and workers; report appropriate service-unavailable response. Return to previous allowed status if rollback is needed.
- **archived:** no operational access; retention/deletion and legal obligations handled separately.

### 8.3 Onboarding checklist

- [ ] Business display name, slug, logo, contact and color.
- [ ] Currency, business time zone, tax/price display mode reviewed.
- [ ] Default branch, address, opening hours and fulfillment methods.
- [ ] At least one published category and available item with valid price.
- [ ] Accepted payment methods and delivery fee policy.
- [ ] Verified platform subdomain and optional custom domain.
- [ ] Owner account and staff role tests.
- [ ] Storefront preview, mobile accessibility, test checkout and order workflow.
- [ ] Owner explicitly publishes and agrees to applicable terms.

Each step may be saved as draft. Depend on validated current data rather than only a checkbox. Publishing must be idempotent and fail if prerequisites or placement are invalid.

## 9. Logical data model and ERD

### 9.1 Control-plane tables

All timestamps use timestamptz; IDs are UUIDs unless stated; add created_at/updated_at and actor IDs where appropriate. Central identity rows reference verified subjects, not passwords.

| Table | Important fields and constraints |
|---|---|
| `identities` | id, auth_issuer, auth_subject, status; unique(issuer, subject) |
| `platform_memberships` | identity_id PK/FK, role, status |
| `onboarding_requests` | id, business_name, contact, desired_domain, expected_volume, notes, status, reviewed_by; request state independent |
| `deployments` | id, name, kind, environment, project_ref unique per env, region, db_secret_ref, storage_secret_ref, schema_version, status, capacity metadata |
| `tenants` | id, name, slug unique, deployment_id FK, routing_revision, status, home_region, created_by |
| `tenant_domains` | id, tenant_id FK, hostname normalized and globally unique, type, provider_ref, verification_state, tls_ready, is_primary, verified_at; one active primary per tenant |
| `tenant_memberships` | tenant_id + identity_id PK, role, scope all/assigned, status, version |
| `membership_branch_grants` | tenant_id + identity_id + branch_id PK, membership composite FK; branch_id refers to external data plane and is validated by API |
| `invitations` | id, tenant_id, intended_email, target_role, token_hash unique, expires_at, redeemed_at, inviter; no plaintext token |
| `plans` | id, code unique, name, active |
| `features` | key PK, value_type, default_value |
| `plan_features` | plan_id + feature_key PK, typed value |
| `subscriptions` | id, tenant_id, plan_id, status, billing_period, external_refs, limits, current_period_end; one effective subscription |
| `tenant_feature_overrides` | tenant_id + feature_key PK, typed value, expires_at, reason |
| `provisioning_jobs` | id, tenant_id, action, idempotency_key unique, state, step, attempt, next_attempt_at, result_ref, last_error_redacted |
| `deployment_history` | id, tenant_id, previous/next deployment, old/new routing revision, state, actor, timestamps |
| `platform_audit_logs` | actor_id, tenant_id nullable, action, target, result, metadata_redacted, occurred_at, request_id |
| `tenant_usage_daily` | tenant_id + date + metric PK, measured_value |
| Future `support_grants` | tenant_id, support identity_id, scope, reason, approved_by, expires_at, revoked_at |

A dedicated placement reserves one active tenant; enforce in a serialized placement transaction (lock deployment row, check usage) or a dedicated assignment constraint, not only UI. Never allocate tenant onto a non-ready or wrong-environment deployment.

### 9.2 Data-plane tables

Use composite PK `(tenant_id, id)` for tenant-owned entities, with referenced composite unique constraints wherever necessary. Each data-plane deployment includes `app.tenants` locally, seeded with central ID.

| Module | MVP tables / important columns |
|---|---|
| Business | `tenants` (id, created_at), `business_settings` (tenant_id PK, currency, timezone, tax_mode, public_enabled, ordering_enabled, contact), `branches` (tenant_id, id, name, slug, address, active, pickup_enabled, delivery_enabled, min_order_minor, delivery_fee_minor) |
| Hours | `branch_hours` (tenant_id, id, branch_id, weekday, opens_at, closes_at, closes_next_day), `branch_closures` (branch_id, start/end instant, reason); multiple time intervals/day supported |
| Branding | `branding` (tenant_id PK, draft_json, published_json, draft_revision, published_revision, published_at), `media_assets` (tenant_id, id, storage_key, media_type, status, checksum) |
| Catalog | `categories` (id, name, slug, sort_order, published), `menu_items` (id, category_id, name, slug, description, base_price_minor, image_asset_id, published, available, archived_at), `item_variants` (item_id, name, price_delta_minor, enabled), `modifier_groups` (name, min_selections, max_selections), `modifier_options` (group_id, name, price_delta_minor, enabled), `item_modifier_groups` (item_id, group_id, display_order), `branch_item_overrides` (branch_id, item_id, available_override, price_override_minor) |
| Customers | `customers` (id, name, contact details, optional central identity id), `customer_addresses` (customer_id, validated address fields) — optional saved customer profile; guest order contact need not create a permanent profile |
| Orders | `orders` (id, branch_id, order_number, customer_id nullable, fulfillment_type, status, payment_status, currency, subtotal, discount, tax, delivery, total, contact/delivery snapshots, version, created_at), `order_items` (order_id, item_id nullable, variant_id nullable, name/variant/base and final price snapshots, quantity, line_total, notes), `order_item_modifiers` (order_item_id, option_id nullable, name/price snapshots, quantity), `order_status_history` (order_id, from/to status, actor_id, reason, occurred_at) |
| Money | `payments` (order_id, method, amount_minor, status, provider, external_ref), `refunds` later (payment_id, amount_minor, status, reason, external_ref); avoid raw card data |
| Integrity | `idempotency_keys` (tenant_id, scope, key, request_hash, resource_id, response metadata, expiry), `branch_order_counters` (branch_id, next_number), `order_tracking_tokens` (order_id, token_hash, expiry, revoked_at) |
| Operations | `tenant_audit_logs` (actor, action, target, branch, metadata_redacted), `outbox_events` (type, aggregate_id, payload, dedupe_key, state, attempts, available_at, lease_until), `notification_deliveries` (event_id, channel, recipient reference, state, provider reference) |

Future modules: inventory (`ingredients`, `recipes`, `stock_movements`), marketing (`coupons`, `loyalty_transactions`), delivery (`delivery_zones`, `assignments`), POS/dine-in (`tables`, `register_sessions`, `cash_movements`), scheduled orders, and accounting exports. Do not implement all those tables for MVP.

### 9.3 ERD (key relationships)

```mermaid
erDiagram
    DEPLOYMENTS ||--o{ TENANTS : hosts
    TENANTS ||--o{ TENANT_DOMAINS : owns
    TENANTS ||--o{ TENANT_MEMBERSHIPS : has
    IDENTITIES ||--o{ TENANT_MEMBERSHIPS : belongs_via
    TENANT_MEMBERSHIPS ||--o{ BRANCH_GRANTS : scoped_by
    PLANS ||--o{ SUBSCRIPTIONS : defines
    TENANTS ||--o{ SUBSCRIPTIONS : subscribes
    TENANTS ||--o{ PROVISIONING_JOBS : provisions
    TENANTS ||--|| LOCAL_TENANT : maps_logically
    LOCAL_TENANT ||--|| BUSINESS_SETTINGS : configures
    LOCAL_TENANT ||--|| BRANDING : brands
    LOCAL_TENANT ||--o{ BRANCHES : operates
    LOCAL_TENANT ||--o{ CATEGORIES : owns
    LOCAL_TENANT ||--o{ CUSTOMERS : serves
    CATEGORIES ||--o{ MENU_ITEMS : groups
    MENU_ITEMS ||--o{ ITEM_VARIANTS : offers
    MENU_ITEMS ||--o{ ITEM_MODIFIER_GROUPS : configures
    MODIFIER_GROUPS ||--o{ ITEM_MODIFIER_GROUPS : attached_to
    MODIFIER_GROUPS ||--o{ MODIFIER_OPTIONS : contains
    BRANCHES ||--o{ BRANCH_HOURS : schedules
    BRANCHES ||--o{ BRANCH_ITEM_OVERRIDES : customizes
    MENU_ITEMS ||--o{ BRANCH_ITEM_OVERRIDES : overridden
    BRANCHES ||--o{ ORDERS : receives
    CUSTOMERS o|--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    ORDER_ITEMS ||--o{ ORDER_ITEM_MODIFIERS : customizes
    ORDERS ||--o{ ORDER_STATUS_HISTORY : transitions
    ORDERS ||--o{ PAYMENTS : settles
    ORDERS ||--o{ ORDER_TRACKING_TOKENS : tracks
    PAYMENTS ||--o{ REFUNDS : reverses
```

The TENANTS -> LOCAL_TENANT and branch grant mappings are logical references across deployment boundaries, not physical FKs. All relationships between local business tables include tenant ID. An order's optional menu references may become null through an explicit archival process; historical snapshots remain immutable. Prefer soft-archiving menus over cascading deletes.

## 10. Database schema and isolation implementation

### 10.1 SQL conventions

- Use SQL migrations checked into Git, snake_case, explicit schemas and parameterized queries.
- Use UUID for opaque internal identifiers. Human-readable order number is separate and unique per tenant/branch, generated server-side.
- All sets of IDs that belong to the same business reference the tenant ID via composite FKs.
- Use integer minor units (bigint) for money with validated maximum bounds; return decimal string or safe bounded integer consistently. Never serialize an unbounded JS BigInt directly to JSON.
- Use check constraints for valid status, positive quantities, non-negative amounts and invariant totals.
- Add indexes starting with tenant_id for normal tenant queries, e.g. orders(tenant_id, branch_id, created_at DESC). Add status indexes based on actual plans, not just every column.
- NOT NULL unless there is a meaningful absence. Use explicit FK deletion policy; no uncontrolled delete cascades on historical order/payment data.
- Keep migration role, runtime role, and platform role separate. Create login secrets outside migration files and verify privileges in test environments. The examples below are a **starter excerpt**, not every migration. Generate the remaining tables from section 9 and test them.

### 10.2 Example control-plane migration excerpt

```sql
CREATE SCHEMA IF NOT EXISTS platform;
REVOKE ALL ON SCHEMA platform FROM PUBLIC, anon, authenticated;

CREATE TABLE platform.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_issuer text NOT NULL,
  auth_subject text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (auth_issuer, auth_subject)
);

CREATE TABLE platform.deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('shared','dedicated')),
  environment text NOT NULL CHECK (environment IN ('development','staging','production')),
  project_ref text NOT NULL UNIQUE,
  region text NOT NULL,
  db_secret_ref text NOT NULL,
  storage_secret_ref text NOT NULL,
  schema_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('provisioning','ready','draining','unavailable','retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  deployment_id uuid NOT NULL REFERENCES platform.deployments(id),
  routing_revision bigint NOT NULL DEFAULT 1 CHECK (routing_revision > 0),
  status text NOT NULL CHECK (status IN
    ('approved','provisioning','provisioning_failed','onboarding','active','suspended','migrating','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform.tenant_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  hostname text NOT NULL UNIQUE CHECK (hostname = lower(hostname)),
  type text NOT NULL CHECK (type IN ('platform_subdomain','custom')),
  provider_ref text,
  status text NOT NULL CHECK (status IN ('pending','verified','active','failed','disabled')),
  tls_ready boolean NOT NULL DEFAULT false,
  is_primary boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR (tls_ready AND verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX tenant_one_active_primary_domain
  ON platform.tenant_domains(tenant_id)
  WHERE is_primary AND status = 'active';

CREATE TABLE platform.tenant_memberships (
  tenant_id uuid NOT NULL REFERENCES platform.tenants(id),
  identity_id uuid NOT NULL REFERENCES platform.identities(id),
  role text NOT NULL CHECK (role IN
    ('owner','admin','branch_manager','cashier','kitchen','inventory_manager')),
  scope text NOT NULL CHECK (scope IN ('all','assigned')),
  status text NOT NULL CHECK (status IN ('invited','active','disabled')),
  version bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, identity_id)
);
CREATE INDEX membership_by_identity ON platform.tenant_memberships(identity_id, status);
CREATE TABLE platform.membership_branch_grants (
  tenant_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, identity_id, branch_id),
  FOREIGN KEY (tenant_id, identity_id)
    REFERENCES platform.tenant_memberships(tenant_id, identity_id)
);
```

Add other control-plane tables by migration. Grant only required privileges to the specific control-plane runtime role. Never grant that role access to business tables or give the business runtime direct access to the registry. Permission helpers for super-admin and support are enforced in the API; control-plane credentials are not sent to tenants. Add default privileges for each actual migration/object creator and test them; simply revoking schema usage does not fix historical exposed tables elsewhere.

### 10.3 Example data-plane migration excerpt

Run the same `app` migrations on every shared and dedicated deployment, including the initial project. The app tenant UUID is inserted during provisioning using the registry ID, not generated independently.

```sql
CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated;

CREATE TABLE app.tenants (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.branches (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  pickup_enabled boolean NOT NULL DEFAULT true,
  delivery_enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE app.categories (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE app.menu_items (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  base_price_minor bigint NOT NULL CHECK (base_price_minor >= 0),
  published boolean NOT NULL DEFAULT false,
  available boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, slug),
  FOREIGN KEY (tenant_id, category_id) REFERENCES app.categories(tenant_id, id)
);

CREATE TABLE app.orders (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL,
  order_number bigint NOT NULL CHECK (order_number > 0),
  fulfillment_type text NOT NULL CHECK (fulfillment_type IN ('pickup','delivery')),
  status text NOT NULL CHECK (status IN
    ('placed','accepted','preparing','ready','out_for_delivery','completed','rejected','cancelled')),
  payment_status text NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid','pending','paid','partially_refunded','refunded','failed')),
  currency char(3) NOT NULL,
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_minor bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  delivery_minor bigint NOT NULL DEFAULT 0 CHECK (delivery_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  customer_snapshot jsonb NOT NULL,
  fulfillment_snapshot jsonb NOT NULL DEFAULT '{}',
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, branch_id, order_number),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES app.branches(tenant_id, id),
  CHECK (discount_minor <= subtotal_minor),
  CHECK (total_minor = subtotal_minor - discount_minor + tax_minor + delivery_minor)
);
CREATE INDEX orders_branch_recent ON app.orders(tenant_id, branch_id, created_at DESC, id);
CREATE INDEX orders_branch_queue ON app.orders(tenant_id, branch_id, status, created_at DESC);

CREATE TABLE app.order_items (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  menu_item_id uuid,
  name_snapshot text NOT NULL,
  variant_snapshot text,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor bigint NOT NULL CHECK (line_total_minor >= 0),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES app.orders(tenant_id, id),
  FOREIGN KEY (tenant_id, menu_item_id) REFERENCES app.menu_items(tenant_id, id),
  CHECK (line_total_minor = quantity * unit_price_minor)
);
CREATE INDEX order_items_by_order ON app.order_items(tenant_id, order_id);
```

The order subtotal must match the sum of item lines; enforce in the checkout service transaction and optionally a deferrable integrity mechanism, not a cross-row CHECK. Take the pricing snapshot after applying validated modifiers/variants. Define whether price deltas can be negative, with final unit price non-negative and configured maximum. Protect payment/order state transitions using server-side operations, not unrestricted update DTOs. Add the remaining tables and policies before enabling their APIs.

### 10.4 Tenant RLS pattern (API-mediated)

Create a non-owner non-superuser `restaurant_runtime` login or group role with no BYPASSRLS, and grant only needed DB/schema/table permissions through the managed provisioning process. The role shown below must already exist. Migration credentials own the tables, never run normal traffic. If the runtime login inherits group memberships, audit those memberships to ensure they cannot SET ROLE into privileged users.

```sql
CREATE OR REPLACE FUNCTION app.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION app.current_tenant_id() FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO restaurant_runtime;
GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO restaurant_runtime;

-- Ordinary tenant-owned table (repeat for every applicable table).
ALTER TABLE app.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.menu_items FORCE ROW LEVEL SECURITY;
CREATE POLICY menu_items_tenant_scope ON app.menu_items
  FOR ALL TO restaurant_runtime
  USING (tenant_id = app.current_tenant_id())
  WITH CHECK (tenant_id = app.current_tenant_id());
GRANT SELECT, INSERT, UPDATE ON app.menu_items TO restaurant_runtime;

-- The local tenant record is special: its tenant key is id.
ALTER TABLE app.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON app.tenants
  FOR SELECT TO restaurant_runtime
  USING (id = app.current_tenant_id());
GRANT SELECT ON app.tenants TO restaurant_runtime;
```

Create equivalent policies for branches, categories, order items, orders, storage references, audit, job/outbox and **every tenant-owned table**; default deny until enabled and granted. Use appropriately narrow grants/policies by purpose: orders/history should not be hard-deletable by the runtime, and audit/event inserts should not permit routine update/delete. Provisioning/maintenance and outbox dispatch require separately designed roles and policies; do not grant a broad bypass to the main API. Verify managed Supabase PostgreSQL role/connection provisioning and privileges with a test project before production. For local/bootstrap inserts to app.tenants, use a tightly scoped provisioning role or migration process, not an ordinary request role.

The RLS condition is tenant isolation only. APIs must enforce read/write role, branch and field-level restrictions, including public vs staff views and tracking ownership. Do not let users submit SQL, invoke arbitrary DB functions or choose database credentials.

### 10.5 Tenant transaction factory

Illustrative TypeScript using node-postgres. Resolve membership/tenant state and placement before calling this method.

```ts
import type { Pool, PoolClient } from 'pg';

async function tenantTransaction<T>(
  pool: Pool,
  ctx: TenantContext,
  run: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  let destroy = false;
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.tenantId]);
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try { await db.query('ROLLBACK'); }
    catch { destroy = true; }
    throw error;
  } finally {
    db.release(destroy);
  }
}
```

Context is transaction-local (third argument true). Never use unscoped queries on pool directly, session-level tenant setting or background queries through another connection within a transaction. Apply context to **every** transaction, including reads. Use parameterized SQL and explicit schema names. Add statement/lock timeouts and controlled connection limits. Supabase's shared transaction pooler has restrictions on named prepared statements and session-level state; use an appropriate connection mode and test the chosen driver. Direct/session pooled connections may be preferable for a long-running API and migrations; transaction pooler is suitable for stateless workloads that obey its limitations.

```ts
async function listMenu(ctx: TenantContext, pool: Pool) {
  return tenantTransaction(pool, ctx, async (db) => {
    const result = await db.query(
      `SELECT id, name, base_price_minor
       FROM app.menu_items
       WHERE tenant_id = $1 AND archived_at IS NULL
       ORDER BY name, id`,
      [ctx.tenantId],
    );
    return result.rows;
  });
}
```

Keep the explicit tenant filter even with RLS for clarity and indexing. This is tenant admin access only; public catalog separately filters published active category/items, branch availability and fields. A UUID in a route parameter is not a security barrier.

### 10.6 Database safety tests

Require integration tests using actual runtime roles, not postgres owner:

- A inserts an item under B; write policy rejects.
- A reads B's item by exact UUID; empty result / API 404.
- A creates an item linked to category from B; composite FK rejects.
- Context missing => no rows visible and writes rejected; invalid context => error.
- Transaction A commits; next request B on same pooled connection sees only B; rollback/error paths are covered.
- Runtime cannot read control-plane tables, assume migration role or bypass RLS.
- Branch-restricted staff cannot access another branch even in same tenant; omitted scope fails closed at API.
- An unprivileged Supabase Data API token cannot query private app/platform schemas.
- A new migration introducing tenant-owned table without expected RLS/grants/index checks fails CI.

## 11. Business workflows and integrity

### 11.1 Catalog and menu management

- Owner/authorized admin creates categories and products, images, price, description, availability, variants (e.g. small/large), and modifier groups (e.g. sauces, extras).
- A variant changes base price; modifier options add a price delta. Validate selected variant belongs to item, group is assigned to item, selected options belong to group, quantities/max/min rules, enabled state and branch availability.
- Effective item availability: branch is active AND category published AND item published/not archived AND item available AND branch override is not disabled. A branch override cannot revive globally disabled/unpublished items.
- Effective price = valid branch override or base item price, then variant delta and modifier deltas. Server owns price computation. Define modifier quantity behavior and max selection (total selected quantities) consistently.
- Menu changes affect future orders only; existing order item names, prices and modifiers remain unchanged.
- Catalog public DTO contains item IDs and user-visible fields only. Drafts, costs, internal notes and staff-only settings never leak.

### 11.2 Hours and ordering

Use the tenant/branch IANA timezone (initial Food Web: Asia/Karachi, confirm during setup), not the browser clock or a fixed UTC offset. Store UTC order/event timestamps. Represent local weekly hours as weekday and local time, support overnight and exceptions/closures. Determine if checkout is allowed at server-side submission. Validate branch's enabled fulfillment method and delivery area. Define an optional `ordering_paused` state distinct from opening hours. MVP does not accept scheduled orders outside current operating hours; add scheduling later with explicit slots/cutoffs. A menu can still be browsed when closed.

### 11.3 Order state machine

```mermaid
stateDiagram-v2
  [*] --> placed
  placed --> accepted
  placed --> rejected
  placed --> cancelled
  accepted --> preparing
  accepted --> cancelled
  preparing --> ready
  preparing --> cancelled
  ready --> completed: pickup
  ready --> out_for_delivery: delivery
  ready --> cancelled
  out_for_delivery --> completed
  completed --> [*]
  rejected --> [*]
  cancelled --> [*]
```

Payment state is independent of fulfillment state. A cancellation does not automatically prove a refund; cancellation with captured payment creates a refund workflow and its own status. Keep actor/time/reason in the append-only history. Enforce transitions centrally, including fulfillment type and permission. Require reason for reject/cancel; log operations that override business policy. If a restaurant has received payment, cancellation must never silently discard the financial obligation.

### 11.4 Checkout and idempotency

```mermaid
sequenceDiagram
  participant U as Guest
  participant F as Storefront/BFF
  participant A as API
  participant D as Tenant DB
  participant W as Worker
  U->>F: Submit cart + customer/fulfillment
  F->>A: POST orders + Idempotency-Key
  A->>A: Resolve tenant, validate inputs, rate limit
  A->>D: BEGIN; tenant context; acquire idempotency key
  A->>D: Validate branch, stock/availability, menu revision and pricing
  A->>D: Allocate branch order number
  A->>D: Insert order, items, history, tracking, outbox
  A->>D: Save idempotency response; COMMIT
  D-->>A: Committed order
  A-->>F: 201 order receipt + tracking capability
  W->>D: Claim committed outbox event
  W->>W: Deliver staff/customer notification
  F-->>U: Confirmation / tracking screen
```

1. Client sends IDs, quantities, delivery/pickup, contact details, optional observed quote/revision, and idempotency key. No authoritative prices from client.
2. Validate payload, tenant status, branch scope, fulfillment hours, contact/addresses, max quantities, menu revision and availability.
3. Begin tenant transaction. Serialize first use of a `(tenant_id, scope, key)` idempotency row (unique constraint plus INSERT ON CONFLICT and lock/re-read). Hash a normalized request body, including tenant and checkout scope. Same key/different request => 409; same completed request => return stored response. A failed transaction must not leave a fake successful idempotency row.
4. Read consistent catalog state, using appropriate locks or transaction isolation plus retry for concurrent availability/price edits. If submitted quote no longer matches, respond with 409 `QUOTE_CHANGED` containing updated valid quote; require user confirmation, do not silently change a payable amount.
5. Compute all amounts in minor units, with explicit rounding strategy, tax and fee mode. Validate per-item and order maximums; if taxes and discounts are enabled, apply one documented rounding rule and test rounding, zero amounts and high values. The DDL total example assumes tax-exclusive prices; if business requires inclusive tax, adjust model/calculation via ADR and tests before enabling it.
6. Atomically increment the per-branch counter (e.g. row update returning new number) and create order, order items, modifier snapshots, initial history, payment record for applicable method, tracking token hash and outbox rows.
7. Store idempotency response metadata and commit **before** notifications or external calls. Return existing receipt on retry. Keep keys for a documented window (proposed 48h, confirm business/support requirements); expired keys must not cause a retry to unknowingly place a duplicate. Maintain durable order/client-request association if longer dedupe is required.
8. Protect tracking capability: generate high-entropy random token, persist hash, scope to tenant/order and expiry. For exact idempotent replay of a receipt, keep an encrypted recoverable response/capability only as long as needed, or return an appropriately authenticated continuation. Never log tracking tokens or embed them in analytics; set Referrer-Policy no-referrer and no-store for tracking pages, redact URI logs and avoid third-party scripts on capability pages.

Example pricing (PKR amounts represented as minor units; display in rupees):

| Component | Calculation | Minor units |
|---|---:|---:|
| 2 burgers | 2 × 35,000 | 70,000 |
| Each burger extra sauce | 2 × 2,000 | 4,000 |
| 1 fries | 1 × 15,000 | 15,000 |
| Subtotal | Sum of lines | 89,000 |
| Discount | Example only | -5,000 |
| Delivery | Flat fee | +8,000 |
| Tax | Example zero | +0 |
| Total | 89,000 - 5,000 + 8,000 | 92,000 (PKR 920) |

The tax treatment, currency minor units, accepted payment methods, receipts and charges must be configured correctly for each jurisdiction. This is a demonstration, not tax or financial advice.

### 11.5 Concurrency and status updates

Use optimistic version for a staff update (body expectedVersion or If-Match).

```sql
UPDATE app.orders
SET status = $3, version = version + 1, updated_at = now()
WHERE tenant_id = $1 AND id = $2 AND version = $4
RETURNING id, status, version;
```

Fetch and lock/validate current state, role, branch and transition before updating. Zero updated rows => 404 if not accessible, otherwise 409 conflict for stale version. Append history and outbox in the same transaction. Retry only safe transient failures, never blindly replay a non-idempotent action.

### 11.6 Payments

MVP: cash on pickup/delivery or explicit manual payment confirmation by authorized staff. Status `paid` is recorded only when staff verifies receipt; distinguish pending/unpaid. Capture who recorded it and when. Reports must distinguish gross placed orders, completed sales, collected payments and refunds. Sum money within a single currency.

Future gateway flow:

- Each restaurant has its own merchant account or compliant platform marketplace/connect model; choose provider based on country and commercial arrangement. Platform SaaS subscription and restaurant customer payments are distinct flows.
- Create payment intent server-side from immutable order total and tenant-specific merchant config; use tokenized hosted payment form.
- Verify webhook signature with raw body, validate gateway account and payment/order references against resolved tenant, dedupe provider event ID, handle out-of-order events, reconcile status and amount/currency; do not trust success redirect.
- External calls occur after durable intent creation, with provider idempotency keys and scheduled reconciliation. Store no card PAN/CVV. Refunds are independently idempotent and cannot exceed settled refundable amount.
- Do not hold DB locks across slow provider calls. Use compensating actions for partial failures (saga/outbox).

### 11.7 Basic reporting

Restaurant dashboard: orders by status/branch/date, completed sales, collected money, average completed order value and popular items from immutable snapshots. Use tenant-local business date boundaries converted to UTC, scoped branch filter, pagination/export permissions, and currency-specific sums. Clearly show which statuses/counts contribute. No cross-tenant customer list. Ingredient or profit reporting requires costs/expenses and should not be inferred from revenue alone.

## 12. HTTP API contracts

### 12.1 Conventions

- Base path `/v1`; JSON, UTF-8, HTTPS.
- Authenticated calls: central access token (or server-side validated session through BFF). Platform and tenant route families separated.
- Tenant admin uses URL tenant ID; branch ID optional only when operation is truly business-wide. Validate requested scope against membership. Public resolves verified hostname through trusted ingress/BFF rather than trusting arbitrary X-Tenant-Id.
- Use explicit request/response DTOs with strict validation and field-level allowlists. Reject unrecognized privileged fields.
- Use UUIDs and stable enums; serialize timestamps ISO 8601 UTC. Money example uses safe integer minor units with an explicit validated bound; choose decimal strings if values may exceed JS safe integers.
- Cursor pagination: `limit` default 25 max 100, opaque cursor encodes validated sort key and ID. Scope cursor to tenant/query; deterministic order with ID tiebreaker.
- Create requests that affect orders, payments, provisioning require `Idempotency-Key`. Status-sensitive update uses `expectedVersion` or `If-Match`.
- Response: resource DTO or list `{ data, nextCursor }`. Use 201 for created, 202 for accepted async job, 204 for no content.
- Error DTO:

```json
{
  "error": {
    "code": "ORDER_VERSION_CONFLICT",
    "message": "This order has changed. Refresh and try again.",
    "requestId": "req_123",
    "details": {}
  }
}
```

401 invalid auth, 403 insufficient permissions, 404 inaccessible/nonexistent resource (avoid exposing other tenant existence), 409 state/version/price/idempotency conflict, 422 semantic validation, 429 rate limit, 503 maintenance/unavailable. Never expose SQL, project credentials, platform internals or other tenants.

### 12.2 Public / onboarding API

| Method | Path | Contract / acceptance |
|---|---|---|
| POST | /v1/onboarding-requests | Validate business/contact/requirements, anti-spam and dedupe; 201 request reference (not tenant visibility) |
| GET | /v1/storefront | Verified host; returns published branding, branch summaries, currency, operational flags |
| GET | /v1/menu?branchId=... | Verified host; active/published catalog and effective branch availability/prices, revision |
| POST | /v1/checkout/quote | Cart/branch/method, returns validated amount breakdown and quote revision/fingerprint |
| POST | /v1/orders | Validated guest checkout; required idempotency key, order confirmation |
| GET | /v1/orders/track | Tracking capability in purpose-limited header (prefer) or secure route; returns minimal status and timeline, no-store |

Public menu examples use IDs linked to the tenant. An invalid supplied branch ID returns 404, never a fallback to another branch. If desired restaurant supports only one branch, the UI preselects it.

**POST /v1/orders request (public, example)**

```json
{
  "branchId": "11111111-1111-4111-8111-111111111111",
  "fulfillmentType": "pickup",
  "customer": {
    "name": "Customer",
    "phone": "+923001234567"
  },
  "paymentMethod": "cash",
  "quoteRevision": "q_opaque_server_generated",
  "items": [
    {
      "menuItemId": "22222222-2222-4222-8222-222222222222",
      "variantId": null,
      "quantity": 2,
      "modifiers": [
        {
          "optionId": "33333333-3333-4333-8333-333333333333",
          "quantity": 1
        }
      ],
      "notes": "No pickles"
    }
  ]
}
```

For delivery, add validated `deliveryAddress` (address/contact fields appropriate to locality). Do not accept tenant IDs, status, totals, discount overrides or payment settlement in request.

**201 response**

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "orderNumber": 105,
  "status": "placed",
  "paymentStatus": "unpaid",
  "currency": "PKR",
  "subtotalMinor": 74000,
  "discountMinor": 0,
  "taxMinor": 0,
  "deliveryMinor": 0,
  "totalMinor": 74000,
  "trackingToken": "<opaque-high-entropy-capability>"
}
```

### 12.3 Tenant admin API

Prefix: `/v1/tenants/{tenantId}`. All calls require verified tenant membership and capabilities; all resource IDs scoped to tenant and branch.

| Method | Relative path | Permission / intent |
|---|---|---|
| GET | /me | Current tenant capabilities, branch grants, entitlements |
| GET/PATCH | /settings | business.read/manage; strict settings fields |
| GET/PUT | /branding/draft | branding.read/manage; validate asset ownership, theme revision |
| POST | /branding/publish | branding.manage; publish validated snapshot and invalidate cache |
| GET/POST | /branches | branch.read/manage; check limit |
| GET/PATCH | /branches/{branchId} | branch read/manage with scope |
| PUT | /branches/{branchId}/hours | branch.manage; validate intervals/timezone |
| GET/POST | /categories | menu.read/manage |
| PATCH/DELETE | /categories/{id} | menu.manage; archive/remove only when integrity permits |
| GET/POST | /menu-items | menu.read/manage |
| GET/PATCH/DELETE | /menu-items/{itemId} | menu.read/manage; archive rather than destroy history |
| PUT | /menu-items/{itemId}/variants | menu.manage; validate price |
| PUT | /menu-items/{itemId}/modifier-groups | menu.manage; validate all relationships |
| GET/POST | /modifier-groups | menu.read/manage |
| PATCH | /branches/{branchId}/item-overrides/{itemId} | branch.menu.manage; availability/price |
| POST | /media/upload-intent | branding/menu.manage; scoped object key and signed upload |
| POST | /media/{assetId}/complete | validate file and ownership; publish/scan state |
| GET | /orders?branchId=&status=&cursor= | order.read; scope/invariants |
| GET | /orders/{orderId} | order.read; branch check |
| POST | /orders/{orderId}/transitions | specific operation permission; expectedVersion |
| POST | /orders/{orderId}/cash-payments | cash.record; idempotent and audited |
| GET | /reports/sales?from=&to=&branchId= | report.view; validated local date boundaries |
| GET/POST | /staff | staff.read/manage; invite |
| PATCH | /staff/{identityId} | staff.manage; safe role, branch scope, owner protection |
| GET | /domains | business.read; domain statuses |
| POST | /domains | domain.manage; verified custom domain request |
| POST | /domains/{id}/verify | domain.manage; async provider verification |
| POST | /publish | business.manage; onboarding prerequisites and activate |

`GET /v1/me/tenants` returns only current user's memberships, business name, slug, role, status and accessible path. No database metadata.

**POST order transition request**

```json
{
  "toStatus": "preparing",
  "expectedVersion": 2,
  "reason": null
}
```

**200 response**

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "status": "preparing",
  "version": 3,
  "updatedAt": "2026-12-18T12:00:00Z"
}
```

### 12.4 Platform API

Prefix: `/v1/platform`. Requires platform permissions, MFA/reauthentication for sensitive actions, audit.

| Method | Relative path | Notes |
|---|---|---|
| GET | /onboarding-requests | Filters and page |
| POST | /onboarding-requests/{id}/approve | Select plan/shared placement and slug; idempotent 202 operation |
| POST | /onboarding-requests/{id}/reject | Reason, audit |
| GET/POST | /tenants | Create manual tenant only with validated request/workflow |
| GET | /tenants/{id} | Metadata, placement, domain, subscription, operational health |
| POST | /tenants/{id}/suspend | Reason, effective policy for in-flight orders |
| POST | /tenants/{id}/resume | Validate deployment & subscription |
| POST | /tenants/{id}/archive | Explicit confirmation, retention, no automatic destructive delete |
| GET/POST | /deployments | Register verified deployments; dedicated creation later |
| GET | /provisioning-jobs/{id} | Status, redacted step error |
| POST | /provisioning-jobs/{id}/retry | Idempotent retry only safe failed step |
| GET/POST | /plans | Commercial settings |
| PUT | /tenants/{id}/entitlements | Validated overrides, actor, expiry, reason |
| POST | /tenants/{id}/migration-jobs | Future controlled maintenance migration |
| GET | /audit-logs | Redacted platform audit |
| GET | /usage | Aggregate counts and capacity |

### 12.5 Internal endpoints and events

- `GET /health/live` process liveness; `GET /health/ready` critical dependency readiness without sensitive topology.
- `POST /internal/provisioning/*` only if worker API necessary; service authentication, no public ingress. Prefer worker taking jobs directly.
- Provider webhooks use dedicated endpoints such as `POST /v1/webhooks/payments/{provider}`, not staff authorization; verify provider credentials/signature and tenant resolution.
- Event envelope:

```json
{
  "schemaVersion": 1,
  "eventId": "55555555-5555-4555-8555-555555555555",
  "type": "order.placed",
  "tenantId": "66666666-6666-4666-8666-666666666666",
  "aggregateId": "44444444-4444-4444-8444-444444444444",
  "routingRevision": 1,
  "occurredAt": "2026-12-18T12:00:00Z",
  "data": {
    "branchId": "11111111-1111-4111-8111-111111111111",
    "status": "placed"
  }
}
```

Avoid sensitive customer fields in event payload; worker fetches necessary data with tenant context. Version events, keep dedupe keys and compatibility until consumers update.

## 13. Frontend architecture and UX

### 13.1 Platform admin

- Dashboard: requests pending, active/suspended businesses, failed jobs, placement health.
- Requests: review contact and operational requirements, approve/reject, notes.
- Tenant detail: domain, plans, deployment, owner invite, onboarding status, capabilities, permitted actions.
- Deployment/job pages: status, capacity, errors, retry; no secret values.
- Platform role gating, audited changes, confirmation dialogs for sensitive operations.

### 13.2 Restaurant admin

- Login / tenant picker / invitation acceptance.
- Setup wizard with save-and-resume, preview and publish.
- Dashboard with order queue, sales summary, status counts, selected branch.
- Orders: list/search/filter, order detail, acceptance and transitions, payment recording, clear stale conflict handling. Poll visible page and show connection/update status.
- Menu management: categories, items, images, variants/modifiers, publication, temporary availability toggles; progressive loading and validation.
- Settings: branding, domain/DNS status, branches/hours, fulfillment/payment and staff.
- Permission-limited navigation and controls; direct URL/API checks still backend-enforced.
- On small screens prioritize order actions and clear status; on tablets support kitchen use later.

### 13.3 Public storefront

- Page structure: restaurant identity and status, branch selection, menu categories, item detail with modifier/variant selection, cart, checkout, confirmation/tracking.
- Responsive page with optimized images and branded visual language; one code-driven template plus a second template later. Use accessible contrast and semantic controls even with brand-specific colors.
- Cart is tenant/branch/currency scoped. Switching tenant or branch invalidates/re-quotes cart. Local cart data contains no durable PII.
- Server renders canonical SEO metadata from published configuration. Dynamic hostname-aware caching; no indexing of preview/checkout/tracking pages.
- Use public order receipt with a scoped tracking capability. Avoid exposing raw contact/delivery information in URL and logs.
- Clear closed/unavailable states, input errors, price changes, duplicate submission handling, network retry and order confirmation. Never assume a timeout means order failed: retry same idempotency key.
- Do not build custom sites per tenant; prefer configuration-driven reusable components.

### 13.4 Suggested route layout

```text
storefront:
  /                      restaurant public home
  /menu                  catalog
  /cart                  local cart
  /checkout              guest checkout
  /order/confirmation    confirmation (no-store)
  /track                 protected capability tracking (no-store)
restaurant-admin:
  /login
  /businesses
  /t/[tenantId]/onboarding
  /t/[tenantId]/dashboard
  /t/[tenantId]/orders
  /t/[tenantId]/orders/[orderId]
  /t/[tenantId]/menu
  /t/[tenantId]/branches
  /t/[tenantId]/settings/branding
  /t/[tenantId]/settings/domains
  /t/[tenantId]/settings/staff
  /t/[tenantId]/reports
platform-admin:
  /login
  /requests
  /tenants
  /tenants/[tenantId]
  /deployments
  /provisioning-jobs
  /plans
  /audit
```

## 14. Files, notifications and asynchronous work

### 14.1 Media

Use storage associated with resolved deployment. Persist opaque asset IDs and object keys in business DB, not permanent project-specific signed URLs.

- Keys: `tenants/{tenantUUID}/branding/{assetUUID}.{ext}`, `tenants/{tenantUUID}/menu/{assetUUID}.{ext}`, private attachments separate.
- API creates asset record and server-generated object key after checking capability, size/type limits and tenant context. Return short-lived signed upload URL for exact key, no user-selected bucket/path.
- Validate actual file signature, content size, image dimensions and supported formats; scan/sanitize, reject executable/unsafe formats (e.g. arbitrary SVG unless properly sanitized). Confirm uploaded object matches intended asset and tenant before marking ready.
- Use private bucket for draft and private media; hand out signed read URLs only after scoped authorization. Public published imagery may be served through restricted public CDN/bucket or signed asset delivery; never put private data in public bucket. Object publication is explicit, not based only on UI visibility.
- Signed URLs are bearer capabilities until expiry. Keep TTL short; no unrestricted listing; don't log signatures; expire/revoke on offboarding as platform allows. Storage secret APIs bypass storage RLS, so the adapter must re-check scope and generate keys itself.
- Cleanup orphaned uploads after retention period with audited jobs. Never delete referenced assets. Backup and migrate objects independently of PostgreSQL rows.

### 14.2 Transactional outbox

Write business changes and corresponding events in one DB transaction. Worker dispatch is at-least-once, not exactly-once by assumption. For small MVP use PostgreSQL outbox and a poller with lease/attempt counters. To claim tenant events safely, worker uses tenant-by-tenant scoped transactions or separate purpose-limited claim function/role that returns only event IDs and tenant metadata; it must not acquire unrestricted business-table access. Design worker claims with FOR UPDATE SKIP LOCKED and a lease, then commit claim before external network call. Register unique delivery/event keys, respect provider idempotency, retry bounded exponential backoff with jitter, dead-letter failed events and surface errors to admin. Recover expired leases after crash; confirm async outbound outcomes and avoid duplicate deliveries where provider permits.

Events: `tenant.provisioned`, `tenant.invited`, `branding.published`, `menu.updated`, `order.placed`, `order.status_changed`, `payment.recorded`, `domain.verified`.

Use database job records for platform provisioning and per-deployment outbox for business side effects. Avoid distributed transactions; reconcile partial successes with durable state and idempotent steps.

### 14.3 Notifications and order updates

MVP can send staff/customer email or a WhatsApp click-to-chat action. Do not promise automated WhatsApp messaging until a compliant WhatsApp Business provider/account, opt-in, templates, and pricing are verified. Keep message channel preferences and never place customer details in public links; send only the necessary payload. Tenant-specific sender and template config must not affect another tenant.

Use API polling for order queue and tracking in MVP. For future realtime, API-authorized SSE/WebSocket subscribes to a tenant/branch/order-scoped channel; validate subscription and revocation, implement reconnect/snapshot catch-up, and test cross-tenant subscriptions. Supabase Realtime can also be used after designing scoped access; the chosen private business schemas and central identity do not imply browser Realtime can connect to every dedicated project's channels.

## 15. Pricing, subscriptions and entitlements

Commercial decisions and prices are not finalized. Do not tie feature access to plan labels or domains.

| Example feature/limit | Starter | Professional | Enterprise |
|---|---|---|---|
| ordering.enabled | true | true | true |
| custom_domain.enabled | Optional | true | true |
| branches.max | 1 | e.g. 5 | Negotiated |
| staff.max | e.g. 3 | e.g. 15 | Negotiated |
| branding.templates | basic | extended | extended |
| reports.advanced | false | true (later) | true (later) |
| inventory.enabled | false | optional (later) | optional (later) |
| infrastructure.dedicated | false | optional | optional |
| support.priority | false | optional | true |

Entitlement resolver merges base plan defaults + active tenant overrides with explicit precedence/expiry and version. Validate value type and range. Apply limits atomically at resource creation (e.g. lock business counter/record to avoid concurrent branch creation exceeding max). Re-evaluate on payment/subscription/override changes. UI may hide unavailable features, API must return a stable entitlement error.

MVP manual subscriptions: platform records chosen plan, dates, payment reference if needed, and status `trialing|active|past_due|suspended|cancelled`. Define grace period and suspension handling before enforcing non-payment. Do not block ability to complete already-paid/in-flight orders, access required reports or export records without an explicit policy. SaaS invoice/payment processor (including country eligibility), taxes, onboarding fees, dedicated infra charges and SLA should be validated separately. Track usage metrics and dedicated project costs, not guessed fixed tenant counts.

## 16. Provisioning and dedicated infrastructure

### 16.1 Deployment interface

```ts
interface DeploymentDescriptor {
  id: string;
  kind: 'shared' | 'dedicated';
  environment: 'development' | 'staging' | 'production';
  projectRef: string;
  region: string;
  status: 'provisioning' | 'ready' | 'draining' | 'unavailable' | 'retired';
  schemaVersion: string;
  dbSecretRef: string;
  storageSecretRef: string;
}

interface DeploymentProvider {
  // Intended operation identifiers are stable; provider calls may need reconciliation.
  ensureProject(input: { deploymentId: string; region: string; name: string }): Promise<{ projectRef: string }>;
  ensureSchema(deployment: DeploymentDescriptor, targetVersion: string): Promise<void>;
  ensureStorage(deployment: DeploymentDescriptor): Promise<void>;
  verifyHealth(deployment: DeploymentDescriptor): Promise<void>;
}
```

Implement `ManualDeploymentProvider` first: operator registers a known, verified Supabase project; scripts apply schema and runtime roles; worker performs readiness checks. Implement automated management provider later.

### 16.2 Shared onboarding job (MVP)

1. Authorize platform operator; reserve tenant UUID, slug and request acceptance atomically in control plane.
2. Assign ready shared deployment via registry lock and capacity policy; create durable provisioning job with idempotency key.
3. Create local `app.tenants` row using registry UUID; seed default branch, settings, branding and optionally sample categories via idempotent writes. No sample orders in production.
4. Register default domain; verify wildcard DNS/TLS route remains correct.
5. Create invitation/owner membership with pending status.
6. Run health checks (runtime role context, local tenant existence, media path, deployment version).
7. Update state to onboarding and then send invitation through outbox. Staff can configure; storefront still unpublished.

Persist each step result. If a step fails, mark failure with redacted error and resume from reconciled state. Never automatically delete a project or tenant after timeout or ambiguous provider response.

### 16.3 Dedicated project automation (future)

Supabase provides a Management API for projects you own, including project creation. Use its current API reference and scoped token privileges rather than hardcoding guessed payload fields. Do not use an account-wide personal token in the public API.

```mermaid
flowchart TD
  A[Platform approves dedicated placement] --> B[Reserve deployment/job]
  B --> C[Create or reconcile managed Supabase project]
  C --> D[Wait for ready status]
  D --> E[Apply versioned app migrations]
  E --> F[Provision least-privilege runtime + Storage]
  F --> G[Save secrets in secret manager]
  G --> H[Health and isolation smoke tests]
  H --> I[Register deployment ready]
  I --> J[Seed local tenant if new]
  J --> K[Invite / migrate tenant as applicable]
```

Implementation requirements:

- Worker-only credentials for management operations; scoped access and rotation. Generate strong unique project credentials using secret manager. Never log management request headers or passwords.
- Record external project reference and deterministic operation ID as soon as known. On ambiguous provider response, reconcile by known identifiers before retrying. Do not assume provider guarantees idempotency.
- Poll readiness with bounded retries/timeouts; verify available region, compute/plan quotas, network access and schema version. Approve paid resource creation and deletion according to internal ops policy.
- Apply same data-plane SQL migrations as shared pool, using appropriate migration connection. Create least-privilege roles, private storage and required buckets. Auth remains central; no separate staff account creation in dedicated project.
- Save only secret references in registry. Resolve via worker/backend. Avoid credentials in provisioning logs, job payloads, frontend and backups.
- Verify table RLS, non-owner runtime login, tenant assignment, domain behavior, version compatibility, storage/signed upload and baseline connectivity.
- Activate new tenant only after successful checks and confirmation.

Dedicated allocation is a commercial and capacity decision; set minimum subscription/infra fees to cover compute, storage, backups, egress, support and ops. Confirm infrastructure costs and provider limits in current pricing at purchase time. A dedicated Supabase project isolates its database/storage, but shared API/worker, registry and auth remain shared unless contractually provisioned separately.

### 16.4 Multi-pool adoption

Add a second shared pool when metrics show resource pressure or region/noisy-neighbor need. Choose a compatible, healthy deployment using capacity and region policies. Avoid many individual schemas/projects for low-volume businesses. Placement strategy: prefer region match, supported schema version, adequate capacity and ready status; then least-utilized or balanced weighted score. Store placement decision for audit. Drain by disallowing new tenant assignments, then planned moves.

## 17. Tenant migration and disaster recovery

### 17.1 Move from shared to dedicated (later)

This is a controlled data migration, not a simple change of connection string.

| Phase | Required action |
|---|---|
| Plan | Approved ticket, tenant consent/maintenance communication, export manifest, source/target versions, secret/bucket readiness, backup, freeze window |
| Provision | Create target with correct schema/role/storage. Do not activate assignment yet |
| Pre-copy | Copy tenant-owned rows in FK dependency order, preserve UUIDs, asset keys, timestamps, order counters and tracking hashes; copy referenced media bytes and verify checksums |
| Freeze | Set registry to migrating, revoke/disable new writes, stop scoped worker dispatch, invalidate context/cache; drain in-flight operations before final snapshot |
| Final copy | Capture consistent final source state; reconcile rows created/changed/deleted since pre-copy or use full scoped snapshot during downtime; ensure target matches |
| Validate | Counts, FK integrity, deterministic hashes, money totals, latest order status, asset checksums, pending jobs/payment references, tenancy and membership tests |
| Cutover | Atomic compare-and-swap of registry deployment_id + routing_revision; clear routing/cache and connection references; ensure old workers cannot process stale jobs |
| Restore service | Resume target writes and workers, run storefront/admin/checkout smoke tests, preserve old source read-only backup |
| Observe | Monitor errors/orders/app health; reconcile external payments and notifications, report progress |
| Cleanup | After approved observation and retention, delete only migrated tenant's old rows/objects with audited scoped process; never delete a shared project |

Keep the same tenant UUID, central identity, memberships, hostname, order IDs and API routes. Database storage metadata and signed URLs are project-specific; copy actual objects and regenerate signed URLs. Do not attempt to copy Supabase-managed Auth schemas if identity remains central.

Use a hard maintenance freeze first, not complex live bidirectional replication. A registry status flag alone is insufficient if stale contexts or workers can write: use a placement revision guard, disable source tenant mutations via controlled data-plane write gate/permissions, wait for active requests, and verify no writers remain. No dual-write by default. For rollback before target accepts writes, switch back safely to unchanged source and resume old workers. Once target has accepted writes, rollback requires reverse reconciliation and another freeze; never blindly restore old mapping and lose orders/payments.

### 17.2 Backup and restore

- Back up control plane (registry, identities/membership mapping, billing and audit metadata) and every data plane separately, with encryption, access controls and retention.
- Confirm Supabase plan capabilities/backup coverage/PITR and restore procedures, including whether object bytes and Auth configuration require independent backup. Copy Storage objects with verified checksums; PostgreSQL backup of storage metadata alone is not a full object backup.
- Define RPO (max acceptable data loss) and RTO (max recovery time) with product owner. Proposed early target: RPO <= 24h and RTO <= 4h for pilot, subject to measured restore test and provider plan. Commercial order workloads may require much stricter RPO and tested PITR.
- Conduct restore drill to isolated environment before production onboarding, then periodically. Validate cross-tenant isolation, domain/placement registry, orders/payments, tracking, media, sequence/counter state, permissions, pending outbox jobs. Suppress outbound notifications in restore tests.
- Runbook: declare incident, pause writes if necessary, identify affected placements, choose restore point, restore/verify, reconcile provider events, rotate credentials if compromise, coordinate tenant communication. Record timeline and remedial tasks.
- Tenant export/deletion: require owner/platform authorization and scope, redact unrelated PII, export included tables and media manifests, encrypt delivery, audit access. No restoration of one tenant by overwriting a shared database.

## 18. Repository and developer workflow

### 18.1 Monorepo

```text
restaurant-platform/
  apps/
    storefront/             # Next.js public tenant sites
    restaurant-admin/       # Next.js staff application
    platform-admin/         # Next.js internal SaaS portal
    api/                    # NestJS business + control API
    worker/                 # internal jobs/outbox worker
  packages/
    ui/                     # accessible shared UI primitives
    themes/                 # theme schemas, CSS token mapping, templates
    contracts/              # DTOs / OpenAPI types / shared enums
    auth/                   # central auth/session helpers (server-safe split)
    tenant/                 # resolver contracts, context, placement types
    db/                     # repository helpers, tenantTransaction, generated DB types
    feature-flags/          # entitlement resolver contracts
    config/                 # runtime config validation
    test-utils/             # tenant fixtures, test helpers
  supabase/
    control-plane/
      supabase/
        config.toml
        migrations/
        seed.sql
    data-plane/
      supabase/
        config.toml
        migrations/
        seed.sql
  infra/
    scripts/                # verified migration/provisioning/deployment commands
    docker/                 # API and worker build definitions
  docs/
    adr/
    architecture/
      Restaurant-SaaS-Technical-Specification.md
    api/
    runbooks/
  .github/workflows/
  pnpm-workspace.yaml
  turbo.json
  package.json
  .env.example
```

If an existing app already implements storefront/admin, adopt incrementally; avoid a destructive rewrite merely to match folders. Separate apps may be one Next.js deployment during MVP if route/auth boundaries remain clear. Keep contracts/shared packages free of server secrets and avoid circular dependencies. Backend-only packages must not be importable in client bundles; use server-only exports.

### 18.2 NestJS modules

```text
apps/api/src/
  main.ts
  app.module.ts
  modules/
    platform/
      onboarding/
      tenants/
      deployments/
      provisioning/
      domains/
      plans/
      subscriptions/
    identity/
    memberships/
    entitlements/
    business/
    branding/
    branches/
    catalog/
    checkout/
    orders/
    payments/
    customers/
    reports/
    media/
    notifications/
    audit/
  common/
    auth/                   # token verification, principal
    tenancy/                # verified tenant context guard/resolver
    authorization/          # permissions and branch checks
    validation/
    errors/
    logging/
    interceptors/
  infrastructure/
    database/
      control-plane/
      deployment-router/
      tenant-transaction/
      repositories/
    secrets/
    storage/
    job-queue/
    domain-provider/
```

Organize domain services around business invariants and repositories. Controller parses DTO, guard validates principal + context, service performs use case, repository executes scoped SQL. Do not inject a global postgres owner/admin client into controllers. A module must not reach into another module's private tables arbitrarily; use defined services and explicit transactional boundaries.

### 18.3 Configuration

Example variable names (secrets are placeholders, values never committed):

```dotenv
NODE_ENV=development
APP_ENV=development
PLATFORM_BASE_DOMAIN=example.test
PLATFORM_ADMIN_ORIGIN=http://platform.example.test:3000
RESTAURANT_ADMIN_ORIGIN=http://admin.example.test:3000
API_ORIGIN=http://localhost:4000
AUTH_SUPABASE_URL=http://localhost:54321
AUTH_SUPABASE_PUBLISHABLE_KEY=replace-me
AUTH_EXPECTED_ISSUER=replace-with-configured-issuer
AUTH_EXPECTED_AUDIENCE=authenticated
CONTROL_DATABASE_URL=replace-with-runtime-role-url
SHARED_POOL_001_DATABASE_URL=replace-with-runtime-role-url
SHARED_POOL_001_STORAGE_URL=replace-me
SHARED_POOL_001_STORAGE_SECRET=server-only
INTERNAL_BFF_SECRET=server-only
SUPABASE_MANAGEMENT_TOKEN=worker-only-future
DOMAIN_PROVIDER_TOKEN=worker-only-future
LOG_LEVEL=info
```

Use separate env files per app, validated at startup. Frontend public variables may include only public Auth URL/key and public API URL. Do not prefix business DB credentials, management tokens, BFF secrets, webhook secrets or Storage secret keys with NEXT_PUBLIC_. Production use a managed secrets resolver by deployment ID/role. Define secret rotation procedures and avoid unnecessary key copies in each app.

### 18.4 Developer setup and migrations

Suggested prerequisites: Git, supported Node LTS selected in .nvmrc/engines, pnpm pinned in packageManager, Docker, Supabase CLI pinned, local hostname resolution for test tenants.

```bash
# Run after creating/inspecting the actual repo and pinning tool versions.
corepack enable
pnpm install --frozen-lockfile
# Start local Supabase in the chosen local bootstrap workdir:
supabase start
# Use a local-only reset command supplied by the repo for both streams.
# Never run a destructive reset on a linked/remote production database.
pnpm db:reset:local
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

These pnpm scripts are required deliverables of the initial project scaffold, not commands that already exist. Implement `db:reset:local` to assert APP_ENV=development and local host/port, reset only disposable DB, apply both migration streams in deterministic order, then fixture seed. `supabase start` needs an initialized local Supabase config/workdir; configure one local composite project for MVP. Keep separate migration streams source-of-truth for platform vs app; use a migration runner/CI script that assembles both streams for the initial project or applies them with distinct migration history tables/streams, and applies only app stream to data-only deployments. Do not link a workdir or `db push` blindly: assert project ref, environment and target role. Choose actual versioned migration CLI/runner after audit; run schema migrations with intended owner and explicit target. Do not edit already-applied migration files; create corrective migration.

Test fixtures: Food Web (tenant A); Test Pizza (tenant B); multiple branches for A; owner A/B, multi-tenant owner, branch-restricted manager, cashier, kitchen user, platform operator, unauthenticated guest. Deterministic fixture IDs, fake contact details and media only, no actual customer data.

## 19. Deployment, observability and scaling

### 19.1 Environments

| Environment | Identity/DB | Host/domain | Data |
|---|---|---|---|
| Local | Local Supabase/Docker | localhost or reserved test hosts | Synthetic fixtures |
| Staging | Separate hosted Supabase project(s) + API | isolated staging domain | Synthetic or properly anonymized |
| Production | Initial hosted project, then pools/dedicated | real domain/wildcard | Real tenant data |

The existing hosted project may be development or production; determine before choosing. Do not reuse production secrets, Auth users, payment credentials, storage, or live webhooks in staging.

### 19.2 CI/CD

- Pull request: install lockfile, lint, types, unit tests, secret scanning, migration lint, local DB integration including actual RLS/runtime role, API contract tests, Playwright.
- Build versioned frontend/API/worker artifacts. Database migrations apply with version checks, backup and health checks to staging first.
- Production release: deploy backward-compatible schema expand phase -> canary API/worker/frontends -> smoke tests -> remaining pools. Roll forward if possible; defer destructive contract changes until old applications/workers are removed. Track schema version per deployment.
- Do not run schema migration on every API startup. Avoid concurrent migrations; use deployment-level migration lock, release state and review copy. For many pools, batch migrations, observe failure and stop rollout if necessary; runtime rejects unsupported schema version.
- Frontend hosting registers wildcard and verified custom domains via documented API/provider dashboard. API/worker deploy as long-running Node services with TLS network access to Supabase. Use minimum scaling capacity to maintain order reliability. Restrict worker management endpoints to internal ingress.
- Use readiness checks, graceful shutdown, terminate requests cleanly, stop claiming jobs on shutdown and release DB leases/connections. Backward-compatible event schemas during rolling releases.
- Production bootstrap needs separate deployment instructions and verified real domain, chosen provider projects, plan quotas, backups, monitoring alerts and operational admin account; not supplied by this specification.

### 19.3 Observability

Structured logs: correlation/request ID, actor ID where appropriate, tenant ID, deployment ID, route, duration, result, error code; redact secrets, cookies, tracking tokens, phone/address and payment details. Audit records are durable, append-only/restricted and distinct from debug logs. Use low-cardinality labels for telemetry (deployment/route/status) and avoid uncontrolled tenant labels; per-tenant usage via aggregation tables.

Metrics:
- p50/p95/p99 checkout/API latency and error rate; order attempts vs successes, duplicate retries, failed transitions.
- DB CPU/IO, connection saturation, locks, slow queries, table sizes, storage/egress, pool utilization.
- Worker outbox age, job failures/retries, stuck leases, external provider error rate.
- Domain verification/TLS failures, unknown hosts, routing/caching errors.
- Auth failure rates, unauthorized attempts, unusual cross-tenant access patterns.
- Tenant-scoped aggregate usage for fair pricing and placement.

Proposed non-binding pilot objectives: p95 menu API < 500ms (excluding cold starts/network provider latency), p95 checkout server work < 1s under expected lunch/dinner load, outbox retry alert on oldest due event > 5 min, API error alert on sustained > 1% unexpected failures. Validate via load testing and real measurements; revise for payment/provider latency and hosting region. Do not market as SLA until measured and contractually supported.

### 19.4 Scaling progression

1. Optimize queries/indices (EXPLAIN ANALYZE on safe data), cache public published catalog safely, bound Node/DB pools.
2. Scale API/worker replicas and DB compute if measurements justify; avoid multiplying connections without limits. Cache registry metadata with bounded TTL and revision invalidation.
3. Add shared pool for new tenants and migrate exceptional/noisy ones; region/compliance-aware placement.
4. Use dedicated deployment for sustained heavy usage or negotiated isolation. Consider deduplicated job queue/Redis, realtime and per-tenant rate limits.
5. Separate modules into services only when independent scaling, failure isolation or ownership warrants it.

## 20. Existing project migration plan

**Do not run these as production modifications before inspection.** The current Supabase schema, existing codebase, deployment type and live data were not supplied.

1. Inventory repository and installed versions, Supabase environment/project reference (do not print secrets), schemas/tables, RPC/functions, policies/grants, auth configuration, storage buckets, frontend direct requests, existing order/pricing workflows and current production traffic.
2. Determine whether the hosted project is disposable development, pilot/live production, or a mixed environment. Take verified backup, and work locally/staging on a sanitized copy. Document rollback.
3. Capture current schema as baseline/versioned migrations. Audit which data is actually Food Web versus unrelated/demo data. Resolve uncertain asset ownership before migration.
4. Create control-plane registry and central identity mapping. Reserve Food Web tenant UUID and default branch. If existing auth accounts exist, map verified subjects to stable identities and assign memberships explicitly; never assign ownership just from matching a supplied email.
5. Add nullable tenant IDs to legacy tables as a staged migration. Backfill verified ownership/branch IDs. For known single-business data only, map to Food Web. Quarantine ambiguous records rather than guessing. Validate row counts, foreign keys, amounts and nulls. Enforce NOT NULL, composite constraints and RLS before exposing tenant features.
6. Move/rebuild tables into private app schema or create parallel tables and perform validated migration. Keep old reads during transition only with explicit safe plan. Remove browser grants and unused legacy endpoints/functions before adding another tenant. Audit views and SECURITY DEFINER functions.
7. Move business data access behind NestJS incrementally; implement context/authorization and compare outputs with existing frontend. Auth/branding/menu first, then orders.
8. Scope Storage object references and copy/rename old assets safely; do not assume old public object URLs remain valid. Verify published image rendering and private media denial.
9. Run all isolation and checkout tests locally/staging, add a second tenant and branch test, review data integrity and backup restore.
10. Deploy with maintenance window if needed. Switch routes/data access atomically where required, monitor, and remove legacy data/credentials only after approval and retention. Avoid destructive cleanup while rollback may be needed.

## 21. Development backlog and acceptance gates

Priorities: P0 = first production safety/functional requirement; P1 = next after pilot or necessary based on customer; P2 = future scaling. Sequence below is dependency-based, not a promised calendar. A focused senior engineer can implement incrementally; timeline depends heavily on existing code, UI scope, provider setup, testing and production integrations.

### M0 — Audit and scaffold (P0)

- [ ] ARCH-001 Inventory current repo/Supabase and record ADRs; confirm existing project is safe to use.
- [ ] DEV-001 Set up pnpm workspace, TypeScript, Next.js/NestJS scaffold, lint/test, env validation.
- [ ] DEV-002 Local Supabase with separate migration streams and two-tenant synthetic test fixtures; separate runtime/migration roles.
- [ ] DEV-003 CI lint/types/tests and secret checks; OpenAPI generation and docs.
- [ ] DEV-004 Confirm staging strategy and backup before changing existing data.

**Exit:** Fresh checkout starts local app and DB; migrations reproducible from empty DB; no secret in git; existing live data untouched.

### M1 — Tenancy and authentication foundation (P0)

- [ ] CP-001 Control registry tables (tenants, deployments, domains, identities, memberships, invitations).
- [ ] DP-001 Data-plane local tenants and minimal categories/menu tables; composite FKs, RLS and grants.
- [ ] AUTH-001 Central Supabase Auth login/session/token validation.
- [ ] AUTH-002 Tenant picker, current membership/permission and branch scope resolver; disabled accounts denied.
- [ ] TEN-001 Registry/placement resolver, bounded pool factory and transaction-local tenant context.
- [ ] TEN-002 Server role guard separation, scoped DB repositories and error contract.
- [ ] SEC-001 Automated A/B isolation, pooled reuse and Data API denial tests.

**Exit:** Two tenants have independent data; same user may hold multiple memberships; inaccessible IDs fail; runtime role cannot bypass RLS.

### M2 — Assisted tenant onboarding & super admin (P0)

- [ ] ONB-001 Public request form and platform review; anti-spam.
- [ ] ONB-002 Approve/reject with idempotent provisioning job; assign shared project.
- [ ] ONB-003 Default tenant/branch/settings and owner invitation.
- [ ] ONB-004 Admin onboarding wizard and checklist/draft.
- [ ] ADM-001 Platform list/detail, job progress/retry, tenant status and audit.
- [ ] ENT-001 Manual plan/feature override resolution; backend limit checks.

**Exit:** From a fresh request, platform operator can onboard owner and recover a failed job without duplicate tenants/branches. No public checkout yet.

### M3 — Branding, domains and menu vertical slice (P0)

- [ ] DOM-001 Wildcard subdomain setup and verified host lookup; unknown host denial.
- [ ] DOM-002 Manual custom domain onboarding with provider verification, TLS and duplicate prevention; automation P1.
- [ ] BRAND-001 Typed theme draft/publish, logo upload/asset validation and cache invalidation.
- [ ] CAT-001 Categories and products, variants/modifiers with price/selection validation.
- [ ] CAT-002 Published menu DTO, availability, branch overrides, soft archival.
- [ ] BR-001 Default branch and hours/exception/fulfillment config.
- [ ] FE-001 Responsive branded storefront, branch selector, catalog and preview.
- [ ] FE-002 Publish checklist activation; canonical domain and tenant-scoped cache tests.

**Exit:** Food Web and second tenant serve distinct branding and menus on different hosts using one deployment and same code; invalid/unknown domains cannot resolve a tenant. Custom domain activation requires verification/TLS.

### M4 — Checkout and order management (P0)

- [ ] ORD-001 Money/quote calculation, fulfillment and option validation.
- [ ] ORD-002 Idempotent atomic order placement, immutable snapshots, tracking capability and branch counter.
- [ ] ORD-003 Order queue, transition state machine, expected version, history, audit.
- [ ] PAY-001 Cash/manual payment recording, receipt, reconciliation semantics.
- [ ] FE-003 Cart, checkout, confirmation, tracking (no sensitive caching).
- [ ] FE-004 Restaurant order dashboard/polling, branch scope and staff roles.
- [ ] WORK-001 Outbox/worker, order notification delivery and dead-letter/retry.
- [ ] REP-001 Basic sales report with branch/local-date filters and clear statuses.
- [ ] QA-001 E2E duplicate checkout, price change, branch isolation, cancellation and concurrent transitions.

**Exit:** Test customer places order, correct restaurant receives and completes it, wrong tenant/branch cannot see it, duplicate requests are safe and reports match verified order/payment data.

### M5 — Pilot and operational release (P0)

- [ ] OPS-001 Deploy staging/production apps with correct secrets and separate environment configs.
- [ ] OPS-002 Health, metrics, redacted logs, alerts, job visibility.
- [ ] OPS-003 Backup/restore drill, runbook, account recovery and domain removal.
- [ ] SEC-002 Audit, dependency scans, rate limits, CSRF/CORS, storage policies, authorization matrix.
- [ ] QA-002 Load test expected pilot peak; verify public/custom domains, mobile checkout, network failures.
- [ ] PILOT-001 Migrate/configure Food Web with validated live menu and settings. Owner training and test order.
- [ ] PILOT-002 Onboard independent second business after pilot acceptance. Collect feedback.

**Exit:** Production readiness checklist signed off; real Food Web orders monitored; support/rollback procedures tested. Never launch solely because UI pages render.

### M6 — Growth (P1)

- [ ] DOM-003 Domain lifecycle automation and verification retries.
- [ ] ENG-001 Add provider-based email/WhatsApp delivery with approved consent/templates; notifications settings.
- [ ] PAY-002 Online payment gateway feasibility and implementation (country/provider, merchant model, webhooks, refunds, reconciliation).
- [ ] BILL-001 Automated SaaS subscription billing and usage, dunning/grace rules.
- [ ] OPS-004 Second shared pool registration and health/capacity placement.
- [ ] PROV-001 Dedicated automated project provisioning and deployment credentials.
- [ ] MOVE-001 Shared-to-dedicated migration rehearsal with isolated fixture data and rollback.
- [ ] ORD-004 Authorized realtime updates and reconnect/catch-up.
- [ ] REP-002 Advanced reports and exports; platform aggregate usage without PII.

**Exit:** Additional pools/dedicated deployments use same app schema and code; enterprise onboarding and tenant migration are recoverable and verified. Build only after requirements justify cost.

### M7 — Expanded product (P2)

- [ ] POS, kitchen display and QR dine-in.
- [ ] Ingredient inventory, recipes, stock ledger, cost/profit/expense reporting.
- [ ] Discounts, loyalty, scheduled orders, delivery zones/driver integrations.
- [ ] Multi-language, enterprise SSO, advanced roles and audit.
- [ ] Mobile apps, accounting exports, AI menu description/analytics features.
- [ ] Enterprise fully dedicated application/runtime if explicitly purchased.

### 21.1 First sprint (suggested concrete implementation order)

1. Document existing Supabase state (no mutations); choose local dev/staging setup.
2. Scaffold repo or adapt existing repo; implement central auth validation.
3. Implement registry + data plane first migrations; create roles and two tenants.
4. Implement tenant resolver/context and one protected `GET /v1/tenants/{tenantId}/menu-items` endpoint.
5. Write isolation tests before implementing more CRUD.
6. Build minimal super-admin approve/seed/invite flow with idempotency.
7. Build owner login + menu editor + theme draft and publish.
8. Implement hostname resolver and render a single branded storefront for both tenants.

This completes the first vertical slice: platform creates business -> owner configures menu -> storefront on domain works. Delay dedicated provisioning, online billing and advanced modules until the slice passes tests. Continue with M4 orders immediately after.

## 22. Testing and security release checklist

### 22.1 Test matrix

| Type | Required scenarios |
|---|---|
| Unit | Role/branch permissions, entitlement merge/limits, status transition, theme schema, hostname parsing, money rounding, modifier rules, hours overnight |
| DB integration | Actual runtime roles, RLS read/write and missing-context denial, composite FK rejection, order/counter constraints, idempotency races, pooled connection reuse |
| API integration | JWT invalid issuer/expired token, suspended memberships/tenants, BOLA attacks with other tenant UUID, branch restrictions, malicious payload, unknown hostname and duplicate hostname, quote mismatch, status conflict, staff payment |
| Storage | Cross-tenant object key and asset ID denial, expired signed upload, oversize/unsupported file, draft not public, asset publish/delete |
| Async | Duplicate delivery, worker restart/expired lease, provider timeout, failed provision retry, stale placement revision and migration freeze |
| Frontend E2E | Request -> owner -> theme -> menu -> publish -> public host -> checkout -> order management; two tenants, mobile/tablet, closed/disabled item, stale cart, network retry |
| Operations | Restore drill, deployment version check, webhook replay (when enabled), tenant suspension and resume, domain verification/removal, secret rotation, load |
| Future migration | Copy data and asset checksums, count/total match, identity permissions retained, source freeze, cutover, before-write rollback, stale job rejection |

### 22.2 Security invariants at release

- [ ] No application endpoint uses caller-provided tenant context without authorization.
- [ ] Actual PostgreSQL runtime credentials are least-privilege and not owner/BYPASSRLS; no cross-schema control read.
- [ ] All tenant-owned DB tables and relationships meet tenant-key/RLS checks; no unreviewed RPCs/views or legacy exposed tables.
- [ ] Cross-tenant and within-tenant branch tests pass, including exact known UUIDs.
- [ ] Host/domain spoof, reserved hostnames, duplicate binding, cache poisoning/leakage and custom domain deactivation tested.
- [ ] Auth verifies issuer/audience/signature/expiration; role removal/suspension enforced; platform MFA; safe session and invitation handling.
- [ ] Checkout totals from server, duplicate requests idempotent; statuses authorized and versioned; payment reconciliation tested.
- [ ] No secrets/PII in client bundles, logs, errors, analytics, public cache or inappropriate media.
- [ ] Public tracking capability scoped, rotated/revoked as designed, short-lived, no indexed URLs; private responses no-store.
- [ ] Rate limits and abuse controls, CSRF/Origin guard for cookie writes, CORS allowlist, validated upload and webhooks.
- [ ] Backups and tested restore, job retry/dead letter visibility, on-call/contact/runbooks, monitoring alert tested.
- [ ] Privacy notices/consent, appropriate retention/export/delete, payment/tax/business requirements checked for launch jurisdiction.
- [ ] No high-severity open vulnerability, unintended destructive migrations, or unsupported checkout feature in production.

### 22.3 Definition of done for each ticket

- User-facing behavior and acceptance tests defined, including failure/empty/loading states.
- Tenant context and permissions explicitly reviewed.
- Migration/backward compatibility reviewed (when applicable).
- Unit/integration/E2E tests as appropriate; CI green.
- API contracts/types updated, errors documented, telemetry redacted.
- No secrets or real customer data in fixtures.
- Code reviewed; verified in staging; deployment/rollback instructions complete.
- ADR/README updated if architecture changed.

## 23. Open decisions and references

### 23.1 Decisions to confirm before building/commercial launch

| Decision | Proposed default | When to confirm |
|---|---|---|
| Product name/domain | Placeholder example.com throughout; use actual registered domain | Before external DNS setup |
| Current project/schema | Audit; preserve existing data | M0 |
| Staff and public menu UX | Separate admin host, guest checkout | M1–M3 |
| Region | Select based on tenant latency, availability, jurisdiction and cost | Before hosted placement |
| Delivery | Pickup first; simple delivery if Food Web requires | M3–M4 |
| Payment | Cash/manual initially; merchant/provider selection later | Before enabling payments |
| Tax mode/currency | PKR for Food Web, tax-exclusive calculation excerpt | Before orders; confirm local rules |
| Pricing/plan limits | Manual plans; examples not price commitments | Before external sales |
| Support/data retention/SLA | Document and test; no contractual promises yet | M5 |
| Domain provider | Vercel suitable; verify current wildcard/custom verification and quotas | M3 |
| Dedicated services | Dedicated DB/storage default; separate API/runtime only by agreement | M6 |
| Existing schema/identity retrofit | Data map and backups, no auto ownership guesses | M0 |
| Realtime | Polling first; scoped subscriptions later | M4/M6 |

### 23.2 Official technical references (check current docs before implementation)

These support provider-specific behaviors; architecture and example code in this document are recommendations to validate with the chosen versions and plans.

- Supabase for Platforms — project management automation: https://supabase.com/docs/guides/integrations/supabase-for-platforms
- Supabase Management API — authentication, scoped tokens and endpoint schemas: https://supabase.com/docs/reference/api/introduction
- Supabase PostgreSQL connections — direct/session/transaction pooler and limitations: https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase Auth JWTs — verification and cross-issuer considerations: https://supabase.com/docs/guides/auth/jwts
- Supabase RLS — policies/grants and role behaviors: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase database migrations: https://supabase.com/docs/guides/deployment/database-migrations
- Supabase managing environments: https://supabase.com/docs/guides/deployment/managing-environments
- Supabase Storage access control: https://supabase.com/docs/guides/storage/security/access-control
- Vercel adding/configuring custom domains: https://vercel.com/docs/domains/working-with-domains/add-a-domain
- PostgreSQL row security: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- PostgreSQL configuration functions (transaction-local set_config): https://www.postgresql.org/docs/current/functions-admin.html

Provider-specific limits, products and APIs can change. Do not assume they are included in a chosen plan. Confirm connection modes, identity verification, domain APIs, payment availability, pricing, data location, backup/restore coverage and quota before deployment. This specification has not inspected your current repository or run a Supabase migration, so adapt it in M0 rather than overwriting real data.

## 24. Coding-agent kickoff instructions

Copy this document into `docs/architecture/Restaurant-SaaS-Technical-Specification.md` in your repository and give your coding assistant the following instructions.

```text
You are my senior engineering implementation partner for a white-label,
multi-tenant restaurant SaaS. Follow docs/architecture/Restaurant-SaaS-Technical-Specification.md as the architectural baseline.

First inspect the existing repository, Supabase schema/migrations, auth and data
access, environment setup, tests and current features. Do not expose secrets,
modify production, reset a remote database, or rewrite the app unnecessarily.
Report the current architecture, migration risks, ambiguities, and proposed M0/M1
plan. Ask before any destructive, paid, or production action.

Then implement only the next approved backlog milestone. Use TypeScript,
Next.js, NestJS, Supabase Postgres and central Supabase Auth. Preserve a stable
tenant UUID, independent domain/placement, separate control/data-plane modules,
runtime DB roles and tenant context, composite foreign keys, RLS and API-side
role/branch authorization. Never trust a client tenant ID or client prices.
Do not use the postgres owner/service-role key for request DB access.

For each change:
1. State intended files, behavior, assumptions, dependency and data migration.
2. Build the smallest end-to-end vertical slice with production-quality errors.
3. Add versioned migrations, strict DTOs/types and two-tenant fixtures.
4. Write cross-tenant authorization tests, including known resource IDs and
   pooled connection reuse, before adding more tenant APIs.
5. Run lint, typecheck, relevant tests and verify the migration against a
   disposable local database. Do not claim tests ran unless they did.
6. Summarize changes, verification results, risks, unresolved issues and next
   recommended ticket. Update docs/ADR when architecture decisions differ.

Start with M0 and M1. Do not implement automated dedicated projects, payments,
inventory, POS, complex billing or microservices until core tenancy passes
isolation tests. Use Food Web as the first business and a synthetic second
tenant for isolation validation.
```

### Final milestone definition

The initial architecture is proven when two real or test restaurants, including Food Web, share the same application and Supabase deployment, own isolated data and configure their own storefronts with different verified domains. Their owners can manage menus and orders through the admin portal, their customers can place orders securely, and the platform owner controls tenant lifecycle without editing restaurant-specific code.

After that, introduce additional data deployments and dedicated infrastructure using the same stable identity, contracts, versioned data schema and registry.
