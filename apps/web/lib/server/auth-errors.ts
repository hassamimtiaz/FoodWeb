import "server-only";
import { randomBytes } from "node:crypto";

// Supabase Auth failures, explained to the person and traceable by whoever runs the platform.
// Each failure gets a short reference that is shown on screen and written to the server log
// with Auth's own code, status and message, so "Reference 3F9A1C2B" can be searched for in the
// hosting logs (Vercel → Logs). Never logged: emails, passwords, tokens.
// Flow-specific outcomes (wrong password, weak password, account exists) stay in each action;
// this covers what's left, mostly configuration and outages.

export type AuthFlow = "sign-in" | "invite sign-up" | "password reset email" | "password update" | "email link";

type AuthErrorLike = { code?: string; status?: number; name?: string; message?: string };

const asAuthError = (e: unknown): AuthErrorLike =>
  typeof e === "object" && e !== null ? (e as AuthErrorLike) : { message: String(e) };

/** Writes one log line for the failure and returns its reference. */
export function logAuthFailure(flow: AuthFlow, error: unknown): string {
  const ref = randomBytes(4).toString("hex").toUpperCase();
  const e = asAuthError(error);
  console.error(JSON.stringify({
    event: "auth_failure", flow, ref,
    code: e.code ?? null, status: e.status ?? null, name: e.name ?? null, message: e.message?.slice(0, 300) ?? null,
  }));
  return ref;
}

/** Auth tried to send an email (confirmation, reset) and the mail server refused or failed. */
export function isEmailSendFailure(error: unknown): boolean {
  const { message = "" } = asAuthError(error);
  return /error sending|send(ing)? .*email|smtp|mail server/i.test(message);
}

export function isRateLimited(error: unknown): boolean {
  const { code, status } = asAuthError(error);
  return status === 429 || code === "over_email_send_rate_limit" || code === "over_request_rate_limit";
}

/**
 * Supabase's password rules are set in its dashboard (length, character kinds, leaked-password
 * check), so its own explanation says what's missing, e.g. "Password should contain at least one
 * character of each: …". It never contains the password itself.
 */
export function weakPasswordMessage(error: unknown): string {
  const { message = "" } = asAuthError(error);
  return message && message.length <= 200 ? message : "Choose a stronger password.";
}

/**
 * A message for a failure the action didn't handle itself. Logs it and includes the reference
 * when the cause is on the platform's side, so it can be looked up.
 */
export function describeAuthFailure(flow: AuthFlow, error: unknown): string {
  if (isRateLimited(error)) return "Too many attempts. Wait a few minutes and try again.";
  const e = asAuthError(error);
  if (e.code === "email_address_invalid") return "This email address can't be used. Check it for typos.";

  const ref = logAuthFailure(flow, error);
  const reference = ` Reference ${ref}.`;
  if (isEmailSendFailure(error)) {
    return `The email couldn't be sent, so nothing was changed. The platform's email (SMTP) settings need checking.${reference}`;
  }
  if (e.code === "email_address_not_authorized") {
    return `Emails can't be sent to this address yet: the platform's own email (SMTP) isn't set up.${reference}`;
  }
  if (e.code === "signup_disabled" || e.code === "email_provider_disabled") {
    return `New accounts are switched off in the platform's sign-in settings.${reference}`;
  }
  if (e.name === "AuthRetryableFetchError" || e.status === 0 || e.status === undefined) {
    return `Couldn't reach the sign-in service. Check your connection and try again.${reference}`;
  }
  if (e.status !== undefined && e.status >= 500) {
    return `The sign-in service had a problem. Try again in a few minutes.${reference}`;
  }
  return `Something went wrong.${reference}`;
}
