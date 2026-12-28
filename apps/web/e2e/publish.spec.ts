import { expect, test, type Page } from "@playwright/test";
import { ADMIN, storefront } from "./hosts";

// Test Bakery starts in Setting up with everything ready except a phone number. Publishing
// changes it for good, so one test walks the whole flow; nothing else uses Test Bakery.
const BAKERY = "00000000-0000-4000-a000-00000000000d";
const GRILL = "00000000-0000-4000-a000-00000000000a";

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an owner finishes the checklist and publishes; the storefront opens", async ({ page, browser }) => {
  // Before publishing: the storefront says Coming soon.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${storefront("testbakery")}/`);
  await expect(visitor.getByRole("heading", { name: "Coming soon" })).toBeVisible();

  // An admin sees the checklist but can't publish.
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, "admin.bakery@example.test", `/t/${BAKERY}/launch`);
  await expect(admin.getByRole("heading", { name: "Get ready to open" })).toBeVisible();
  await expect(admin.getByText("Only the owner can publish the storefront.")).toBeVisible();
  await expect(admin.getByRole("button", { name: "Publish storefront" })).toHaveCount(0);
  // Admins can't manage branches, so that step has no link for them.
  await expect(admin.getByRole("link", { name: /open Branches/ })).toHaveCount(0);

  // The owner follows the banner to the checklist: one step left.
  await signIn(page, "owner.bakery@example.test", `/t/${BAKERY}/menu`);
  await page.getByRole("link", { name: "See what's left to do" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${BAKERY}/launch`);
  const required = page.getByRole("list", { name: "Required steps" });
  await expect(page.getByText("4 of 5 done")).toBeVisible();
  await expect(required.getByRole("listitem").filter({ hasText: "Add a phone or WhatsApp number" })).toContainText("(to do)");
  await expect(required.getByRole("listitem").filter({ hasText: "Storefront address" })).toContainText("testbakery.localhost");
  await expect(page.getByRole("button", { name: "Publish storefront" })).toBeDisabled();

  await page.getByRole("link", { name: "Add a phone or WhatsApp number: open Contact details" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${BAKERY}/settings/contact`);
  await page.getByLabel("Phone").fill("+92 300 7654321");
  await page.getByRole("button", { name: "Save contact details" }).click();
  await expect(page.getByText("Contact details saved.")).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Get ready to open" }).click();
  await expect(page.getByText("5 of 5 done")).toBeVisible();
  await page.getByRole("button", { name: "Publish storefront" }).click();

  const dialog = page.getByRole("dialog", { name: "Open your storefront?" });
  await dialog.getByRole("button", { name: "Publish storefront" }).click();
  await expect(dialog.getByText("Tick the box to confirm.")).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Publish storefront" }).click();

  await expect(page.getByText("Your storefront is open")).toBeVisible();
  await expect(page.getByRole("link", { name: "testbakery.localhost" })).toBeVisible();
  await expect(page.getByText("Still being set up")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Get ready to open" })).toHaveCount(0);

  // Customers now see the storefront.
  await visitor.reload();
  await expect(visitor.getByRole("heading", { level: 1, name: "Test Bakery" })).toBeVisible();
  await expect(visitor.getByRole("article", { name: "Fake Loaf" })).toBeVisible();
});

test("staff without branding or business rights get a 403 on the checklist", async ({ page }) => {
  await signIn(page, "cashier.grill@example.test", `/t/${GRILL}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Get ready to open" })).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/launch`))?.status()).toBe(403);
});
