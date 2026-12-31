# ADR-024: Storefront addresses chosen by the platform owner, without an ownership check

**Date:** 2026-12-31 · **Status:** Accepted, temporary

## Context

Every business got an automatic subdomain, `{name}.{PLATFORM_BASE_DOMAIN}`, and nothing in
the app could give it a domain of its own. The pilot restaurant's storefront must be its own
domain (`foodweb.store`), so the deployment guide attached it with hand-written SQL. The spec's
custom domains (7.2, DOM-002) are requested by the restaurant and proven by a DNS TXT record
before going live; that flow, and connecting domains to the hosting through Vercel's API, isn't
built. Meanwhile the platform owner connects each domain in Vercel and in DNS by hand.

## Decision

- **Choosing the address is part of creating a business.** The platform owner picks either
  *Own domain* (the whole domain, typed in full, nothing prefilled) or *Subdomain* (a name
  shown with `.{PLATFORM_BASE_DOMAIN}` after it). The business's short name (`slug`) stays as
  an internal name (file names, the subdomain suggestion); it is no longer always the address.
- **It can be changed later** from the business's page in the platform console. The new
  address becomes the business's only working address; the old row is switched off
  (`status = 'disabled'`, not primary), never deleted, so a hostname stays tied to the business
  that had it and can be switched back on by that business only. Each change bumps the
  tenant's `routing_revision` and is audited as `tenant.domain.change` with the old and new
  hostnames.
- **No ownership check.** The platform owner is trusted: an address entered here is active at
  once (`tls_ready`, `verified_at` set). Only platform owners can do it, and only for a business
  that has finished setup and isn't archived.
- **Rules for a domain:** a plain domain name (pasted `https://`, capitals, a trailing `/` or
  dot are tidied; ports, IP addresses and paths are refused); never `ADMIN_HOST` or
  `PLATFORM_HOST`; never another `*.{PLATFORM_BASE_DOMAIN}` (that's the Subdomain option); the
  bare `PLATFORM_BASE_DOMAIN` is allowed, for the pilot; never an address another business has
  or had.
- **Grant:** `platform_runtime` may update `status` and `is_primary` on
  `platform.tenant_domains` (migration `20270107000100_platform_domain_changes`). It still can't
  change a hostname or delete a row.

## Consequences

- The deployment guide no longer needs SQL to attach a domain.
- Nothing stops a mistyped or unconnected domain from being saved; the storefront is then
  unreachable until the domain is connected in Vercel and DNS. The forms say so.
- When restaurants can ask for their own domains (DOM-002), their requests go through the
  TXT check; this platform-owner path can stay as an operator tool.
- Old addresses stop working instead of redirecting. Redirects can be added when customers
  have bookmarks worth keeping.
