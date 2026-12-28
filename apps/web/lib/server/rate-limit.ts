import "server-only";

/*
 * Simple per-visitor limits for the public storefront actions (spec 6.4, 15: rate-limit
 * checkout and tracking). Counted in this server process's memory, so on Vercel each
 * instance counts on its own. Good enough against accidental floods while developing; shared
 * limits (e.g. a key-value store) come with the M5 security pass (SEC-002).
 */

type Window = { started: number; count: number };
const g = globalThis as unknown as { __rateLimits?: Map<string, Window> };
const windows = (g.__rateLimits ??= new Map());

/** True when the request may go ahead; counts it. `limit` requests per `windowMs` per key. */
export function allow(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.started >= windowMs) {
    windows.set(key, { started: now, count: 1 });
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (now - v.started >= windowMs) windows.delete(k);
    }
    return true;
  }
  w.count += 1;
  return w.count <= limit;
}
