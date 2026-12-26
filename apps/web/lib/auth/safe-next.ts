/** Only same-site relative paths, so a crafted link can't send people elsewhere (spec 6.1, 7.3). */
export function safeNext(value: unknown): string {
  return typeof value === "string" && /^\/(?![/\\])[\w\-/]*$/.test(value) ? value : "/";
}
