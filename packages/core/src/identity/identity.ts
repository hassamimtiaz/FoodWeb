import type pg from "pg";
import { AppError } from "../errors";

/** Claims from an already verified Supabase Auth token (signature, issuer, audience, expiry). */
export type VerifiedClaims = { issuer: string; subject: string; email: string | null };

export type Principal = { identityId: string; email: string | null; isPlatformOwner: boolean };

type Row = { id: string; status: string; email: string | null; platform_role: string | null };

const SELECT = `
  select i.id, i.status, i.email, pm.role as platform_role
  from platform.identities i
  left join platform.platform_memberships pm on pm.identity_id = i.id and pm.status = 'active'
  where i.auth_issuer = $1 and i.auth_subject = $2`;

/**
 * Maps a verified token to a stable internal identity, recording it on first sign-in
 * (spec 6.1). Runs on every request, so it only writes when something changed.
 * Disabled identities are refused.
 */
export async function resolvePrincipal(platform: pg.Pool, claims: VerifiedClaims): Promise<Principal> {
  const email = claims.email?.toLowerCase() ?? null;
  const key = [claims.issuer, claims.subject];

  let row = (await platform.query<Row>(SELECT, key)).rows[0];
  if (!row) {
    // A concurrent first sign-in may insert it too; either way the next read finds it.
    await platform.query(
      `insert into platform.identities (auth_issuer, auth_subject, email) values ($1, $2, $3)
       on conflict (auth_issuer, auth_subject) do nothing`,
      [...key, email],
    );
    row = (await platform.query<Row>(SELECT, key)).rows[0];
  } else if (email && row.email !== email) {
    await platform.query(
      `update platform.identities set email = $3, updated_at = now() where auth_issuer = $1 and auth_subject = $2`,
      [...key, email],
    );
    row = { ...row, email };
  }

  if (!row) throw new Error("resolvePrincipal: identity was not recorded");
  if (row.status !== "active") throw new AppError("IDENTITY_DISABLED", "This account has been disabled.");
  return { identityId: row.id, email: row.email, isPlatformOwner: row.platform_role === "owner" };
}
