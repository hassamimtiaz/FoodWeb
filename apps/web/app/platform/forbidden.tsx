import { SignOutButton } from "@/components/auth/sign-out-button";
import { LockIcon } from "@/components/ui";
import { StatusPage } from "../status-page";

/** Signed in, but not a platform owner: say so and offer a way out. */
export default function PlatformForbidden() {
  return (
    <StatusPage code="403" icon={LockIcon} title="No platform access" action={<SignOutButton variant="secondary" />}>
      This account can&apos;t use the platform console. Restaurant staff sign in on the restaurant admin instead.
    </StatusPage>
  );
}
