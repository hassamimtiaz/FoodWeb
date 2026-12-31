import { describe, expect, it, vi } from "vitest";
import { createResendMailer, escapeHtml, isUndeliverableAddress, senderName, withSenderName } from "./mailer";

const message = (to: string) => ({ to, subject: "Hi", html: "<p>Hi</p>", text: "Hi", idempotencyKey: "invite-1" });

describe("createResendMailer", () => {
  it("never calls the provider for reserved test domains", async () => {
    const fetch = vi.fn();
    const mailer = createResendMailer({ apiKey: "re_test", from: "P <no-reply@mail.example.com>", fetch });
    for (const to of ["a@example.test", "b@x.invalid", "c@foo.example", "d@localhost.localhost"]) {
      expect(await mailer.send(message(to))).toEqual({ sent: false, reason: "Not sent: test address." });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("posts the message to Resend with the key and an idempotency key", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "x" }), { status: 200 }));
    const mailer = createResendMailer({ apiKey: "re_test", from: "P <no-reply@mail.example.com>", fetch });
    expect(await mailer.send(message("owner@restaurant.com"))).toEqual({ sent: true, id: "x" });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer re_test", "Idempotency-Key": "invite-1" });
    expect(JSON.parse(init.body)).toEqual({
      from: "P <no-reply@mail.example.com>", to: ["owner@restaurant.com"], subject: "Hi", html: "<p>Hi</p>", text: "Hi",
    });
  });

  it("reports failures without the provider's response or the key", async () => {
    const refused = createResendMailer({
      apiKey: "re_secret", from: "x@y.com",
      fetch: vi.fn().mockResolvedValue(new Response('{"message":"bad key re_secret"}', { status: 403 })),
    });
    expect(await refused.send(message("o@r.com")))
      .toEqual({ sent: false, reason: "Email provider refused the message (HTTP 403).", retryable: false });

    const offline = createResendMailer({ apiKey: "re_secret", from: "x@y.com", fetch: vi.fn().mockRejectedValue(new Error("ECONNRESET re_secret")) });
    expect(await offline.send(message("o@r.com"))).toEqual({ sent: false, reason: "Couldn't reach the email provider.", retryable: true });

    const busy = createResendMailer({ apiKey: "k", from: "x@y.com", fetch: vi.fn().mockResolvedValue(new Response("", { status: 429 })) });
    expect(await busy.send(message("o@r.com"))).toMatchObject({ sent: false, retryable: true });
    const down = createResendMailer({ apiKey: "k", from: "x@y.com", fetch: vi.fn().mockResolvedValue(new Response("", { status: 503 })) });
    expect(await down.send(message("o@r.com"))).toMatchObject({ sent: false, retryable: true });
  });

  it("sends from the business's name with EMAIL_FROM's address, and a reply-to", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const mailer = createResendMailer({ apiKey: "k", from: "Platform <no-reply@mail.example.com>", fetch });
    expect(await mailer.send({ ...message("c@r.com"), fromName: "Test Diner", replyTo: "hello@diner.com" })).toEqual({ sent: true, id: undefined });
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({
      from: '"Test Diner" <no-reply@mail.example.com>', reply_to: "hello@diner.com",
    });
  });
});

describe("helpers", () => {
  it("recognises reserved domains only", () => {
    expect(isUndeliverableAddress("a@example.test")).toBe(true);
    expect(isUndeliverableAddress("a@test.com")).toBe(false);
    expect(isUndeliverableAddress("a@mail.foodweb.store")).toBe(false);
  });

  it("makes sender names safe for a From header", () => {
    expect(senderName('Evil" <x@y.com>\r\nBcc: a@b.com')).toBe("Evil x@y.comBcc: a@b.com");
    expect(withSenderName("no-reply@mail.example.com", "Café Ümit")).toBe('"Café Ümit" <no-reply@mail.example.com>');
    expect(withSenderName("P <no-reply@m.example.com>", "")).toBe("P <no-reply@m.example.com>");
    expect(withSenderName("P <no-reply@m.example.com>", undefined)).toBe("P <no-reply@m.example.com>");
  });

  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;");
  });
});
