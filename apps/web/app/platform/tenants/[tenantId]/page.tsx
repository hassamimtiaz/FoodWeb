import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { getTenantForPlatform, type ProvisioningJobView, type ProvisioningStep } from "@repo/core";
import {
  Alert, ArrowLeftIcon, Avatar, Badge, Card, CardHeader, CheckIcon, CircleIcon, AlertIcon, SpinnerIcon, cn,
} from "@/components/ui";
import { pools } from "@/lib/server/db";
import { DEV_OWNER_PASSWORD, devInstantOwnerEnabled } from "@/lib/server/dev-owner";
import { serverEnv } from "@/lib/server/env";
import { handleAppError, requirePlatformOwner } from "@/lib/server/session";
import { PlatformShell } from "../../_components/platform-shell";
import { tenantStatus } from "../../_components/labels";
import { DevOwnerButton } from "./dev-owner-button";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Business", robots: { index: false } };

const STEP_LABELS: Record<ProvisioningStep, { title: string; detail: string }> = {
  data_plane: { title: "Create business records", detail: "Business, settings and the first branch" },
  domain: { title: "Register storefront address", detail: "Platform subdomain, unpublished" },
  health_check: { title: "Check the setup", detail: "Everything is in place and isolated" },
  activate: { title: "Open for setup", detail: "The owner can start configuring" },
};

// Platform-wide times are shown in UTC; businesses' own times use their time zone.
const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function stepState(job: ProvisioningJobView, step: ProvisioningStep, completedAt: Date | null) {
  if (completedAt) return "done" as const;
  if (job.step === step) return job.state === "failed" ? ("failed" as const) : ("running" as const);
  return "waiting" as const;
}

function SetupSteps({ job }: { job: ProvisioningJobView }) {
  return (
    <ol className="divide-y divide-line">
      {job.steps.map(({ step, completedAt }) => {
        const state = stepState(job, step, completedAt);
        const label = STEP_LABELS[step];
        return (
          <li key={step} className="flex items-start gap-3 px-5 py-3.5">
            <span
              className={cn(
                "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full",
                state === "done" && "bg-success-soft text-success",
                state === "failed" && "bg-danger-soft text-danger",
                state === "running" && "bg-accent-soft text-accent-soft-fg",
                state === "waiting" && "bg-subtle text-ink-faint",
              )}
            >
              {state === "done" && <CheckIcon className="size-3.5" />}
              {state === "failed" && <AlertIcon className="size-3.5" />}
              {state === "running" && <SpinnerIcon className="size-3.5" />}
              {state === "waiting" && <CircleIcon className="size-2.5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", state === "waiting" ? "text-ink-muted" : "text-ink")}>{label.title}</p>
              <p className="text-xs text-ink-faint">
                {state === "done" && completedAt ? `Done ${dateTime.format(completedAt)} UTC` : label.detail}
              </p>
              {state === "failed" && job.error && <p className="mt-1 text-xs font-medium text-danger">{job.error}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="text-sm font-medium text-ink sm:text-right">{children}</dd>
    </div>
  );
}

export default async function TenantDetailPage({ params }: PageProps<"/platform/tenants/[tenantId]">) {
  const { tenantId } = await params;
  const principal = await requirePlatformOwner(`/tenants/${tenantId}`);
  const tenant = await getTenantForPlatform(pools().platform, principal, tenantId).catch(handleAppError);
  const status = tenantStatus(tenant.status);
  const job = tenant.job;
  const devOwner = devInstantOwnerEnabled();

  return (
    <PlatformShell principal={principal} active="tenants">
      <Link href="/tenants" className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> All businesses
      </Link>

      <div className="mb-8 flex flex-wrap items-center gap-4">
        <Avatar name={tenant.name} seed={tenant.id} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-ink sm:text-[1.75rem]">{tenant.name}</h1>
          <p className="text-sm text-ink-muted">{tenant.slug}</p>
        </div>
        <Badge tone={status.tone} dot>{status.label}</Badge>
      </div>

      {job?.state === "failed" && (
        <Alert tone="danger" title="Setup didn't finish" className="mb-6">
          A step failed. Nothing was duplicated; Retry continues from the failed step.
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="self-start overflow-hidden">
          <CardHeader title="Business" />
          <dl className="divide-y divide-line">
            <Detail label="Storefront address">{tenant.primaryHost ?? "Not registered yet"}</Detail>
            <Detail label="Owner">
              {tenant.ownerEmail ?? (
                <span className="inline-flex flex-wrap items-center justify-end gap-2">
                  {tenant.pendingOwnerEmail ?? "None"}
                  {tenant.pendingOwnerEmail && <Badge tone="warning">Invite not sent</Badge>}
                </span>
              )}
            </Detail>
            <Detail label="Currency">{tenant.currency ?? "—"}</Detail>
            <Detail label="Time zone">{tenant.timezone?.replaceAll("_", " ") ?? "—"}</Detail>
            <Detail label="Server">{tenant.deploymentName}</Detail>
            <Detail label="Created">{dateTime.format(tenant.createdAt)} UTC</Detail>
          </dl>
        </Card>

        <div className="space-y-6">
          <Card className="overflow-hidden">
            <CardHeader
              title="Setup"
              description={job ? `Attempt ${job.attempt}` : undefined}
              actions={
                job?.retryable ? <RetryButton jobId={job.id} />
                : job?.state === "succeeded" ? <Badge tone="success" dot>Complete</Badge>
                : undefined
              }
            />
            {job ? <SetupSteps job={job} /> : <p className="px-5 py-4 text-sm text-ink-muted">No setup has run for this business.</p>}
          </Card>

          {devOwner && tenant.ownerEmail && (
            <Alert tone="success" title="Owner can sign in">
              Restaurant admin ({serverEnv().ADMIN_HOST}): <strong>{tenant.ownerEmail}</strong> with password{" "}
              <strong>{DEV_OWNER_PASSWORD}</strong>. Local development only; invitations replace this later.
            </Alert>
          )}
          {devOwner && !tenant.ownerEmail && tenant.pendingOwnerEmail && job?.state === "succeeded" && (
            <Alert tone="warning" title="No owner login yet">
              Create a login for {tenant.pendingOwnerEmail} with password {DEV_OWNER_PASSWORD} and make it the owner.
              Local development only.
              <DevOwnerButton tenantId={tenant.id} />
            </Alert>
          )}
          {!devOwner && tenant.pendingOwnerEmail && !tenant.ownerEmail && (
            <Alert tone="neutral" title="Owner invitation">
              Sending the invitation to {tenant.pendingOwnerEmail} is the next feature being built. The email is saved.
            </Alert>
          )}
        </div>
      </div>
    </PlatformShell>
  );
}
