// The local Supabase stack's email catcher (Mailpit). Supabase Auth's emails (password reset)
// land here instead of being sent. Local only.
const MAILPIT = "http://127.0.0.1:54324/api/v1";

const search = (to: string) => `${MAILPIT}/search?query=${encodeURIComponent(`to:"${to}"`)}`;

type Summary = { ID: string; Subject: string };

/** Removes earlier emails to this address, so a test only sees its own. */
export async function clearInbox(to: string) {
  await fetch(search(to), { method: "DELETE" });
}

export async function messagesTo(to: string): Promise<Summary[]> {
  const res = await fetch(search(to));
  return ((await res.json()) as { messages: Summary[] }).messages;
}

/** Waits for an email to this address with this subject and returns its HTML. */
export async function waitForEmail(to: string, subject: string, timeoutMs = 15_000): Promise<string> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const found = (await messagesTo(to)).find((m) => m.Subject === subject);
    if (found) {
      const res = await fetch(`${MAILPIT}/message/${found.ID}`);
      return ((await res.json()) as { HTML: string }).HTML;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No "${subject}" email to ${to}`);
}

/** The first link in an email's HTML whose text matches `text`. */
export function linkIn(html: string, text: string): URL {
  for (const m of html.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (m[2]!.replace(/<[^>]+>/g, "").trim() === text) return new URL(m[1]!.replaceAll("&amp;", "&"));
  }
  throw new Error(`No "${text}" link in the email`);
}
