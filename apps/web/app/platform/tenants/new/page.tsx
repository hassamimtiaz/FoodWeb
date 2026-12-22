import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { SUPPORTED_CURRENCIES, timeZones } from "@repo/core";
import { ArrowLeftIcon, Card, PageHeader } from "@/components/ui";
import { serverEnv } from "@/lib/server/env";
import { requirePlatformOwner } from "@/lib/server/session";
import { PlatformShell } from "../../_components/platform-shell";
import { NewBusinessForm } from "./new-business-form";

export const metadata: Metadata = { title: "New business", robots: { index: false } };

export default async function NewBusinessPage() {
  const principal = await requirePlatformOwner("/tenants/new");
  return (
    <PlatformShell principal={principal} active="tenants">
      <Link href="/tenants" className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> All businesses
      </Link>
      <PageHeader
        title="New business"
        description="Creates the business, its first branch and its storefront address. The storefront stays closed until the owner publishes it."
      />
      <Card className="max-w-2xl p-6 sm:p-8">
        {/* A fresh key per visit: submitting twice (double click, retry) creates one business. */}
        <NewBusinessForm
          idempotencyKey={randomUUID()}
          baseDomain={serverEnv().PLATFORM_BASE_DOMAIN}
          currencies={SUPPORTED_CURRENCIES}
          timeZones={timeZones()}
        />
      </Card>
    </PlatformShell>
  );
}
