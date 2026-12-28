import { describe, expect, it } from "vitest";
import { addDays, checkWeek, closureForDates, localTime, openState, zonedTime, type Slot } from "./schedule";

const KHI = "Asia/Karachi"; // UTC+5, no daylight saving
const NY = "America/New_York"; // daylight saving: 2027-03-14 02:00 -> 03:00
const at = (iso: string) => new Date(iso);

// Mon-Thu 12:00-23:00; Fri-Sat 12:00-15:00 and 18:00-02:00 (overnight); Sunday closed.
const week: Slot[] = [
  ...([1, 2, 3, 4] as const).map((weekday) => ({ weekday, opens: "12:00", closes: "23:00" })),
  ...([5, 6] as const).flatMap((weekday) => [
    { weekday, opens: "12:00", closes: "15:00" },
    { weekday, opens: "18:00", closes: "02:00" },
  ]),
];

describe("checkWeek", () => {
  it("accepts a normal week with split and overnight times", () => {
    expect(checkWeek(week)).toEqual({});
    expect(checkWeek([{ weekday: 3, opens: "00:00", closes: "00:00" }])).toEqual({}); // open all day
    expect(checkWeek([])).toEqual({}); // closed all week is allowed
  });

  it("refuses malformed times", () => {
    expect(checkWeek([{ weekday: 1, opens: "9:00", closes: "24:00" }])).toEqual({
      "days.1.0.opens": "Enter a time like 09:30.",
      "days.1.0.closes": "Enter a time like 23:00.",
    });
  });

  it("refuses overlaps on one day and overnight slots running into the next day", () => {
    expect(checkWeek([
      { weekday: 2, opens: "12:00", closes: "16:00" },
      { weekday: 2, opens: "15:00", closes: "20:00" },
    ])).toEqual({ "days.2": "Opening times on Tuesday overlap." });
    expect(checkWeek([
      { weekday: 5, opens: "18:00", closes: "03:00" },
      { weekday: 6, opens: "02:00", closes: "05:00" },
    ])).toEqual({ "days.6": "Friday's late opening runs into Saturday's first opening." });
    // Sunday night into Monday morning wraps around the week.
    expect(checkWeek([
      { weekday: 7, opens: "20:00", closes: "04:00" },
      { weekday: 1, opens: "03:00", closes: "10:00" },
    ])).toEqual({ "days.1": "Sunday's late opening runs into Monday's first opening." });
    // Touching is fine: one closes as the next opens.
    expect(checkWeek([
      { weekday: 5, opens: "18:00", closes: "02:00" },
      { weekday: 6, opens: "02:00", closes: "05:00" },
    ])).toEqual({});
  });

  it("allows at most four times a day", () => {
    const five = ["08", "10", "12", "14", "16"].map((h) => ({ weekday: 4 as const, opens: `${h}:00`, closes: `${h}:30` }));
    expect(checkWeek(five)).toEqual({ "days.4": "A day can have at most 4 opening times." });
  });
});

describe("time zones", () => {
  it("reads local time in the business's zone, not the machine's", () => {
    expect(localTime(at("2027-01-01T20:30:00Z"), KHI)).toEqual({ date: "2027-01-02", weekday: 6, minutes: 90, time: "01:30" });
    expect(zonedTime("2027-01-02", "01:30", KHI).toISOString()).toBe("2027-01-01T20:30:00.000Z");
  });

  it("handles daylight-saving changes", () => {
    expect(zonedTime("2027-03-13", "12:00", NY).toISOString()).toBe("2027-03-13T17:00:00.000Z"); // EST
    expect(zonedTime("2027-03-15", "12:00", NY).toISOString()).toBe("2027-03-15T16:00:00.000Z"); // EDT
    // 02:30 doesn't exist that night; it maps to just after the change.
    expect(localTime(zonedTime("2027-03-14", "02:30", NY), NY).time).toBe("03:30");
    // 01:30 happens twice when clocks go back (2027-11-07); the first one is used.
    expect(zonedTime("2027-11-07", "01:30", NY).toISOString()).toBe("2027-11-07T05:30:00.000Z");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2028-12-31", 1)).toBe("2029-01-01");
  });

  it("turns whole local days into a closure", () => {
    const c = closureForDates("2027-03-10", "2027-03-12", KHI);
    expect(c.startsAt.toISOString()).toBe("2027-03-09T19:00:00.000Z");
    expect(c.endsAt.toISOString()).toBe("2027-03-12T19:00:00.000Z");
  });
});

describe("openState", () => {
  // 2027-01-01 is a Friday.
  const khi = (date: string, time: string) => zonedTime(date, time, KHI);

  it("is open inside a slot and says when it closes", () => {
    expect(openState(week, [], khi("2027-01-04", "13:00"), KHI)).toEqual({ open: true, closes: { date: "2027-01-04", time: "23:00" } });
  });

  it("an overnight slot stays open after midnight and closes the next day", () => {
    expect(openState(week, [], khi("2027-01-01", "23:30"), KHI)).toEqual({ open: true, closes: { date: "2027-01-02", time: "02:00" } });
    // Saturday 01:00 belongs to Friday's late opening.
    expect(openState(week, [], khi("2027-01-02", "01:00"), KHI)).toEqual({ open: true, closes: { date: "2027-01-02", time: "02:00" } });
    // Sunday 01:00 belongs to Saturday's late opening, although Sunday itself is closed.
    expect(openState(week, [], khi("2027-01-03", "01:00"), KHI).open).toBe(true);
    expect(openState(week, [], khi("2027-01-03", "02:00"), KHI).open).toBe(false); // closing time is exclusive
  });

  it("between slots and on closed days it says when it next opens", () => {
    expect(openState(week, [], khi("2027-01-01", "16:00"), KHI)).toEqual({
      open: false, reason: "hours", opens: { date: "2027-01-01", weekday: 5, time: "18:00" },
    });
    expect(openState(week, [], khi("2027-01-03", "12:00"), KHI)).toEqual({
      open: false, reason: "hours", opens: { date: "2027-01-04", weekday: 1, time: "12:00" },
    });
    expect(openState([], [], khi("2027-01-03", "12:00"), KHI)).toEqual({ open: false, reason: "hours", opens: null });
  });

  it("a closure shuts the branch and the next opening skips it", () => {
    const eid = closureForDates("2027-01-04", "2027-01-05", KHI); // Monday and Tuesday
    expect(openState(week, [eid], khi("2027-01-04", "13:00"), KHI)).toEqual({
      open: false, reason: "closure", opens: { date: "2027-01-06", weekday: 3, time: "12:00" },
    });
    // Seen from Sunday: Monday and Tuesday are skipped.
    expect(openState(week, [eid], khi("2027-01-03", "12:00"), KHI)).toMatchObject({ opens: { date: "2027-01-06" } });
  });

  it("an open slot ends early when a closure starts during it", () => {
    const closure = { startsAt: khi("2027-01-04", "20:00"), endsAt: khi("2027-01-05", "00:00") };
    expect(openState(week, [closure], khi("2027-01-04", "13:00"), KHI)).toEqual({ open: true, closes: { date: "2027-01-04", time: "20:00" } });
  });

  it("reopens at the end of a closure that ends during open hours", () => {
    const closure = { startsAt: khi("2027-01-04", "10:00"), endsAt: khi("2027-01-04", "14:00") };
    expect(openState(week, [closure], khi("2027-01-04", "13:00"), KHI)).toEqual({
      open: false, reason: "closure", opens: { date: "2027-01-04", weekday: 1, time: "14:00" },
    });
  });

  it("uses local hours across a daylight-saving change", () => {
    const daily: Slot[] = ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({ weekday, opens: "09:00", closes: "17:00" }));
    // 09:30 local on the Sunday the clocks go forward, and the Monday after.
    expect(openState(daily, [], at("2027-03-14T13:30:00Z"), NY).open).toBe(true);
    expect(openState(daily, [], at("2027-03-14T12:30:00Z"), NY).open).toBe(false); // 08:30 local
    expect(openState(daily, [], at("2027-03-15T13:30:00Z"), NY)).toEqual({ open: true, closes: { date: "2027-03-15", time: "17:00" } });
  });
});
