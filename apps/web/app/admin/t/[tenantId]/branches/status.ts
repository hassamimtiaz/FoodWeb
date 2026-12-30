import type { AdminBranch } from "@repo/core";
import { WEEKDAY_NAMES, addDays, localTime, openState, type OpenState } from "@repo/core/hours";
import type { Tone } from "@/components/ui";

type BranchOpen = { active: boolean; hasHours: boolean; orderingPaused: boolean; state: OpenState };

/** "Open · until 23:00", "Closed · opens tomorrow 12:00", ... in the business's time zone. */
export function openLabel(branch: BranchOpen, timeZone: string, now = new Date()): { label: string; tone: Tone } {
  if (!branch.active) return { label: "Inactive", tone: "neutral" };
  if (!branch.hasHours) return { label: "No opening hours yet", tone: "warning" };
  const { state } = branch;
  const today = localTime(now, timeZone).date;
  const when = (date: string) => (date === today ? "" : date === addDays(today, 1) ? "tomorrow " : null);
  const prefix = branch.orderingPaused ? "Ordering paused · " : "";
  const tone: Tone = branch.orderingPaused ? "warning" : state.open ? "success" : "neutral";
  if (state.open) return { label: `${prefix}Open · until ${state.closes.time === "00:00" ? "midnight" : state.closes.time}`, tone };
  const closed = state.reason === "closure" ? "Closed (closure)" : "Closed";
  if (!state.opens) return { label: `${prefix}${closed}`, tone };
  const day = when(state.opens.date) ?? `${WEEKDAY_NAMES[state.opens.weekday]} `;
  return { label: `${prefix}${closed} · opens ${day}${state.opens.time}`, tone };
}

export function branchStatus(branch: AdminBranch, timeZone: string, now = new Date()): { label: string; tone: Tone } {
  return openLabel(
    { active: branch.active, hasHours: branch.hours.length > 0, orderingPaused: branch.orderingPaused, state: openState(branch.hours, branch.closures, now, timeZone) },
    timeZone, now,
  );
}
