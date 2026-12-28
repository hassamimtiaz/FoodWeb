# Media storage in production (ADR-021)

The project owner does this once per hosted project, before item photos are used there.
Nothing here changes the database. Locally, nothing is needed: `pnpm db:start` and
`pnpm db:reset:local` create the bucket, and `apps/web/.env.local` holds the local keys.

## 1. Create the private bucket

Supabase Dashboard → **Storage** → **New bucket**:

- Name: `media`
- **Public bucket: off**
- Restrict file size: **5 MB**
- Allowed MIME types: `image/jpeg, image/png, image/webp`

Don't add Storage policies for `anon` or `authenticated`: browsers never reach this bucket
directly, only through one-time links the server signs.

## 2. Create S3 access keys

Dashboard → **Storage** → **S3 Configuration**:

1. Make sure the S3 connection is enabled. Note the **Endpoint** and **Region** shown there.
2. **New access key**, description e.g. `web app media`. Copy the key id and secret now;
   the secret is shown once.

These keys reach file storage only, but they bypass Storage's access rules: treat them like
a password. Never put them in a file in the repository, a `NEXT_PUBLIC_` variable, chat or
a screenshot.

## 3. Set the app's environment (production host)

```
STORAGE_S3_ENDPOINT=<Endpoint from step 2, https://...supabase.co/storage/v1/s3>
STORAGE_S3_REGION=<Region from step 2>
STORAGE_S3_ACCESS_KEY_ID=<key id>
STORAGE_S3_SECRET_ACCESS_KEY=<secret>
STORAGE_BUCKET=media
```

The app refuses to start without them, and outside development the endpoint must be https.

## 4. Check

Sign in to the restaurant admin, open a menu item, upload a photo. It should preview, save
and show as a thumbnail in the menu list. In the Dashboard, the file appears under
`media/tenants/<business id>/menu/` as a `.webp`, and nothing stays under `uploads/`.

## Rotating the keys

Create a new access key, update the four variables, redeploy, then delete the old key.
