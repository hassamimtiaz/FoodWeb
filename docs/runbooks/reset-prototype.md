# Remove the prototype from the production database

**When:** once, before applying the new migrations. **Who:** the project owner.

The first prototype created 17 tables, 17 functions, 7 types, the `citext` extension and a
trigger on `auth.users` in the `public` schema. On 2026-12-21 the tables were empty and
there were no users.

1. Check nothing has been added since (should show 0, 0):

   ```
   pnpm exec supabase db query --remote --read-only "select (select count(*) from public.tenants) tenants, (select count(*) from auth.users) users"
   ```

2. Remove the prototype objects. One transaction; if anything fails, nothing changes:

   ```
   pnpm exec supabase db query --remote --file supabase/ops/20261221_drop_prototype_public_schema.sql
   ```

3. Mark the two old migrations as reverted, so the CLI stops expecting their files:

   ```
   pnpm exec supabase migration repair --remote --status reverted 20261211000000 20261218000000
   ```

4. Check, then apply the new migrations:

   ```
   pnpm db:status
   pnpm db:check
   pnpm db:push
   ```

Step 2 was tested against the exact prototype migrations (the old `20261211000000` and `20261218000000` files): it removes
those objects and nothing else, and is safe to run twice.
