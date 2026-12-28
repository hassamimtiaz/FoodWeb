import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { PUBLISH_CONFIRMATION, getLaunchChecklist, type LaunchCheck, type LaunchCheckKey, type Permission } from "@repo/core";
import { Alert, Badge, Card, CardHeader, CheckIcon, CircleIcon, PageHeader, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { PublishPanel } from "./publish-panel";

export const metadata: Metadata = { title: "Get ready to open", robots: { index: false } };

// Where each step is fixed, and the permission that page needs (no link without it).
const FIX: Partial<Record<LaunchCheckKey, { path: string; label: string; permission: Permission }>> = {
  branding: { path: "/settings/branding", label: "Branding", permission: "branding.manage" },
  logo: { path: "/settings/branding", label: "Branding", permission: "branding.manage" },
  contact: { path: "/settings/contact", label: "Contact details", permission: "branding.manage" },
  email: { path: "/settings/contact", label: "Contact details", permission: "branding.manage" },
  branches: { path: "/branches", label: "Branches", permission: "branch.manage" },
  menu: { path: "/menu", label: "Menu", permission: "menu.read" },
  photos: { path: "/menu", label: "Menu", permission: "menu.read" },
};

/** The storefront's URL, on the same scheme and port as the admin. */
function storefrontUrl(host: string): string {
  const admin = new URL(serverEnv().ADMIN_URL);
  return `${admin.protocol}//${host}${admin.port ? `:${admin.port}` : ""}`;
}

export default async function LaunchPage({ params }: PageProps<"/admin/t/[tenantId]/launch">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/launch`);
  if (!ctx.permissions.has("business.manage") && !ctx.permissions.has("branding.manage")) forbidden();
  const list = await getLaunchChecklist(pools(), ctx).catch(handleAppError);
  const required = list.checks.filter((c) => c.required);
  const recommended = list.checks.filter((c) => !c.required);
  const done = required.filter((c) => c.ok).length;
  const url = list.storefrontHost ? storefrontUrl(list.storefrontHost) : null;

  const step = (c: LaunchCheck) => {
    const fix = FIX[c.key];
    const canFix = !c.ok && fix && ctx.permissions.has(fix.permission);
    return (
      <li key={c.key} className="flex items-start gap-3 py-3">
        <span
          aria-hidden="true"
          className={c.ok ? "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-success-soft text-success" : "mt-0.5 grid size-5 shrink-0 place-items-center text-ink-faint"}
        >
          {c.ok ? <CheckIcon className="size-3.5" /> : <CircleIcon className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">
            {c.title}
            <span className="sr-only">{c.ok ? " (done)" : c.required ? " (to do)" : " (recommended)"}</span>
          </p>
          <p className="mt-0.5 text-sm text-ink-muted">{c.detail}</p>
        </div>
        {canFix && (
          <Link href={`/t/${tenantId}${fix.path}`} className={buttonStyles({ variant: "secondary", size: "sm" })} aria-label={`${c.title}: open ${fix.label}`}>
            Open {fix.label}
          </Link>
        )}
      </li>
    );
  };

  if (list.status !== "onboarding") {
    return (
      <AdminShell ctx={ctx} active="launch">
        <PageHeader title="Your storefront" description="Publishing is done." />
        <Card className="p-5">
          {list.status === "active" ? (
            <Alert tone="success" title="Your storefront is open">
              Customers can see your menu{url && <> at <a href={url} className="font-medium underline underline-offset-2">{list.storefrontHost}</a></>}.
            </Alert>
          ) : (
            <Alert tone="danger" title="This business is suspended">The storefront is closed to customers. Contact support for details.</Alert>
          )}
        </Card>
      </AdminShell>
    );
  }

  return (
    <AdminShell ctx={ctx} active="launch">
      <PageHeader
        title="Get ready to open"
        description="Finish these steps, check the preview, then publish to open your storefront to customers."
        actions={ctx.permissions.has("branding.manage") && (
          <Link href={`/t/${tenantId}/preview`} className={buttonStyles({ variant: "secondary" })}>Preview storefront</Link>
        )}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Required"
              description={`${done} of ${required.length} done`}
              actions={<Badge tone={list.ready ? "success" : "warning"} dot>{list.ready ? "Ready" : "Not ready"}</Badge>}
            />
            <ul aria-label="Required steps" className="divide-y divide-line px-5">{required.map(step)}</ul>
          </Card>
          <Card>
            <CardHeader title="Recommended" description="These don't block publishing." />
            <ul aria-label="Recommended steps" className="divide-y divide-line px-5">{recommended.map(step)}</ul>
          </Card>
        </div>

        <aside aria-label="Publishing" className="space-y-6">
          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Check these</h2>
            <p className="mt-1 text-sm text-ink-muted">Set when your business was created. Contact support to change them.</p>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-ink-muted">Currency</dt><dd className="font-medium text-ink">{list.currency}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-muted">Time zone</dt><dd className="font-medium text-ink">{list.timeZone}</dd></div>
            </dl>
          </Card>
          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Publish</h2>
            {list.canPublish ? (
              <>
                <p className="mt-1 mb-4 text-sm text-ink-muted">
                  {list.ready ? "Everything required is done." : "Finish the required steps first."}
                </p>
                <PublishPanel tenantId={tenantId} ready={list.ready} confirmationText={PUBLISH_CONFIRMATION.text} storefrontHost={list.storefrontHost} />
              </>
            ) : (
              <p className="mt-1 text-sm text-ink-muted">Only the owner can publish the storefront.</p>
            )}
          </Card>
        </aside>
      </div>
    </AdminShell>
  );
}
