-- TEST CLEANUP, LOCAL ONLY. Lists Storage objects that belong to test businesses, so
-- scripts/test-fixtures.mjs can delete the files before test-fixtures-clean.sql deletes the
-- rows. "Test business" means the same as in test-fixtures-clean.sql.
with test_identities as (
  select i.id
  from platform.identities i
  where i.email like '%@example.test'
     or i.auth_issuer <> 'http://127.0.0.1:54321/auth/v1'
     or not exists (select 1 from auth.users u where u.id::text = i.auth_subject)
), test_tenants as (
  -- The fixture ids always count, even after an earlier cleanup removed their rows.
  select unnest(array['00000000-0000-4000-a000-00000000000a', '00000000-0000-4000-a000-00000000000b',
                      '00000000-0000-4000-a000-00000000000c']) as id
  union
  select t.id::text from platform.tenants t where t.created_by in (select id from test_identities)
)
select o.name
from storage.objects o
where o.bucket_id = 'media'
  and split_part(o.name, '/', 1) = 'tenants'
  and split_part(o.name, '/', 2) in (select id from test_tenants);
