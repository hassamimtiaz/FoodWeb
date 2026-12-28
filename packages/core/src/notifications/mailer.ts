/**
 * Transactional email. One small interface so services don't depend on a provider, and
 * tests can pass a fake. Messages carry no secrets except one-time links meant for the
 * recipient.
 */
export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Sent to the provider so a repeated attempt doesn't send twice. */
  idempotencyKey?: string;
  /** Display name for the sender, e.g. the restaurant's brand. The address stays EMAIL_FROM's. */
  fromName?: string;
  replyTo?: string;
};

/** `retryable`: worth trying again later (provider busy or unreachable), not a refusal. */
export type SendResult = { sent: true; id?: string } | { sent: false; reason: string; retryable?: boolean };

/** A display name safe to put in a From header: no quotes, brackets or line breaks. */
export function senderName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001F\u007F"<>\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** `Name <address>` from EMAIL_FROM's address and a new display name. */
export function withSenderName(from: string, name: string | undefined): string {
  const clean = name ? senderName(name) : "";
  if (!clean) return from;
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from.trim();
  return `"${clean}" <${address}>`;
}

export interface Mailer {
  send(message: EmailMessage): Promise<SendResult>;
}

/** Reserved, never-deliverable domains (RFC 2606, 6761): used by tests and fixtures. */
const UNDELIVERABLE = /\.(test|invalid|example|localhost)$/i;

export const isUndeliverableAddress = (email: string) => UNDELIVERABLE.test(email.split("@")[1] ?? "");

/**
 * Wraps a mailer so it never sends to reserved test domains (fixtures use @example.test).
 * Keeps test runs from reaching the provider even when a real key is configured.
 */
export function guardTestAddresses(mailer: Mailer): Mailer {
  return {
    send: (message) =>
      isUndeliverableAddress(message.to)
        ? Promise.resolve({ sent: false, reason: "Not sent: test address." })
        : mailer.send(message),
  };
}

/**
 * Resend's REST API (POST /emails). Errors are reduced to the HTTP status: provider
 * responses are not stored or shown.
 */
export function createResendMailer(options: { apiKey: string; from: string; fetch?: typeof fetch }): Mailer {
  const doFetch = options.fetch ?? fetch;
  return guardTestAddresses({
    async send(message) {
      try {
        const res = await doFetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
            ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
          },
          body: JSON.stringify({
            from: withSenderName(options.from, message.fromName),
            to: [message.to],
            ...(message.replyTo ? { reply_to: message.replyTo } : {}),
            subject: message.subject,
            html: message.html,
            text: message.text,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as { id?: unknown } | null;
          return { sent: true, id: typeof body?.id === "string" ? body.id.slice(0, 200) : undefined };
        }
        const retryable = res.status === 429 || res.status >= 500;
        return { sent: false, reason: `Email provider refused the message (HTTP ${res.status}).`, retryable };
      } catch {
        return { sent: false, reason: "Couldn't reach the email provider.", retryable: true };
      }
    },
  });
}

/** Escapes text for HTML element content and quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
