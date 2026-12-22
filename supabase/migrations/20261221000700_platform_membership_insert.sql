-- PLATFORM: the platform runtime may add tenant memberships (owner on onboarding now,
-- invitation acceptance in M2 slice 3). Grant only; changes no rows.
grant insert on platform.tenant_memberships to platform_runtime;
