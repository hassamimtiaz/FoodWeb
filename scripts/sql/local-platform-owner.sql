-- LOCAL DEVELOPMENT ONLY. Creates one platform owner to sign in to the platform console.
-- Variables (set by scripts/db-reset-local.mjs): owner_email, owner_password.
-- Production: docs/runbooks/platform-owner.md.
with u as (
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  )
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
          :'owner_email', extensions.crypt(:'owner_password', extensions.gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '')
  returning id, email
),
auth_identity as (
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), id, id::text, 'email',
         jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now()
  from u
),
identity as (
  -- Recorded as it would be on first sign-in, with the local Auth server as issuer.
  insert into platform.identities (auth_issuer, auth_subject, email)
  select 'http://127.0.0.1:54321/auth/v1', id::text, email from u
  returning id
)
insert into platform.platform_memberships (identity_id, role)
select id, 'owner' from identity;
