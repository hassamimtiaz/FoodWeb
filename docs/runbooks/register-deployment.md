# Register the production deployment

**When:** once, after the migrations are applied to production and before the first
business is created. **Who:** the project owner.

New businesses are placed on a registered, ready, shared deployment (spec 9.1, 16.1).
For the MVP the hosted Supabase project is that deployment. The app finds it by its id,
`APP_DEPLOYMENT_ID`, and refuses to create businesses if the row is missing or not ready.

1. In the Supabase SQL Editor of the production project, run (replace `<project-ref>`
   and the region with your project's values, from Project Settings → General):

   ```sql
   insert into platform.deployments
     (name, kind, environment, project_ref, region, db_secret_ref, storage_secret_ref, schema_version, status)
   values
     ('shared-pool-001', 'shared', 'production', '<project-ref>', '<region>',
      'env:APP_DATABASE_URL', 'env:STORAGE', '20261221000600', 'ready')
   returning id;
   ```

   `db_secret_ref` and `storage_secret_ref` name where the secrets live (the app's
   environment), never the secrets themselves.

2. Copy the returned `id` into the app's production environment as `APP_DEPLOYMENT_ID`.
3. Set `PLATFORM_BASE_DOMAIN` to the domain storefront subdomains live under (for
   example `example.com` gives `foodweb.example.com`), and point a wildcard DNS record
   with TLS at the app. Custom domains come in M3.

Undo (only if no business uses it yet): `update platform.deployments set status = 'retired' where id = '<id>';`
