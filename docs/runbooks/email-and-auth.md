# Set up email and owner sign-up

**When:** once per environment, before inviting the first owner. **Who:** the project owner.

Invitations are emailed through Resend (ADR-020). Owners then create their account on the
invite page, and Supabase confirms their email. Both need the steps below. Locally, nothing
here is required: without a Resend key the platform console shows the invite link to copy,
and local Supabase doesn't ask for email confirmation.

## 1. Resend: sending domain

Use a subdomain, so the main domain's email reputation is never affected. For the pilot:
`mail.foodweb.store`. When the product has its own domain, repeat this with that domain and
change `EMAIL_FROM`; nothing else changes.

1. Resend → **Domains** → **Add domain** → `mail.foodweb.store`.
2. Add the DNS records Resend shows (SPF/MX on `send.mail…`, DKIM, optional DMARC) at the
   domain's DNS provider. Wait until Resend shows **Verified**.

## 2. Resend: API keys

1. Resend → **API Keys** → **Create API key**. Permission: **Sending access**, domain:
   `mail.foodweb.store`. Make one key for production and a separate one for local testing.
2. Never paste a key into chat, code or a committed file. Put it only in the environment.

## 3. App environment (production host)

```
ADMIN_URL=https://admin.<platform domain>     # origin of ADMIN_HOST, https
RESEND_API_KEY=re_...                          # production key
EMAIL_FROM=Food Web <no-reply@mail.foodweb.store>
```

The app refuses to start outside development without these. Locally, add the local key and
`EMAIL_FROM` to `apps/web/.env.local` to try real emails (send to your own address; test
addresses ending in `.test` are never sent).

## 4. Supabase Auth (production project, Dashboard)

1. **Authentication → Sign In / Providers → Email:** *Allow new users to sign up* on, *Confirm
   email* on. (Signing up gives no access by itself; only an accepted invite does.)
2. **Authentication → URL Configuration:**
   - *Site URL:* `https://admin.<platform domain>`
   - *Redirect URLs:* add `https://admin.<platform domain>/auth/confirm**` and
     `https://platform.<platform domain>/auth/confirm**` (the `**` lets the sign-up link carry
     `?next=<invite page>`; the platform one is for password reset on the platform console)
3. **Authentication → Emails → SMTP Settings:** enable custom SMTP with Resend, so
   confirmation emails aren't limited by Supabase's test sender:
   host `smtp.resend.com`, port `465`, username `resend`, password = a Resend **sending** key,
   sender `no-reply@mail.foodweb.store`, sender name of your choice.
4. **Authentication → Emails → Templates → Reset password:** subject `Reset your password`;
   paste the body of `supabase/templates/recovery.html` (it links back to our own
   `/auth/confirm` with a one-time `token_hash`, so the link works on any device). The default
   template doesn't, and reset links would fail.
5. **Authentication → Emails → Templates → Confirm signup:** subject `Confirm your email`;
   paste the body of `supabase/templates/confirmation.html`. Like the reset email, its link
   comes back to our `/auth/confirm` with a one-time `token_hash`, so a new owner can confirm
   on their phone even if they signed up on a computer. (Local Supabase doesn't ask for
   confirmation, so this template is only exercised in production: check it in step 5.)
6. **Authentication → Emails → Notifications → Password changed:** turn it on, subject
   `Your password was changed`, body from `supabase/templates/password-changed.html`.
7. **Authentication → Sign In / Providers → Email:** *Email OTP expiration* 3600 seconds (reset
   links work for 1 hour, as the email says).

The local stack reads the same templates and redirect URLs from `supabase/config.jsonc`; after
changing them, restart it (`pnpm db:stop`, then `pnpm db:start`; data is kept).

## 5. Check

1. In the platform console, open a business with no owner → **Send invite** to an address
   you can read. The Owner card shows *Email: Sent …*.
2. Open the email's link → create the account → confirm from the second email → you land
   back on the invite, accept, and open the business.

3. **Forgot password:** on `https://admin.<platform domain>/login`, press *Forgot password?*,
   enter your email, open the link (on your phone is fine), set a new password. You land
   signed in, and a *Your password was changed* email arrives. Opening the same link again
   says it has expired. Repeat once on the platform console.

If the Owner card shows *Email provider refused the message (HTTP 403)*, the key or domain is
wrong; *(HTTP 422)* usually means `EMAIL_FROM` isn't on the verified domain.
