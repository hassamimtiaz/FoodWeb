"use client";

import "./globals.css";
import { AlertIcon, Button } from "@/components/ui";
import { StatusPage } from "./status-page";

// Replaces the root layout when the layout itself fails, so it brings its own document and
// styles. Same reference as app/error.tsx: the digest matches the server log line.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-canvas text-ink antialiased">
        <title>Something went wrong</title>
        <StatusPage
          code="500"
          icon={AlertIcon}
          title="Something went wrong"
          action={<Button onClick={() => retry()}>Try again</Button>}
        >
          This page couldn&apos;t load. Try again in a moment.
          {digest && <span className="mt-3 block font-mono text-xs text-ink-faint">Reference {digest}</span>}
        </StatusPage>
      </body>
    </html>
  );
}
