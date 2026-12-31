"use client";

import { AlertIcon, Button } from "@/components/ui";
import { StatusPage } from "./status-page";

// Unexpected failures anywhere under the root layout (admin, platform console, storefronts).
// Server errors reach the browser without details; their digest is the reference that matches
// the error's line in the hosting logs (Vercel → Logs), so a screenshot is enough to find it.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <StatusPage
      code="500"
      icon={AlertIcon}
      title="Something went wrong"
      action={<Button onClick={() => retry()}>Try again</Button>}
    >
      This page couldn&apos;t load. Try again in a moment.
      {digest && <span className="mt-3 block font-mono text-xs text-ink-faint">Reference {digest}</span>}
    </StatusPage>
  );
}
