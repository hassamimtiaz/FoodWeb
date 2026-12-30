# Deploy to production (Vercel + hosted Supabase, on foodweb.shop)

**Who:** the project owner, by hand. Claude never writes to the hosted database.
**Domains for the pilot:**

| Address | What it serves |
|---|---|
| `foodweb.shop` | Food Web's storefront |
| `www.foodweb.shop` | Redirects to `foodweb.shop` |
| `admin.foodweb.shop` | Restaurant admin |
| `platform.foodweb.shop` | Platform console |
| `mail.foodweb.shop` | Email sending (Resend, already verified) |

When the product gets its own domain, admin, platform and new businesses' subdomains move
there, and `foodweb.shop` stays Food Web's storefront only.

Do the steps in order. Each one says how to check it worked. Placeholders: `<ref>` is the
Supabase project ref, `<region>` its region (Project Settings → General).

---

## 0. Before you start

1. **Platform MFA isn't built.** The spec requires a second factor for platform owners
   before production. Until it is built: use a long, unique password for the platform owner
   account, keep a single platform owner, and don't onboard other businesses.
2. **Plans.**
   - **Vercel Pro.** Hobby is for non-commercial use, and its cron runs only once a day.
     The order-email retry job needs once a minute.
   - **Supabase Pro** for production. Free projects pause after a week without use; the
     current project is paused right now. Pro also has daily backups.
3. **Region.** The current project **Food Web** is in **eu-west-1 (Ireland)**. Customers are
   in Pakistan, so **ap-south-1 (Mumbai)** is closer. The project holds no business data
   yet, so now is the cheapest time to choose:
   - **Keep Ireland:** restore the paused project (step 1a) and do the clean-up (step 2).
   - **Move to Mumbai (recommended):** create a new project (step 1b) and skip step 2.
     Delete the old project afterwards.
   Whichever you choose, Vercel's function region must match it (step 7).
4. On your machine: `pnpm install`, and the Supabase CLI is logged in (`pnpm exec supabase login`).

## 1. Supabase project

**1a. Keep the existing project:** Dashboard → **Food Web** → **Restore project**. Wait until
it shows healthy.

**1b. New project in Mumbai:** Dashboard → **New project**, region **South Asia (Mumbai)**, a
strong database password saved in your password manager. Then link the repo to it:

```
pnpm exec supabase link --project-ref <new ref>
```

**Check:** `pnpm db:status` lists the migrations without an error.

## 2. Clean up the old prototype (existing project only)

The first prototype left tables in `public` and two old migrations (`20261211000000`,
`20261218000000`) in the project's history.

1. `pnpm db:status`. If those two versions appear only under *Remote*, or the query below
   shows `public` tables, follow `docs/runbooks/reset-prototype.md` steps 1–3. It checks
   nothing was added, drops the prototype objects in one transaction, and marks the two
   versions as reverted.

   ```
   pnpm exec supabase db query --remote --read-only "select count(*) from information_schema.tables where table_schema = 'public'"
   ```

2. If `db:status` shows any of our migrations already applied (from an earlier push), that's
   fine: the next step only applies the missing ones.

**Check:** `pnpm db:status` shows no remote-only versions, and the query returns 0.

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
2. **Resend:** `mail.foodweb.shop` is verified. Create a **separate production key**,
   *Sending access*, limited to `mail.foodweb.shop` (`docs/runbooks/email-and-auth.md` step 2).
3. **Supabase Auth:** `docs/runbooks/email-and-auth.md` step 4, with:
   - Site URL `https://admin.foodweb.shop`
   - Redirect URLs `https://admin.foodweb.shop/auth/confirm**` and `https://platform.foodweb.shop/auth/confirm**`
   - SMTP through Resend, sender `no-reply@mail.foodweb.shop`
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
3. **Settings → Functions → Function Region:** the same place as the database: **Dublin
   (dub1)** for Ireland, **Mumbai (bom1)** for Mumbai. Every page talks to the database
   several times, so this matters more than anything else for speed.
4. **Settings → Environment Variables**, for the **Production** environment only. Preview
   deployments must not get these, or they would read and write live data.

   | Name | Value |
   |---|---|
   | `APP_ENV` | `production` |
   | `PRODUCT_NAME` | the name to show in the admin, e.g. `Restaurant platform` |
   | `PLATFORM_BASE_DOMAIN` | `foodweb.shop` |
   | `ADMIN_HOST` | `admin.foodweb.shop` |
   | `PLATFORM_HOST` | `platform.foodweb.shop` |
   | `ADMIN_URL` | `https://admin.foodweb.shop` |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (step 6.4) |
   | `AUTH_EXPECTED_ISSUER` | `https://<ref>.supabase.co/auth/v1` |
   | `AUTH_EXPECTED_AUDIENCE` | `authenticated` |
   | `CONTROL_DATABASE_URL` | step 4 |
   | `APP_DATABASE_URL` | step 4 |
   | `APP_DEPLOYMENT_ID` | step 5 |
   | `RESEND_API_KEY` | production key (step 6.2) |
   | `EMAIL_FROM` | `Food Web <no-reply@mail.foodweb.shop>` |
   | `STORAGE_S3_ENDPOINT` | from Storage → S3 Configuration (`https://<ref>.supabase.co/storage/v1/s3`) |
   | `STORAGE_S3_REGION` | the region shown there |
   | `STORAGE_S3_ACCESS_KEY_ID` | step 6.1 |
   | `STORAGE_S3_SECRET_ACCESS_KEY` | step 6.1 |
   | `STORAGE_BUCKET` | `media` |
   | `WORKER_SECRET` | `openssl rand -hex 32` |
   | `CRON_SECRET` | the same value as `WORKER_SECRET` |

   Mark the database URLs, keys and secrets as **Sensitive**.
5. **Deploy.** `apps/web/vercel.json` adds the Cron Job that calls `/internal/outbox` every
   minute (it retries order emails; new orders send straight away without it).

**Check:** the deployment finishes. Opening the `*.vercel.app` address shows "not found";
that's expected, because the app only answers on its own domains.

## 8. Domains and DNS

1. Vercel → Project → **Settings → Domains** → add `foodweb.shop`, `www.foodweb.shop`,
   `admin.foodweb.shop` and `platform.foodweb.shop`. Edit `www.foodweb.shop` → **Redirect
   to** `foodweb.shop` (permanent).
2. At the DNS provider for `foodweb.shop`, add the records Vercel shows for each:
   - `foodweb.shop`: an **A** record to Vercel's IP
   - `www`, `admin`, `platform`: **CNAME** records to the project's CNAME target
   Keep the nameservers where they are. Don't touch the Resend records under
   `mail.foodweb.shop`. No wildcard is needed for the pilot.
3. Wait until Vercel shows every domain **Valid Configuration** with a certificate.

**Check:** `https://admin.foodweb.shop/login` and `https://platform.foodweb.shop/login`
show the sign-in pages. `https://foodweb.shop` shows "not found" until step 10.

## 9. First platform owner

Follow `docs/runbooks/platform-owner.md`, with the issuer
`https://<ref>.supabase.co/auth/v1`. Then sign in at `https://platform.foodweb.shop`.

## 10. Set up Food Web

1. **Platform console → New business:** name `Food Web`, address `foodweb`, currency PKR,
   time zone Asia/Karachi. It gets the automatic address `foodweb.foodweb.shop`.
2. **Invite the owner** from the business page; the email comes from `mail.foodweb.shop`.
   Open it, create the account, confirm the email, accept.
3. **In the admin (`admin.foodweb.shop`):** branding and logo, contact details, the branch
   address, hours and order methods, the menu with photos, and alert addresses on Settings →
   Notifications. Your local data doesn't move to production; enter the real data here.
4. **Make `foodweb.shop` the storefront address.** The custom-domain screens (DOM-002)
   aren't built yet, so attach it in the SQL Editor, only after step 8 shows `foodweb.shop`
   valid:

   ```sql
   begin;
   update platform.tenant_domains set is_primary = false
    where tenant_id = (select id from platform.tenants where slug = 'foodweb');
   insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
   select id, 'foodweb.shop', 'custom', 'active', true, true, now() from platform.tenants where slug = 'foodweb';
   update platform.tenants set routing_revision = routing_revision + 1 where slug = 'foodweb';
   commit;
   ```

   Links in the admin, emails and the publish page now use `foodweb.shop`.
5. **Get ready to open → Publish storefront** (as the owner).

## 11. Check everything

- [ ] `https://foodweb.shop` shows the branded menu; `www` redirects to it
- [ ] Place a test order with your own email: the confirmation and the staff alert both arrive
- [ ] Accept and complete it in the admin; tracking updates; record the cash; print the receipt
- [ ] Upload an item photo: it shows on the storefront
- [ ] Forgot password works on admin and platform
- [ ] Vercel → **Cron Jobs**: `/internal/outbox` runs every minute with status 200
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
