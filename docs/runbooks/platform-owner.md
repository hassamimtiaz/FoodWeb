# Create the first platform owner

**When:** once per environment, before using the platform console. **Who:** the project owner.

Platform owners sign in at the platform host (`PLATFORM_HOST`) and onboard businesses.
Nobody becomes a platform owner by signing up: the role is granted here, by hand.
Locally, `pnpm db:reset:local` does this for you (`PLATFORM_OWNER_EMAIL` to choose the email).

1. Supabase Dashboard → Authentication → Users → **Add user** → *Create new user*.
   Enter your email and a strong password; tick *Auto Confirm User*.
2. Copy the new user's **UID** from the users list.
3. In the SQL Editor, run (replace both values; the issuer must equal the app's
   `AUTH_EXPECTED_ISSUER`, which is `https://<project-ref>.supabase.co/auth/v1`):

   ```sql
   with identity as (
     insert into platform.identities (auth_issuer, auth_subject, email)
     values ('https://<project-ref>.supabase.co/auth/v1', '<user UID>', lower('<your email>'))
     on conflict (auth_issuer, auth_subject) do update set email = excluded.email
     returning id
   )
   insert into platform.platform_memberships (identity_id, role)
   select id, 'owner' from identity
   on conflict (identity_id) do update set role = 'owner', status = 'active';
   ```

4. Sign in at the platform host. The console opens on **Businesses**.

Remove access later: `update platform.platform_memberships set status = 'disabled' where identity_id = '<identity id>';`

Platform sign-in will also require a second factor (MFA) before wider use (spec 6.1);
that is a separate step.
