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
};

export type SendResult = { sent: true } | { sent: false; reason: string };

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
            from: options.from,
            to: [message.to],
            subject: message.subject,
            html: message.html,
            text: message.text,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return { sent: true };
        return { sent: false, reason: `Email provider refused the message (HTTP ${res.status}).` };
      } catch {
        return { sent: false, reason: "Couldn't reach the email provider." };
      }
    },
  });
}

/** Escapes text for HTML element content and quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
