import "server-only";
import { serverEnv } from "./env";

/** A storefront's URL, on the same scheme and port as the admin. */
export function storefrontUrl(host: string): string {
  const admin = new URL(serverEnv().ADMIN_URL);
  return `${admin.protocol}//${host}${admin.port ? `:${admin.port}` : ""}`;
}
