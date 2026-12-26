# ADR-020: Owner invitations sent directly through Resend until the outbox exists

**Date:** 2026-12-23 · **Status:** Accepted, temporary (until the outbox and worker, spec 14.2)

## Context

Spec 8.1 and 16.2 have the platform invite each new business owner by email, through the
transactional outbox and a background worker. Neither exists yet, and there is one pilot
customer. Supabase Auth's own "invite user" call needs the service-role key, which request
code must never use, and Supabase's built-in email sender is rate-limited and meant only for
testing.

## Decision

- **Invitations** follow the spec exactly: `platform.invitations` stores a SHA-256 hash of a
  random 32-byte token, the intended email, the role, a 7-day expiry, and who invited. One
  open invitation per business, role and email (partial unique index). A new invite revokes
  the open one. Accepting needs a signed-in account whose email the Auth server reports as
  confirmed (`getUser().email_confirmed_at`, not a token claim) and equal to the intended
  email. Lock, check, membership, redemption and audit happen in one transaction.
- **Delivery:** the email is sent **straight after** the invitation is committed, not via an
  outbox. The result is recorded on the invitation (`email_sent_at` or
  `email_error_redacted`). A failed send never undoes the invitation.
- **Provider:** Resend's REST API through a small `Mailer` interface in `packages/core`. No
  SDK. Errors are reduced to the HTTP status; provider responses are never stored.
- **Copy link backup:** the operator who creates an invite sees its link once, to share by
  hand. It isn't stored, so it can't be shown again; sending a new invite replaces it.
- **Test safety:** the mailer never sends to reserved domains (`.test`, `.invalid`,
  `.example`, `.localhost`). Fixtures and tests use `@example.test`.
- **Configuration:** `RESEND_API_KEY`, `EMAIL_FROM` and `ADMIN_URL`. Optional in development
  (without them the link is shown to copy), required in staging and production. The sender
  domain is configuration only: the pilot sends from a Food Web subdomain, and moving to the
  product's own domain is a config and DNS change.
- **Owner accounts** are created on the invite page with Supabase's normal sign-up. Where
  the Auth project confirms email (production), its confirmation link returns to
  `/auth/confirm` on the admin host, then to the invite.

## Consequences

- If the process stops between committing the invitation and sending the email, the
  invitation shows "Not sent" and the operator sends a new one. No automatic retry.
- When the outbox and worker land, invite emails move to it (event `tenant.invited`) and the
  direct call is removed. Staff invitations by owners will use the same service.
- `DEV_INSTANT_OWNER` and its `password123` owner logins are removed.
