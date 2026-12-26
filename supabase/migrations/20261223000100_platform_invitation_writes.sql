-- PLATFORM: owner invitations (spec 8.1, 9.1 invitations; M2 slice 3).
-- Adds two nullable columns, one partial unique index and grants. Changes no existing rows.

-- Email delivery result, shown to platform operators. Safe text only: no tokens, links or
-- provider keys.
alter table platform.invitations
  add column email_sent_at timestamptz,
  add column email_error_redacted text check (length(email_error_redacted) <= 300);

-- At most one open invitation per business, role and email. Creating a new one revokes the
-- old one first, in the same transaction.
create unique index invitations_one_open_idx
  on platform.invitations (tenant_id, target_role, intended_email)
  where redeemed_at is null and revoked_at is null;

-- The platform runtime creates invitations, revokes and redeems them, and records delivery.
-- It can't change who an invitation is for, its role, token hash or expiry.
grant insert on platform.invitations to platform_runtime;
grant update (redeemed_at, redeemed_by, revoked_at, email_sent_at, email_error_redacted)
  on platform.invitations to platform_runtime;
