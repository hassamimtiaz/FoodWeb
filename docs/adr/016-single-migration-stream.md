# ADR-016: One migration stream for both planes while there is one project

**Date:** 2026-12-21 · **Status:** Accepted

## Context

The specification (18.1, 18.4) keeps separate control-plane and data-plane migration
streams so data-only deployments can receive just the `app` schema. There is currently one
Supabase project, and the Supabase CLI manages one migrations folder per project.

## Decision

- All migrations live in `supabase/migrations`, applied with the Supabase CLI.
- Each migration touches **one plane only** and says so in its name:
  `<timestamp>_platform_<name>.sql` or `<timestamp>_app_<name>.sql`.
- No foreign keys or joins between `platform` and `app` (spec 4.4).
- `supabase/full_schema.sql` is generated from the migrations (`pnpm db:schema`) for
  setting up a new, empty project.

## Consequences

When the first data-only deployment is added, the `app_*` files can be split into their
own stream without rewriting them.
