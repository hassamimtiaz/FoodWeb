"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  MAX_SLOTS_PER_DAY, WEEKDAYS, WEEKDAY_NAMES, checkWeek, closesNextDay, isTime, type Slot, type Weekday,
} from "@repo/core/hours";
import { Button, Card, CardHeader, PlusIcon, SpinnerIcon, XIcon, cn, inputStyles } from "@/components/ui";
import { saveHoursAction } from "../actions";

type Row = { key: string; opens: string; closes: string };
type Week = Record<Weekday, Row[]>;

const toWeek = (slots: Slot[]): Week => {
  const week = Object.fromEntries(WEEKDAYS.map((d) => [d, [] as Row[]])) as unknown as Week;
  for (const s of slots) week[s.weekday].push({ key: crypto.randomUUID(), opens: s.opens, closes: s.closes });
  return week;
};
const toSlots = (week: Week): Slot[] => WEEKDAYS.flatMap((weekday) => week[weekday].map(({ opens, closes }) => ({ weekday, opens, closes })));

/** The branch's week: up to four opening times a day; a day with none is closed. */
export function HoursForm({ tenantId, branchId, hours, timeZone }: { tenantId: string; branchId: string; hours: Slot[]; timeZone: string }) {
  const router = useRouter();
  const [week, setWeek] = useState<Week>(() => toWeek(hours));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [saving, startSave] = useTransition();

  const change = (day: Weekday, rows: Row[]) => {
    setWeek((w) => ({ ...w, [day]: rows }));
    setMessage(null);
  };
  const copyToAll = (day: Weekday) => {
    setWeek((w) => Object.fromEntries(WEEKDAYS.map((d) => [d, w[day].map((r) => ({ ...r, key: crypto.randomUUID() }))])) as unknown as Week);
    setMessage(null);
  };

  const save = () => {
    const slots = toSlots(week);
    // The same check as the server, for quick feedback; the server checks again.
    const found = checkWeek(slots);
    setErrors(found);
    if (Object.keys(found).length > 0) return setMessage({ tone: "danger", text: "Check the highlighted days." });
    startSave(async () => {
      const result = await saveHoursAction(tenantId, branchId, slots);
      setErrors(result.fields ?? {});
      if (result.error) return setMessage({ tone: "danger", text: result.fields ? "Check the highlighted days." : result.error });
      setMessage({ tone: "success", text: "Opening hours saved." });
      router.refresh();
    });
  };

  return (
    <Card>
      <CardHeader title="Opening hours" description={`Local time (${timeZone}). A time after midnight, like 18:00 to 02:00, runs into the next day.`} />
      <div className="divide-y divide-line">
        {WEEKDAYS.map((day) => {
          const rows = week[day];
          const dayError = errors[`days.${day}`];
          return (
            <section key={day} aria-label={WEEKDAY_NAMES[day]} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
              <h3 className="w-28 shrink-0 pt-2 text-sm font-medium text-ink">{WEEKDAY_NAMES[day]}</h3>
              <div className="min-w-0 flex-1 space-y-2">
                {rows.length === 0 && <p className="pt-2 text-sm text-ink-faint">Closed</p>}
                {rows.map((row, i) => {
                  const update = (patch: Partial<Row>) => change(day, rows.map((r) => (r.key === row.key ? { ...r, ...patch } : r)));
                  const overnight = isTime(row.opens) && isTime(row.closes) && closesNextDay(row);
                  const opensError = errors[`days.${day}.${i}.opens`];
                  const closesError = errors[`days.${day}.${i}.closes`];
                  return (
                    <div key={row.key} className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <span className="w-[7.5rem] shrink-0 sm:w-36">
                      <input
                        type="time"
                        aria-label={`${WEEKDAY_NAMES[day]} opening time ${i + 1}: opens`}
                        className={cn(inputStyles, "max-sm:[&::-webkit-calendar-picker-indicator]:hidden")}
                        value={row.opens}
                        onChange={(e) => update({ opens: e.target.value })}
                        {...(opensError ? { "aria-invalid": true as const } : {})}
                      />
                      </span>
                      <span className="text-sm text-ink-muted">to</span>
                      <span className="w-[7.5rem] shrink-0 sm:w-36">
                      <input
                        type="time"
                        aria-label={`${WEEKDAY_NAMES[day]} opening time ${i + 1}: closes`}
                        className={cn(inputStyles, "max-sm:[&::-webkit-calendar-picker-indicator]:hidden")}
                        value={row.closes}
                        onChange={(e) => update({ closes: e.target.value })}
                        {...(closesError ? { "aria-invalid": true as const } : {})}
                      />
                      </span>
                      {overnight && <span className="text-xs text-ink-faint">{row.opens === row.closes ? "open all day" : "next day"}</span>}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${WEEKDAY_NAMES[day]} opening time ${i + 1}`}
                        onClick={() => change(day, rows.filter((r) => r.key !== row.key))}
                      >
                        <XIcon />
                      </Button>
                      {(opensError || closesError) && <span className="w-full text-xs font-medium text-danger">{opensError ?? closesError}</span>}
                    </div>
                  );
                })}
                {dayError && <p className="text-xs font-medium text-danger">{dayError}</p>}
                <div className="flex flex-wrap gap-2">
                  {rows.length < MAX_SLOTS_PER_DAY && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Add opening time on ${WEEKDAY_NAMES[day]}`}
                      onClick={() => change(day, [...rows, { key: crypto.randomUUID(), opens: rows.length ? "18:00" : "12:00", closes: rows.length ? "23:00" : "15:00" }])}
                    >
                      <PlusIcon /> Add time
                    </Button>
                  )}
                  {rows.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => copyToAll(day)}>Copy to every day</Button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
        <Button onClick={save} disabled={saving}>{saving && <SpinnerIcon />} Save opening hours</Button>
        {message && (
          <p role={message.tone === "danger" ? "alert" : "status"} className={cn("text-sm", message.tone === "danger" ? "font-medium text-danger" : "text-success")}>
            {message.text}
          </p>
        )}
      </div>
    </Card>
  );
}
