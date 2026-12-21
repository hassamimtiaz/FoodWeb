import { AppError } from "../errors";
import type { Principal } from "../identity/identity";

/**
 * Platform operations need an active platform owner (spec 6.2, 10.2). Checked here, in
 * every platform service, as well as by the web layer: a page that forgets its own check
 * still can't read or change platform data.
 */
export function requirePlatformOwner(principal: Principal): void {
  if (!principal.isPlatformOwner) throw new AppError("FORBIDDEN", "This needs platform owner access.");
}
