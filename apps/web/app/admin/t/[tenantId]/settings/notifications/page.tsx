import type { Metadata } from "next";
import { getNotificationSettings, listDeliveryProblems } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { SettingsFrame, requireSettingsEditor } from "../settings-frame";
import { DeliveryProblems, type ProblemView } from "./delivery-problems";
import { NotificationsForm } from "./notifications-form";

export const metadata: Metadata = { title: "Notifications", robots: { index: false } };

export default async function NotificationsPage({ params }: PageProps<"/admin/t/[tenantId]/settings/notifications">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/settings/notifications`);
  requireSettingsEditor(ctx);
  const { router } = pools();
  const [settings, problems] = await Promise.all([
    getNotificationSettings(router, ctx), listDeliveryProblems(router, ctx),
  ]).catch(handleAppError);
  // Formatted here, in the business's time zone, so server and browser show the same time.
  const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: settings.timezone });
  const views: ProblemView[] = problems.map((p) => ({ ...p, at: when.format(p.at) }));
  return (
    <SettingsFrame ctx={ctx} active="notifications" description="Who gets an email when orders come in and change.">
      <div className="max-w-2xl space-y-6">
        <NotificationsForm tenantId={tenantId} settings={settings} />
        <DeliveryProblems tenantId={tenantId} problems={views} />
      </div>
    </SettingsFrame>
  );
}
