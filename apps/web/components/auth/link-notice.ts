/**
 * The note on a sign-in page after a sign-up email link failed (lib/auth/confirm.ts).
 * Only a well-formed reference is shown, so the address can't put other text on the page.
 */
export function linkNotice(params: { link?: string | string[]; ref?: string | string[] }): string | undefined {
  if (params.link !== "failed") return undefined;
  const ref = typeof params.ref === "string" && /^[0-9A-F]{8}$/.test(params.ref) ? ` Reference ${params.ref}.` : "";
  return `That email link didn't work: it may have expired or been used already. If you confirmed your email before, sign in. Otherwise open the newest email we sent, or ask for a new invitation.${ref}`;
}
