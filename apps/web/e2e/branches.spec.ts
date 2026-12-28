import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";

// Branch editing uses Test Cafe's only branch. The branch manager test reads Test Grill.
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const CAFE_MAIN = "00000000-0000-4000-e000-0000000000c1";
const GRILL_MAIN = "00000000-0000-4000-e000-0000000000a1";

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** A date `days` from today in Karachi, as the date inputs take it. */
const karachiDate = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(Date.now() + days * 86_400_000));

test("an owner sets up the branch: ordering, a week of hours and a closure", async ({ page }) => {
  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Branches" }).click();
  await expect(page.getByRole("heading", { name: "Branches", exact: true })).toBeVisible();
  await expect(page.getByText("No opening hours yet")).toBeVisible();
  await page.getByRole("link", { name: /Main/ }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/branches/${CAFE_MAIN}`);

  // Ordering: no method at all is refused, with the typed values kept.
  await page.getByLabel("Address").fill("1 Fake Street, Test Town");
  await page.getByRole("checkbox", { name: /^Pickup/ }).uncheck();
  await page.getByRole("button", { name: "Save branch" }).click();
  await expect(page.getByText("Turn on pickup, delivery or both.")).toBeVisible();
  await expect(page.getByLabel("Address")).toHaveValue("1 Fake Street, Test Town");
  await page.getByRole("checkbox", { name: /^Delivery/ }).check();
  await page.getByLabel(/^Delivery fee/).fill("150");
  await page.getByRole("button", { name: "Save branch" }).click();
  await expect(page.getByText("Branch saved.")).toBeVisible();

  // Hours: two times on Monday, copied to every day; Friday's evening runs past midnight.
  const monday = page.getByRole("region", { name: "Monday" });
  await monday.getByRole("button", { name: "Add opening time on Monday" }).click();
  await monday.getByRole("button", { name: "Add opening time on Monday" }).click();
  await expect(monday.getByLabel("Monday opening time 2: opens")).toHaveValue("18:00");
  await monday.getByRole("button", { name: "Copy to every day" }).click();
  const friday = page.getByRole("region", { name: "Friday" });
  await friday.getByLabel("Friday opening time 2: closes").fill("02:00");
  await expect(friday.getByText("next day")).toBeVisible();
  // Saturday's times overlap: caught before saving.
  const saturday = page.getByRole("region", { name: "Saturday" });
  await saturday.getByLabel("Saturday opening time 1: closes").fill("19:00");
  await page.getByRole("button", { name: "Save opening hours" }).click();
  await expect(saturday.getByText("Opening times on Saturday overlap.")).toBeVisible();
  await saturday.getByLabel("Saturday opening time 1: closes").fill("15:00");
  // Sunday closed.
  const sunday = page.getByRole("region", { name: "Sunday" });
  await sunday.getByRole("button", { name: "Remove Sunday opening time 2" }).click();
  await sunday.getByRole("button", { name: "Remove Sunday opening time 1" }).click();
  await expect(sunday.getByText("Closed")).toBeVisible();
  await page.getByRole("button", { name: "Save opening hours" }).click();
  await expect(page.getByText("Opening hours saved.")).toBeVisible();
  await expect(page.getByText("No opening hours yet")).toHaveCount(0);

  // A two-day closure; a past day is refused.
  await page.getByLabel("First day").fill(karachiDate(-2));
  await page.getByRole("button", { name: "Add closure" }).click();
  await expect(page.getByText("Pick today or a later day.")).toBeVisible();
  await page.getByLabel("First day").fill(karachiDate(10));
  await page.getByLabel(/^Last day/).fill(karachiDate(11));
  await page.getByLabel(/^Reason/).fill("Fake holiday");
  await page.getByRole("button", { name: "Add closure" }).click();
  const planned = page.getByRole("list", { name: "Planned closures" });
  await expect(planned.getByText("Fake holiday")).toBeVisible();

  // Everything is still there after a reload.
  await page.reload();
  await expect(page.getByLabel(/^Delivery fee/)).toHaveValue("150");
  await expect(page.getByRole("region", { name: "Friday" }).getByLabel("Friday opening time 2: closes")).toHaveValue("02:00");
  await expect(page.getByRole("region", { name: "Sunday" }).getByText("Closed")).toBeVisible();
  await expect(planned.getByText("Fake holiday")).toBeVisible();

  // Cancel the closure.
  await planned.getByRole("button", { name: /Remove closure/ }).click();
  await expect(page.getByText("No closures planned.")).toBeVisible();
});

test("a branch manager only reaches their own branch; admins have no Branches page", async ({ page }) => {
  await signIn(page, "manager.grill@example.test", `/t/${GRILL}/branches`);
  await expect(page.getByRole("heading", { name: "Branches", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Riverside/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Main/ })).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/branches/${GRILL_MAIN}`))?.status()).toBe(404);
});

test("an admin doesn't see Branches and gets a 403", async ({ page }) => {
  await signIn(page, "multi@example.test", `/t/${GRILL}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Branches")).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/branches`))?.status()).toBe(403);
});
