# ADR-017: Environments

**Date:** 2026-12-21 · **Status:** Accepted · **Refines:** ADR-002

## Decision

| Environment | Database | Who changes it |
|---|---|---|
| Local | Supabase in Docker (`pnpm db:start`) | Anyone; `pnpm db:reset:local` rebuilds it |
| Production | The hosted project `jfcwjprlkrvpxyyofgqp` in ap-south-1 (Mumbai), created 2026-12-30 to replace the first project (`mkdfkfpnfsijdebnpbyc`, eu-west-1), which held only the prototype | The project owner only, with `pnpm db:push` |

- Every migration and isolation test runs locally first.
- Coding agents never write to the hosted database: no `db push`, no `db reset --remote`,
  no write queries. Read-only checks are allowed.
- There is no staging project yet. Add one before onboarding a second, external business
  (spec 4.2, M5).
- The prototype's tables in the hosted `public` schema are removed once
  (`docs/runbooks/reset-prototype.md`).
