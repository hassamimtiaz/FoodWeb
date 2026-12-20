# ADR-018: One Next.js app for storefront, restaurant admin and platform admin

**Date:** 2026-12-21 · **Status:** Accepted

## Decision

The specification's three web apps (18.1) start as one app, `apps/web`, as section 18.1
allows for the MVP. They are separated by host and route group:

- storefront: tenant hosts (`{slug}.<base domain>`, verified custom domains)
- restaurant admin: the admin host
- platform admin: the platform host

Each surface checks its own access on the server. Host decides which surface renders;
it never grants access by itself (spec 5.4, invariant 9).

Next.js Cache Components stays off: every page depends on the host or the session.

## Revisit when

The surfaces need different deploy cadences, scaling or security headers.
