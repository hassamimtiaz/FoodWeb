import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { previewInvite } from "@repo/core";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Alert, Avatar, Card, ProductMark, ThemeToggle, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { getPrincipal } from "@/lib/server/session";
import { AcceptButton, SignUpForm } from "./invite-forms";

// The token is a secret: keep it out of search engines and other sites' Referer headers.
export const metadata: Metadata = { title: "Invitation", robots: { index: false }, referrer: "no-referrer" };

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** j•••@example.com: enough to recognise the address without showing it to someone else. */
const mask = (email: string) => {
  const [name = "", domain = ""] = email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
};

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col px-4 py-6 sm:px-10">
      <header className="flex items-center justify-between">
        <ProductMark name={serverEnv().PRODUCT_NAME} />
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center py-12">
        <Card className="w-full max-w-md p-6 sm:p-8">{children}</Card>
      </main>
    </div>
  );
}

/** Invitation acceptance (spec 8.1 Invite, 13.2). Works signed out; accepting needs the invited, verified email. */
export default async function InvitePage({ params }: PageProps<"/admin/invite/[token]">) {
  const { token } = await params;
  const invite = await previewInvite(pools().platform, token);
  const principal = await getPrincipal();
  const here = `/invite/${token}`;

  if (!invite || (invite.redeemedBy && invite.redeemedBy !== principal?.identityId)) {
    return (
      <Frame>
        <h1 className="text-xl font-semibold tracking-tight text-ink">This invite link isn&apos;t valid</h1>
        <p className="mt-2 text-sm text-ink-muted">
          It may have expired, been replaced by a newer invite, or already been used. Ask for a new invite.
        </p>
        <Link href="/login" className={buttonStyles({ variant: "secondary", className: "mt-6" })}>Go to sign in</Link>
      </Frame>
    );
  }

  const heading = (
    <div className="mb-6 flex items-center gap-4">
      <Avatar name={invite.tenantName} seed={invite.tenantId} size="lg" />
      <div className="min-w-0">
        <p className="text-sm text-ink-muted">You&apos;re invited to manage</p>
        <h1 className="truncate text-xl font-semibold tracking-tight text-ink">{invite.tenantName}</h1>
      </div>
    </div>
  );

  if (invite.redeemedBy) {
    return (
      <Frame>
        {heading}
        <Alert tone="success" title="Invitation accepted">You&apos;re the owner of {invite.tenantName}.</Alert>
        <Link href={`/t/${invite.tenantId}/menu`} className={buttonStyles({ size: "lg", block: true, className: "mt-6" })}>
          Open {invite.tenantName}
        </Link>
      </Frame>
    );
  }

  const expires = <p className="mt-6 text-xs text-ink-faint">This invite works once and expires on {date.format(invite.expiresAt)}.</p>;

  if (!principal) {
    return (
      <Frame>
        {heading}
        <p className="mb-6 text-sm text-ink-muted">
          You&apos;ll be the owner. Create your account with <strong className="text-ink">{invite.email}</strong> to accept.
        </p>
        <SignUpForm token={token} email={invite.email} />
        <p className="mt-6 border-t border-line pt-6 text-sm text-ink-muted">
          Already have an account?{" "}
          <Link href={`/login?next=${encodeURIComponent(here)}`} className="font-medium text-accent hover:underline">Sign in</Link>
        </p>
        {expires}
      </Frame>
    );
  }

  if (principal.email !== invite.email) {
    return (
      <Frame>
        {heading}
        <Alert tone="warning" title="Different account">
          This invite is for {mask(invite.email)}, but you&apos;re signed in as {principal.email ?? "another account"}.
          Sign out, then sign in or create an account with the invited address.
        </Alert>
        <SignOutButton variant="secondary" next={here} className="mt-6" />
      </Frame>
    );
  }

  return (
    <Frame>
      {heading}
      <p className="mb-6 text-sm text-ink-muted">
        Signed in as <strong className="text-ink">{principal.email}</strong>. Accept to become the owner and start setting up.
      </p>
      <AcceptButton token={token} />
      {expires}
    </Frame>
  );
}
