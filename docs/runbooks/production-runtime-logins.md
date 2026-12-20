# Create the runtime database logins in production

**When:** before the app first connects to production (M1). **Who:** the project owner.

The app connects as restricted logins, never as `postgres` (spec 6.4, 10.4). Migrations
create the NOLOGIN roles `app_runtime` and `platform_runtime`; the logins and their
passwords are created here, by hand, so no password is ever in git.

1. Generate two long random passwords in your password manager.
2. In the Supabase SQL Editor, run (with your passwords):

   ```sql
   create role app_runtime_login login inherit nobypassrls password '<password 1>';
   grant app_runtime to app_runtime_login;
   create role platform_runtime_login login inherit nobypassrls password '<password 2>';
   grant platform_runtime to platform_runtime_login;
   ```

3. Store the connection strings only in the hosting provider's secret settings.
   The exact pooler address comes from Project Settings → Database (details in M1).
