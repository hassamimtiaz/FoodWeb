import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, PLATFORM } from "./hosts";

// Businesses created here belong to the test platform owner; the fixture cleanup removes them.
// Expects DEV_INSTANT_OWNER=true (apps/web/.env.local): new owners get password123 at once.
async function signIn(page: Page, next = "/tenants/new") {
  await page.goto(`${PLATFORM}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill("platform@example.test");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "New business" })).toBeVisible();
}

test("a platform owner creates a business and sees its setup complete", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  const name = `Kebab House ${suffix}`;
  const slug = `kebab-house-${suffix}`;
  await signIn(page);

  await page.getByLabel("Business name").fill(name);
  // The address is suggested from the name.
  await expect(page.getByLabel("Storefront address")).toHaveValue(slug);
  await page.getByLabel("Owner's email").fill("owner.kebab@example.test");
  await expect(page.getByLabel("Currency")).toHaveValue("PKR");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Karachi");
  await page.getByRole("button", { name: "Create business" }).click();

  await expect(page).toHaveURL(new RegExp(`${PLATFORM}/tenants/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("Setting up", { exact: true })).toBeVisible();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  await expect(page.getByText(`${slug}.localhost`)).toBeVisible();
  await expect(page.getByText("Owner can sign in")).toBeVisible();

  await page.getByRole("link", { name: "All businesses" }).click();
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("owner.kebab@example.test");
  await expect(row).not.toContainText("Invite pending");

  // The owner signs in to the restaurant admin and lands in the new, empty business.
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel("Email").fill("owner.kebab@example.test");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByText("Still being set up")).toBeVisible();
  await expect(page.getByText("No menu items yet")).toBeVisible();
});

test("a taken address is refused and the form keeps what was typed", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Business name").fill("Test Grill");
  await expect(page.getByLabel("Storefront address")).toHaveValue("test-grill");
  await page.getByLabel("Storefront address").fill("testgrill");
  await page.getByLabel("Owner's email").fill("someone@example.test");
  await page.getByLabel("Currency").selectOption("USD");
  await page.getByRole("button", { name: "Create business" }).click();

  await expect(page.getByText("That address is already taken.")).toBeVisible();
  await expect(page.getByLabel("Storefront address")).toHaveValue("testgrill");
  await expect(page.getByLabel("Owner's email")).toHaveValue("someone@example.test");
  await expect(page.getByLabel("Currency")).toHaveValue("USD");
});

test("missing fields are explained next to each field", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page.getByText("Enter the business name.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveAttribute("aria-invalid", "true");
});
