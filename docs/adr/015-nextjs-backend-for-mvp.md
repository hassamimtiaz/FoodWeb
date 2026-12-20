# ADR-015: Next.js as the backend for the MVP; NestJS later

**Date:** 2026-12-21 · **Status:** Accepted · **Temporarily replaces:** ADR-004

## Context

ADR-004 puts business APIs in a NestJS modular monolith. For the pilot, with Food Web as
the only customer, a second hosted service adds cost and operational work before it adds
value. The specification (section 3) allows a simpler shared-only MVP if recorded in an ADR.

## Decision

- Next.js server code (Server Actions, Route Handlers, server components) is the backend.
- All business logic and data access live in `packages/core`, which has **no Next.js
  imports**. Next.js only parses input, checks the session and calls core.
- The security model is the specification's, unchanged: private `platform` and `app`
  schemas, restricted runtime roles, `tenantTransaction()` with transaction-local tenant
  context, RLS that fails closed, composite tenant foreign keys (ADR-006, ADR-008).
- The browser never calls the Supabase Data API for business data. Supabase is used from
  the browser only for Auth.

We do **not** adopt the alternative model (browser Data API with user JWTs and RLS), so no
mixing of the two security models.

## Consequences

- Moving to NestJS later means wrapping `packages/core` services in controllers and
  replacing the Next.js server calls with HTTP calls. The schema, roles and isolation
  tests do not change.
- Next.js on serverless needs a connection pooler. Use the Supabase pooler and keep pool
  sizes small.
- Background work (outbox worker) is deferred. MVP order alerts use WhatsApp click-to-chat.

## Revisit when

A second client (POS, mobile app), a dedicated database deployment, or background jobs
that need a long-running process.
