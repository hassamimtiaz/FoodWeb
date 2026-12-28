// Weekly opening hours and closures (spec 11.2): validation and "is this branch open now?".
// Hours are local wall-clock times in the business's IANA time zone; the browser's clock and
// fixed UTC offsets are never used. No database or Node code, so admin forms can use it in
// the browser (exported as @repo/core/hours).

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
export const WEEKDAY_NAMES: Record<Weekday, string> = {
  1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday",
};
export const MAX_SLOTS_PER_DAY = 4;

/**
 * One opening on one day, as "HH:MM". A slot whose closing time is at or before its opening
 * time ends the next day (18:00-02:00); 00:00-00:00 is open all day.
 */
export type Slot = { weekday: Weekday; opens: string; closes: string };
export type Closure = { startsAt: Date; endsAt: Date };

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY = 24 * 60;
const WEEK = 7 * DAY;

export const isTime = (value: string) => TIME.test(value);
export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const closesNextDay = (s: Pick<Slot, "opens" | "closes">) => toMinutes(s.closes) <= toMinutes(s.opens);

/** The slot as minutes from Monday 00:00; the end may pass the end of the week. */
function span(s: Slot): { start: number; end: number } {
  const start = (s.weekday - 1) * DAY + toMinutes(s.opens);
  const length = closesNextDay(s) ? DAY - toMinutes(s.opens) + toMinutes(s.closes) : toMinutes(s.closes) - toMinutes(s.opens);
  return { start, end: start + length };
}

/**
 * Checks a whole week. Returns a message per field ("days.5" for Friday, or
 * "days.5.0.opens" for one time), or an empty object when the week is valid.
 */
export function checkWeek(slots: readonly Slot[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const put = (key: string, message: string) => (errors[key] ??= message);
  const index: Record<number, number> = {};

  const valid: Slot[] = [];
  for (const s of slots) {
    const i = (index[s.weekday] = (index[s.weekday] ?? -1) + 1);
    if (!WEEKDAYS.includes(s.weekday)) {
      put("days", "Unknown day.");
      continue;
    }
    if (i >= MAX_SLOTS_PER_DAY) put(`days.${s.weekday}`, `A day can have at most ${MAX_SLOTS_PER_DAY} opening times.`);
    if (!isTime(s.opens)) put(`days.${s.weekday}.${i}.opens`, "Enter a time like 09:30.");
    if (!isTime(s.closes)) put(`days.${s.weekday}.${i}.closes`, "Enter a time like 23:00.");
    if (isTime(s.opens) && isTime(s.closes)) valid.push(s);
  }

  // Overlaps anywhere in the week, including Sunday night running into Monday.
  const spans = valid.map((s) => ({ s, ...span(s) })).sort((a, b) => a.start - b.start);
  for (let i = 0; i < spans.length; i++) {
    const a = spans[i]!;
    const b = spans[(i + 1) % spans.length]!;
    if (spans.length < 2) break;
    const bStart = i + 1 < spans.length ? b.start : b.start + WEEK;
    if (a.end > bStart) {
      put(
        `days.${b.s.weekday}`,
        a.s.weekday === b.s.weekday
          ? `Opening times on ${WEEKDAY_NAMES[b.s.weekday]} overlap.`
          : `${WEEKDAY_NAMES[a.s.weekday]}'s late opening runs into ${WEEKDAY_NAMES[b.s.weekday]}'s first opening.`,
      );
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Time zones (Intl only, no library)
// ---------------------------------------------------------------------------

export type LocalTime = { date: string; weekday: Weekday; minutes: number; time: string };

const FORMATS = new Map<string, Intl.DateTimeFormat>();
function format(timeZone: string): Intl.DateTimeFormat {
  let f = FORMATS.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
    });
    FORMATS.set(timeZone, f);
  }
  return f;
}
const ISO_DAY: Record<string, Weekday> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const pad = (n: number) => String(n).padStart(2, "0");

/** The local date, weekday and time of an instant in a time zone. */
export function localTime(instant: Date, timeZone: string): LocalTime {
  const p = Object.fromEntries(format(timeZone).formatToParts(instant).map((x) => [x.type, x.value]));
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: ISO_DAY[p.weekday!]!, minutes, time: `${p.hour}:${p.minute}` };
}

function offsetMs(instant: number, timeZone: string): number {
  const l = localTime(new Date(instant), timeZone);
  const [y, m, d] = l.date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d, 0, l.minutes) - Math.floor(instant / 60_000) * 60_000;
}

/**
 * The instant when the local clock in `timeZone` shows `date` ("YYYY-MM-DD") at `time`
 * ("HH:MM"). A time skipped by a daylight-saving change maps to just after the change.
 */
export function zonedTime(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
  // Two candidates from the offsets around the guess. The one whose local clock shows the
  // requested time wins (the earlier one when clocks go back and the time happens twice);
  // when the time doesn't exist (clocks go forward), the later one, just after the change.
  const first = guess - offsetMs(guess, timeZone);
  const second = guess - offsetMs(first, timeZone);
  const wanted = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const matches = [first, second].filter((t) => {
    const l = localTime(new Date(t), timeZone);
    return l.date === date && l.minutes === wanted;
  });
  return new Date(matches.length > 0 ? Math.min(...matches) : Math.max(first, second));
}

/** The local calendar date `days` after `date`. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Whole local days from `from` to `to` (both included) as a closure. */
export const closureForDates = (from: string, to: string, timeZone: string): Closure => ({
  startsAt: zonedTime(from, "00:00", timeZone),
  endsAt: zonedTime(addDays(to, 1), "00:00", timeZone),
});

// ---------------------------------------------------------------------------
// Open or closed
// ---------------------------------------------------------------------------

export type OpenState =
  | { open: true; closes: { date: string; time: string } }
  | { open: false; reason: "closure" | "hours"; opens: { date: string; weekday: Weekday; time: string } | null };

const byHours = (spans: { start: number; end: number }[], weekMinute: number) =>
  spans.find((x) => (weekMinute >= x.start && weekMinute < x.end) || (weekMinute + WEEK >= x.start && weekMinute + WEEK < x.end));

/**
 * Whether the branch is open at `now`, by its weekly hours and closures, and when that
 * changes. Ordering pause and fulfilment methods are separate checks.
 */
export function openState(slots: readonly Slot[], closures: readonly Closure[], now: Date, timeZone: string): OpenState {
  const spans = slots.filter((s) => isTime(s.opens) && isTime(s.closes)).map(span);
  const inClosure = (t: Date) => closures.some((c) => c.startsAt <= t && t < c.endsAt);
  const local = localTime(now, timeZone);
  const slot = byHours(spans, (local.weekday - 1) * DAY + local.minutes);

  if (slot && !inClosure(now)) {
    const weekMinute = (local.weekday - 1) * DAY + local.minutes;
    const end = slot.end - (weekMinute >= slot.start ? weekMinute : weekMinute + WEEK); // minutes left
    const endDay = Math.floor((local.minutes + end) / DAY);
    const endMinutes = (local.minutes + end) % DAY;
    const closes = { date: addDays(local.date, endDay), time: `${pad(Math.floor(endMinutes / 60))}:${pad(endMinutes % 60)}` };
    // A closure starting before the slot ends closes the branch then.
    const cut = closures
      .filter((c) => c.startsAt > now && c.startsAt < zonedTime(closes.date, closes.time, timeZone))
      .sort((a, b) => +a.startsAt - +b.startsAt)[0];
    return { open: true, closes: cut ? (({ date, time }) => ({ date, time }))(localTime(cut.startsAt, timeZone)) : closes };
  }

  // Next opening: the first slot start after now outside a closure, or the end of the current
  // closure if the hours are open at that moment. Searched up to a year ahead.
  const candidates: Date[] = [];
  const current = closures.find((c) => c.startsAt <= now && now < c.endsAt);
  if (current) {
    const l = localTime(current.endsAt, timeZone);
    if (byHours(spans, (l.weekday - 1) * DAY + l.minutes) && !inClosure(current.endsAt)) candidates.push(current.endsAt);
  }
  const daily = [...slots].filter((s) => isTime(s.opens)).sort((a, b) => toMinutes(a.opens) - toMinutes(b.opens));
  for (let day = 0; day <= 370 && candidates.length === 0; day++) {
    const date = addDays(local.date, day);
    const weekday = (((local.weekday - 1 + day) % 7) + 1) as Weekday;
    for (const s of daily.filter((x) => x.weekday === weekday)) {
      const start = zonedTime(date, s.opens, timeZone);
      if (start > now && !inClosure(start)) {
        candidates.push(start);
        break;
      }
    }
  }
  // Ends of later closures that fall inside open hours, found while searching, come first.
  for (const c of closures) {
    if (c.endsAt > now && !inClosure(c.endsAt)) {
      const l = localTime(c.endsAt, timeZone);
      if (byHours(spans, (l.weekday - 1) * DAY + l.minutes)) candidates.push(c.endsAt);
    }
  }
  const next = candidates.sort((a, b) => +a - +b)[0];
  const reason = inClosure(now) ? "closure" : "hours";
  if (!next) return { open: false, reason, opens: null };
  const l = localTime(next, timeZone);
  return { open: false, reason, opens: { date: l.date, weekday: l.weekday, time: l.time } };
}
