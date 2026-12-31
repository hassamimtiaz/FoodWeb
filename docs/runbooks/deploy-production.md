# Deploy to production (Vercel + hosted Supabase, on foodweb.store)

**Who:** the project owner, by hand. Claude never writes to the hosted database.
**Domains for the pilot:**

| Address | What it serves |
|---|---|
| `foodweb.store` | Food Web's storefront |
| `www.foodweb.store` | Redirects to `foodweb.store` |
| `admin.foodweb.store` | Restaurant admin |
| `platform.foodweb.store` | Platform console |
| `mail.foodweb.store` | Email sending (Resend, already verified) |

When the product gets its own domain, admin, platform and new businesses' subdomains move
there, and `foodweb.store` stays Food Web's storefront only.

Do the steps in order. Each one says how to check it worked. Placeholders: `<ref>` is the
Supabase project ref, `<region>` its region (Project Settings → General).

---

## 0. Before you start

1. **Platform MFA isn't built.** The spec requires a second factor for platform owners
   before production. Until it is built: use a long, unique password for the platform owner
   account, keep a single platform owner, and don't onboard other businesses.
2. **Free plans: Vercel Hobby and Supabase Free** (the project owner's choice). What that means:
   - Vercel's own cron isn't used (Hobby runs it once a day). The order-email safety net runs
     on **Supabase Cron** instead (step 9a), free on every plan.
   - Vercel's terms describe Hobby as for personal, non-commercial use; check them, and move
     to Pro if Vercel asks.
   - Supabase Free projects can be paused after a period of low activity, and have no daily
     backups. Check the project status now and then; restore it from the dashboard if it
     pauses. Export important data yourself until there's a paid plan.
3. **Region.** The production project is **Food Web** (`jfcwjprlkrvpxyyofgqp`) in
   **ap-south-1 (Mumbai)**, close to customers in Pakistan. Vercel's function region must
   match it: **Mumbai (bom1)** (step 7).
4. On your machine: `pnpm install`, and the Supabase CLI is logged in (`pnpm exec supabase login`).

## 1. Supabase project

Created on 2026-12-30 in Mumbai. Link the repo to it (it may ask for the database password):

```
pnpm exec supabase link --project-ref jfcwjprlkrvpxyyofgqp
```

**Check:** `pnpm db:status` lists the migrations without an error.

## 2. Clean up the old prototype: not needed

The prototype lived in the first project (`mkdfkfpnfsijdebnpbyc`, Ireland), which has been
replaced. The new project starts empty. (`docs/runbooks/reset-prototype.md` is kept for the
record only.)

## 3. Apply the migrations

```
pnpm db:check     # dry run: lists what will be applied
pnpm db:push      # applies them
```

This applies all 20 files in `supabase/migrations/`, from `20261221000100_platform_registry`
to `20270106000100_app_inventory_stock`. They only create schemas, tables, roles, grants and
policies. They hold no business data and no test data. Never run `pnpm db:reset:local`,
`pnpm test:db`, `pnpm test:e2e` or the test fixtures against production; they only target
the local stack.

**Check:** `pnpm db:status` shows every version both *Local* and *Remote*.

## 4. Runtime database logins

Follow `docs/runbooks/production-runtime-logins.md`: create `app_runtime_login` and
`platform_runtime_login` with two long random passwords.

Build the two connection strings from Dashboard → **Connect** → **Transaction pooler**
(port **6543**, right for serverless). Replace the user and password:

```
CONTROL_DATABASE_URL=postgresql://platform_runtime_login.<ref>:<password 2>@<pooler host>:6543/postgres?sslmode=require&uselibpqcompat=true
APP_DATABASE_URL=postgresql://app_runtime_login.<ref>:<password 1>@<pooler host>:6543/postgres?sslmode=require&uselibpqcompat=true
```

- The user is `<login>.<ref>`: the pooler needs the project ref after the login name.
- `sslmode=require&uselibpqcompat=true` keeps the connection encrypted. Without
  `uselibpqcompat`, the Postgres driver also checks the certificate against public
  authorities, which Supabase's pooler certificate isn't signed by, and every connection fails.
- The app refuses to start if either string uses `postgres` or `supabase_admin`.

## 5. Register the deployment

Follow `docs/runbooks/register-deployment.md`, with your `<ref>` and `<region>`, and
`schema_version` `'20270106000100'`. Keep the returned `id`; it becomes `APP_DEPLOYMENT_ID`.

## 6. Storage, email sender and Auth

1. **Media bucket and S3 keys:** `docs/runbooks/media-storage.md` steps 1–2 (private `media`
   bucket, 5 MB, JPEG/PNG/WebP; one S3 access key).
2. **Resend:** `mail.foodweb.store` is verified. Create a **separate production key**,
   *Sending access*, limited to `mail.foodweb.store` (`docs/runbooks/email-and-auth.md` step 2).
3. **Supabase Auth:** `docs/runbooks/email-and-auth.md` step 4, with:
   - Site URL `https://admin.foodweb.store`
   - Redirect URLs `https://admin.foodweb.store/auth/confirm**` and `https://platform.foodweb.store/auth/confirm**`
   - SMTP through Resend, sender `no-reply@mail.foodweb.store`
   - Templates: Confirm signup (`confirmation.html`), Reset password (`recovery.html`),
     Password changed notification (`password-changed.html`)
4. **Keys for the app:** Dashboard → Project Settings → **API Keys**: copy the *publishable*
   key (`sb_publishable_…`). Never use the secret or service-role key in the app.

## 7. Vercel project

1. **Import the Git repository:** Vercel → **Add New → Project** → the repo.
   - **Root Directory:** `apps/web`. Vercel detects the pnpm workspace and installs from the
     repo root, which `@repo/core` needs. Leave *Include files outside the root directory* on.
   - **Framework:** Next.js. Install and build commands: leave the defaults.
2. **Settings → General → Node.js Version:** **24.x** (the repo requires Node 24).
3. **Settings → Functions → Function Region:** **Mumbai (bom1)**, the same place as the
   database. Every page talks to the database several times, so this matters more than
   anything else for speed.
4. **Settings → Environment Variables**, for the **Production** environment only. Preview
   deployments must not get these, or they would read and write live data.

   | Name | Value |
   |---|---|
   | `APP_ENV` | `production` |
   | `PRODUCT_NAME` | the name to show in the admin, e.g. `Restaurant platform` |
   | `PLATFORM_BASE_DOMAIN` | `foodweb.store` |
   | `ADMIN_HOST` | `admin.foodweb.store` |
   | `PLATFORM_HOST` | `platform.foodweb.store` |
   | `ADMIN_URL` | `https://admin.foodweb.store` |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (step 6.4) |
   | `AUTH_EXPECTED_ISSUER` | `https://<ref>.supabase.co/auth/v1` |
   | `AUTH_EXPECTED_AUDIENCE` | `authenticated` |
   | `CONTROL_DATABASE_URL` | step 4 |
   | `APP_DATABASE_URL` | step 4 |
   | `APP_DEPLOYMENT_ID` | step 5 |
   | `RESEND_API_KEY` | production key (step 6.2) |
   | `EMAIL_FROM` | `Food Web <no-reply@mail.foodweb.store>` |
   | `STORAGE_S3_ENDPOINT` | from Storage → S3 Configuration (`https://<ref>.supabase.co/storage/v1/s3`) |
   | `STORAGE_S3_REGION` | the region shown there |
   | `STORAGE_S3_ACCESS_KEY_ID` | step 6.1 |
   | `STORAGE_S3_SECRET_ACCESS_KEY` | step 6.1 |
   | `STORAGE_BUCKET` | `media` |
   | `WORKER_SECRET` | `openssl rand -hex 32`; also saved in Supabase Vault in step 9a |

   Mark the database URLs, keys and secrets as **Sensitive**.

   The build runs through Turborepo, which hides any variable not listed under
   `tasks.build.env` in `turbo.json`. Every variable above is listed there. A new variable
   must be added to both Vercel and `turbo.json`, or the build fails with "Invalid or missing
   environment variables".
5. **Deploy.**

**Check:** the deployment finishes. Opening the `*.vercel.app` address shows "not found";
that's expected, because the app only answers on its own domains.

## 8. Domains and DNS

1. Vercel → Project → **Settings → Domains** → add `foodweb.store`, `www.foodweb.store`,
   `admin.foodweb.store` and `platform.foodweb.store`. Edit `www.foodweb.store` → **Redirect
   to** `foodweb.store` (permanent).
2. At the DNS provider for `foodweb.store`, add the records Vercel shows for each:
   - `foodweb.store`: an **A** record to Vercel's IP
   - `www`, `admin`, `platform`: **CNAME** records to the project's CNAME target
   Keep the nameservers where they are. Don't touch the Resend records under
   `mail.foodweb.store`. No wildcard is needed for the pilot.
3. Wait until Vercel shows every domain **Valid Configuration** with a certificate.

**Check:** `https://admin.foodweb.store/login` and `https://platform.foodweb.store/login`
show the sign-in pages. `https://foodweb.store` shows "not found" until step 10.

## 9. First platform owner

Follow `docs/runbooks/platform-owner.md`, with the issuer
`https://<ref>.supabase.co/auth/v1`. Then sign in at `https://platform.foodweb.store`.

## 9a. Schedule the order-email safety net (Supabase Cron)

New-order emails go out straight away. This run, every 2 minutes, retries emails that failed
and sends any that were missed (see `docs/runbooks/order-notifications.md`). Do it once
`https://admin.foodweb.store/login` works.

1. Supabase Dashboard → **Integrations → Vault** → *Add new secret*, twice:
   - name `outbox_worker_url`, value `https://admin.foodweb.store/internal/outbox`
   - name `outbox_worker_secret`, value: the same as Vercel's `WORKER_SECRET`
2. SQL Editor → paste and run `supabase/ops/20261231_outbox_schedule.sql`. It turns on
   `pg_cron` and `pg_net`, refuses to continue if a secret is missing, and schedules two
   jobs: `outbox-run` every 2 minutes, and a daily clean-up of Cron's run log.

**Check** after a few minutes, in the SQL Editor:

```sql
select status_code, content, created from net._http_response order by created desc limit 3;
```

Each row should show `200` and counts like `{"tenants":1,"claimed":0,...}`. A `401` means the
two secrets don't match; fix the Vault value (no rescheduling needed).

## 10. Set up Food Web

1. **Platform console → New business:** name `Food Web`, address `foodweb`, currency PKR,
   time zone Asia/Karachi. It gets the automatic address `foodweb.foodweb.store`.
2. **Invite the owner** from the business page; the email comes from `mail.foodweb.store`.
   Open it, create the account, confirm the email, accept.
3. **In the admin (`admin.foodweb.store`):** branding and logo, contact details, the branch
   address, hours and order methods, the menu with photos, and alert addresses on Settings →
   Notifications. Your local data doesn't move to production; enter the real data here.
4. **Make `foodweb.store` the storefront address.** The custom-domain screens (DOM-002)
   aren't built yet, so attach it in the SQL Editor, only after step 8 shows `foodweb.store`
   valid:

   ```sql
   begin;
   update platform.tenant_domains set is_primary = false
    where tenant_id = (select id from platform.tenants where slug = 'foodweb');
   insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
   select id, 'foodweb.store', 'custom', 'active', true, true, now() from platform.tenants where slug = 'foodweb';
   update platform.tenants set routing_revision = routing_revision + 1 where slug = 'foodweb';
   commit;
   ```

   Links in the admin, emails and the publish page now use `foodweb.store`.
5. **Get ready to open → Publish storefront** (as the owner).

## 11. Check everything

- [ ] `https://foodweb.store` shows the branded menu; `www` redirects to it
- [ ] Place a test order with your own email: the confirmation and the staff alert both arrive
- [ ] Accept and complete it in the admin; tracking updates; record the cash; print the receipt
- [ ] Upload an item photo: it shows on the storefront
- [ ] Forgot password works on admin and platform
- [ ] Supabase: `net._http_response` shows `200` every 2 minutes (step 9a)
- [ ] Settings → Notifications shows no failed emails
- [ ] Reports and the CSV downloads show the test order
- [ ] Cancel the test order (or leave it; it only affects your own reports)

## Afterwards

- **Updates:** push to the production branch and Vercel deploys. Apply any new migration
  with `pnpm db:check` and `pnpm db:push` **before** deploying code that needs it.
  Migrations only add things unless their notes say otherwise.
- **Rollback:** Vercel → Deployments → *Instant Rollback* to the previous one.
- **Still open before more businesses join:** platform MFA, custom-domain screens with
  verification, shared rate limits (they're per server instance today), and a tested
  backup restore (M5).
