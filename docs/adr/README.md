# Architecture decision records

ADR-001 to ADR-014 are in the specification, section 3
(`docs/architecture/Restaurant-SaaS-Technical-Specification.md`). Records here add to or
change those. When a record replaces part of the specification, it says so.

| ADR | Title | Status |
|---|---|---|
| [015](015-nextjs-backend-for-mvp.md) | Next.js as the backend for the MVP; NestJS later | Accepted, temporarily replaces ADR-004 |
| [016](016-single-migration-stream.md) | One migration stream for both planes while there is one project | Accepted |
| [017](017-environments.md) | Environments: local Docker, hosted project is production | Accepted |
| [018](018-one-web-app.md) | One Next.js app for storefront, restaurant admin and platform admin | Accepted |
| [019](019-design-system-and-themes.md) | One token-based design system, light and dark themes | Accepted |
| [020](020-invite-email-delivery.md) | Owner invitations sent directly through Resend until the outbox exists | Accepted, temporary |
| [021](021-media-storage.md) | Business media in a private Supabase Storage bucket, reached with S3 access keys | Accepted |
| [022](022-outbox-worker-in-nextjs.md) | The outbox worker runs inside the Next.js app, as app_runtime, until NestJS | Accepted, temporary |
| [023](023-inventory-and-costing.md) | Inventory, recipes and costing ahead of the pilot release; permanent stock history, weighted average cost | Accepted |
| [024](024-storefront-address-by-platform-owner.md) | Storefront addresses (own domain or subdomain) chosen and changed by the platform owner, without an ownership check | Accepted, temporary |
| [025](025-storefront-merchandising.md) | Storefront merchandising: featured items, badges, category photos, offer bar, cart suggestions and social links | Accepted |
