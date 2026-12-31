import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, PLATFORM } from "./hosts";

// Status changes use Test Cafe (fixture, active) or businesses created here, never Test Grill
// or Test Pizza, which other tests use at the same time. Test Cafe is resumed at the end.
const CAFE = "00000000-0000-4000-a000-00000000000c";

async function signIn(page: Page, base: string, email: string, next: string) {
  await page.goto(`${base}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const statusCard = (page: Page) => page.getByRole("region", { name: "Status" });

test("a platform owner suspends and resumes a business, and it's audited", async ({ page, browser }) => {
  await signIn(page, PLATFORM, "platform@example.test", `/tenants/${CAFE}`);
  await expect(page.getByRole("heading", { name: "Test Cafe" })).toBeVisible();
  const card = statusCard(page);

  // Esc closes the dialog without changing anything.
  await card.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByRole("dialog", { name: "Suspend this business?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A reason is required.
  await card.getByRole("button", { name: "Suspend" }).click();
  const dialog = page.getByRole("dialog", { name: "Suspend this business?" });
  await dialog.getByLabel("Reason").fill("ab");
  await dialog.getByRole("button", { name: "Suspend business" }).click();
  await expect(dialog.getByText("Give a short reason (at least 3 characters).")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Unpaid subscription");
  await dialog.getByRole("button", { name: "Suspend business" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card.getByText("Unpaid subscription")).toBeVisible();
  await expect(card.getByText("by platform@example.test")).toBeVisible();
  await expect(page.getByText("Business suspended").first()).toBeVisible();

  // Staff still get in, with the suspended notice.
  const staff = await (await browser.newContext()).newPage();
  await signIn(staff, ADMIN, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await expect(staff.getByText("This business is suspended")).toBeVisible();

  // Resume.
  await card.getByRole("button", { name: "Resume" }).click();
  await page.getByRole("dialog", { name: "Resume this business?" }).getByRole("button", { name: "Resume business" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Suspend" })).toBeVisible();
  await staff.reload();
  await expect(staff.getByText("This business is suspended")).toHaveCount(0);

  // The audit log, filtered to this business and action.
  await page.getByRole("link", { name: "View all" }).click();
  await expect(page).toHaveURL(`${PLATFORM}/audit?tenant=${CAFE}`);
  await page.getByLabel("Action").selectOption("tenant.suspend");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(new RegExp(`/audit\\?tenant=${CAFE}&action=tenant.suspend`));
  const entry = page.getByRole("listitem").filter({ hasText: "Business suspended" }).first();
  await expect(entry).toContainText("reason: Unpaid subscription");
  await expect(entry).toContainText("Test Cafe");
  await expect(page.getByText("Business resumed")).toHaveCount(0);
});

test("archiving needs the address typed, then the business moves to the Archived tab", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  const name = `Closing Down ${suffix}`;
  const slug = `closing-down-${suffix}`;
  await signIn(page, PLATFORM, "platform@example.test", "/tenants/new");
  await page.getByLabel("Business name").fill(name);
  await page.getByRole("radio", { name: /^Subdomain/ }).check();
  await page.getByLabel("Owner's email").fill(`owner.${suffix}@example.test`);
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  const card = statusCard(page);
  await expect(card.getByRole("button", { name: "Suspend" })).toHaveCount(0);
  await card.getByRole("button", { name: "Archive" }).click();
  const dialog = page.getByRole("dialog", { name: "Archive this business?" });
  await dialog.getByLabel("Reason").fill("Created by mistake");
  await dialog.getByLabel(`Type ${slug} to confirm`).fill("wrong");
  await dialog.getByRole("button", { name: "Archive business" }).click();
  await expect(dialog.getByText(`Type ${slug} to confirm.`)).toBeVisible();
  // What was typed is kept after the error.
  await expect(dialog.getByLabel("Reason")).toHaveValue("Created by mistake");
  await dialog.getByLabel(`Type ${slug} to confirm`).fill(slug);
  await dialog.getByRole("button", { name: "Archive business" }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card.getByText("Archived", { exact: true })).toBeVisible();
  await expect(card.getByText("No status changes are available right now.")).toBeVisible();
  // The open owner invite was revoked with it.
  await expect(page.getByText("Invite revoked").first()).toBeVisible();

  await page.getByRole("link", { name: "All businesses" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
  await page.getByRole("link", { name: /^Archived/ }).click();
  await expect(page).toHaveURL(`${PLATFORM}/tenants?status=archived`);
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Archived");
});
