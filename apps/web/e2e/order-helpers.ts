import { randomInt, randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import { ADMIN, storefront } from "./hosts";

// Shared by the order and payment browser tests. Customers order on Test Diner; each test
// uses its own customer name, so tests running in parallel find their own orders.
// Test Diner's staff: owner, cashier and kitchen see both branches; the manager only Uptown.
export const DINER = "00000000-0000-4000-a000-00000000000e";
export const SHOP = storefront("testdiner");
export const ORDERS = `${ADMIN}/t/${DINER}/orders`;

/**
 * A customer orders one Diner Burger for pickup in their own browser; returns the tracking page.
 * Each customer gets their own forwarded address, as each visitor does on Vercel, so the
 * checkout rate limit (10 orders a minute per visitor) counts them apart.
 */
export async function customerOrders(browser: Browser, name: string, branch: "Main" | "Uptown" = "Main"): Promise<Page> {
  const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  const page = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address } })).newPage();
  await page.goto(`${SHOP}/`);
  await page.getByRole("button", { name: "Add Diner Burger" }).click();
  await page.getByRole("dialog", { name: "Diner Burger" }).getByRole("button", { name: /Add to cart/ }).click();
  await page.getByRole("link", { name: /^Checkout ·/ }).click();
  if (branch !== "Main") await page.getByRole("combobox", { name: "Branch" }).selectOption({ label: branch });
  await expect(page.getByRole("complementary", { name: "Order total" })).toContainText("TotalRs 500");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Phone").fill("+92 300 2222222");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
  return page;
}

/** Signs a staff member in, in their own browser, and waits until they've left the sign-in page. */
export async function staff(browser: Browser, email: string, next = `/t/${DINER}/orders`): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

export const guest = () => `Guest ${randomUUID().slice(0, 6)}`;
/** The order list row for this customer. */
export const orderLink = (page: Page, name: string) => page.getByRole("link", { name: new RegExp(`^Order #\\d+, .*, ${name}$`) });
/** Waits until the order page's status badge says `label`. */
export const status = (page: Page, label: string) => expect(page.locator("h1 + p").getByText(label, { exact: true })).toBeVisible();
