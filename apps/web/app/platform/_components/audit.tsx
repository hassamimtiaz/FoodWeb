import Link from "next/link";
import type { PlatformAuditView, TenantStatus } from "@repo/core";
import { Badge, type Tone } from "@/components/ui";
import { tenantStatus } from "./labels";

/** Readable names for platform audit actions. Unknown actions show their code. */
export const AUDIT_ACTIONS: Record<string, string> = {
  "tenant.create": "Business created",
  "tenant.provision": "Setup ran",
  "tenant.provision.retry": "Setup retried",
  "tenant.owner.add": "Owner added",
  "tenant.invite.create": "Owner invited",
  "tenant.invite.revoke": "Invite revoked",
  "tenant.invite.accept": "Invite accepted",
  "tenant.suspend": "Business suspended",
  "tenant.resume": "Business resumed",
  "tenant.archive": "Business archived",
  "tenant.publish": "Storefront published",
  "tenant.domain.change": "Storefront address changed",
};

/** Filter choices on the audit page: a family matches all its actions. */
export const AUDIT_FILTERS: { value: string; label: string }[] = [
  { value: "tenant.create", label: "Business created" },
  { value: "tenant.provision", label: "Setup" },
  { value: "tenant.invite", label: "Invitations" },
  { value: "tenant.publish", label: "Published" },
  { value: "tenant.domain", label: "Address changed" },
  { value: "tenant.suspend", label: "Suspended" },
  { value: "tenant.resume", label: "Resumed" },
  { value: "tenant.archive", label: "Archived" },
];

const RESULT: Record<PlatformAuditView["result"], { tone: Tone; label: string }> = {
  success: { tone: "success", label: "Success" },
  denied: { tone: "warning", label: "Denied" },
  failed: { tone: "danger", label: "Failed" },
};

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

const statusName = (v: unknown) => tenantStatus(v as TenantStatus)?.label ?? String(v);

/**
 * Metadata as short parts: a status change as "Active → Suspended", the rest as "key: value".
 * Values were redacted when recorded.
 */
function details(metadata: Record<string, unknown>): string[] {
  const { from, to, ...rest } = metadata;
  const change = typeof from === "string" && typeof to === "string" ? [`${statusName(from)} → ${statusName(to)}`] : [];
  return change.concat(
    Object.entries(rest)
      .filter(([, v]) => v !== null && v !== "" && typeof v !== "object")
      .map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()}: ${String(v)}`),
  );
}

/** Audit entries as a list. `showTenant` adds the business name (the all-businesses page). */
export function AuditList({ entries, showTenant }: { entries: PlatformAuditView[]; showTenant?: boolean }) {
  return (
    <ol className="divide-y divide-line">
      {entries.map((e) => {
        const result = RESULT[e.result];
        const extra = details(e.metadata);
        return (
          <li key={e.id} className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                {AUDIT_ACTIONS[e.action] ?? e.action}
                {e.result !== "success" && <Badge tone={result.tone}>{result.label}</Badge>}
              </p>
              <p className="text-xs text-ink-muted">
                {e.actorEmail ?? "System"}
                {showTenant && e.tenantId && (
                  <>
                    {" · "}
                    <Link href={`/tenants/${e.tenantId}`} className="hover:text-ink hover:underline">{e.tenantName ?? "Business"}</Link>
                  </>
                )}
              </p>
              {extra.length > 0 && <p className="mt-1 break-words text-xs text-ink-faint">{extra.join(" · ")}</p>}
            </div>
            <time dateTime={e.occurredAt.toISOString()} className="shrink-0 text-xs whitespace-nowrap text-ink-faint">
              {dateTime.format(e.occurredAt)} UTC
            </time>
          </li>
        );
      })}
    </ol>
  );
}
