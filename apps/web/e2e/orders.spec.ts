import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, storefront } from "./hosts";

// Restaurant staff handle orders that customers place on Test Diner (spec FE-004). Each test
// orders with its own customer name, so tests running in parallel find their own orders.
// Test Diner's staff: owner, cashier and kitchen see both branches; the manager only Uptown.
const DINER = "00000000-0000-4000-a000-00000000000e";
const SHOP = storefront("testdiner");
const ORDERS = `${ADMIN}/t/${DINER}/orders`;

/** A customer orders one Diner Burger for pickup in their own browser; returns the tracking page. */
async function customerOrders(browser: Browser, name: string, branch: "Main" | "Uptown" = "Main"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${SHOP}/`);
  await page.getByRole("button", { name: "Add Diner Burger" }).click();
  await page.getByRole("dialog", { name: "Diner Burger" }).getByRole("button", { name: /Add to cart/ }).click();
  await page.getByRole("link", { name: /View cart/ }).click();
  if (branch !== "Main") await page.getByRole("combobox", { name: "Branch" }).selectOption({ label: branch });
  await expect(page.getByRole("complementary", { name: "Order total" })).toContainText("TotalRs 500");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Phone").fill("+92 300 2222222");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
  return page;
}

async function staff(browser: Browser, email: string, next = `/t/${DINER}/orders`): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return page;
}

const guest = () => `Guest ${randomUUID().slice(0, 6)}`;
const orderLink = (page: Page, name: string) => page.getByRole("link", { name: new RegExp(`^Order #\\d+, .*, ${name}$`) });
const status = (page: Page, label: string) => expect(page.locator("h1 + p").getByText(label, { exact: true })).toBeVisible();

test("an order goes from the customer to the cashier, the kitchen and back, and the customer sees it", async ({ browser }) => {
  const name = guest();
  const customer = await customerOrders(browser, name);

  // The cashier finds it under New, with the customer's phone and the Accept button.
  const cashier = await staff(browser, "cashier.diner@example.test", "/");
  await cashier.getByRole("link", { name: /Test Diner/ }).click();
  await expect(cashier).toHaveURL(ORDERS);
  await expect(cashier.getByRole("navigation", { name: "Order status" }).getByRole("link", { name: /^New \d+$/ })).toHaveAttribute("aria-current", "page");
  await orderLink(cashier, name).click();
  await status(cashier, "New");
  await expect(cashier.getByRole("link", { name: "+92 300 2222222" })).toBeVisible();
  await expect(cashier.getByText("TotalRs 500", { exact: true })).toBeVisible();
  await expect(cashier.getByRole("button", { name: "Start preparing" })).toHaveCount(0);
  await cashier.getByRole("button", { name: "Accept" }).click();
  await status(cashier, "Accepted");
  const orderUrl = cashier.url();

  // The kitchen sees the name and items, but no phone, totals or Accept button.
  const kitchen = await staff(browser, "kitchen.diner@example.test", new URL(orderUrl).pathname);
  await status(kitchen, "Accepted");
  await expect(kitchen.getByText(name).first()).toBeVisible();
  await expect(kitchen.getByRole("list", { name: "Items" })).toContainText("1×Diner Burger");
  await expect(kitchen.getByText("+92 300 2222222")).toHaveCount(0);
  await expect(kitchen.getByText("Rs 500")).toHaveCount(0);
  await expect(kitchen.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await kitchen.getByRole("button", { name: "Start preparing" }).click();
  await status(kitchen, "Preparing");
  await kitchen.getByRole("button", { name: "Mark ready" }).click();
  await status(kitchen, "Ready");
  await expect(kitchen.getByRole("button", { name: "Complete" })).toHaveCount(0);

  // The cashier hands it over; the history names who did each step.
  await cashier.reload();
  await cashier.getByRole("button", { name: "Complete" }).click();
  await status(cashier, "Completed");
  await expect(cashier.getByRole("button", { name: /Accept|Reject|Complete/ })).toHaveCount(0);
  const history = cashier.getByRole("list", { name: "History" });
  await expect(history).toContainText("New");
  await expect(history).toContainText("cashier.diner@example.test");
  await expect(history).toContainText("kitchen.diner@example.test");

  // The order moved to "Done today", and the customer sees it's completed.
  await cashier.goto(`${ORDERS}?tab=done`);
  await expect(orderLink(cashier, name)).toBeVisible();
  await customer.reload();
  await expect(customer.getByRole("heading", { level: 1, name: "Completed" })).toBeVisible();
});

test("rejecting an order needs a reason, which stays in its history", async ({ browser }) => {
  const name = guest();
  const customer = await customerOrders(browser, name);
  const owner = await staff(browser, "owner.diner@example.test");
  await orderLink(owner, name).click();

  await owner.getByRole("button", { name: "Reject" }).click();
  const dialog = owner.getByRole("dialog", { name: "Reject this order?" });
  await dialog.getByRole("button", { name: "Keep order" }).click();
  await expect(dialog).toBeHidden();
  await status(owner, "New");

  await owner.getByRole("button", { name: "Reject" }).click();
  await dialog.getByLabel("Reason").fill("Out of buns");
  await dialog.getByRole("button", { name: "Reject order" }).click();
  await expect(dialog).toBeHidden();
  await status(owner, "Rejected");
  await expect(owner.getByRole("list", { name: "History" })).toContainText("Reason: Out of buns");

  await customer.reload();
  await expect(customer.getByRole("heading", { level: 1, name: "Rejected by the restaurant" })).toBeVisible();
});

test("a change from an out-of-date screen is refused and the latest is shown", async ({ browser }) => {
  const name = guest();
  await customerOrders(browser, name);
  const first = await staff(browser, "owner.diner@example.test");
  await orderLink(first, name).click();
  await status(first, "New");
  const second = await (first.context()).newPage();
  await second.goto(first.url());
  await status(second, "New");

  await first.getByRole("button", { name: "Accept" }).click();
  await status(first, "Accepted");
  await second.getByRole("button", { name: "Accept" }).click();
  await expect(second.getByRole("alert").filter({ hasText: "just updated" })).toContainText("This order was just updated by someone else.");
  await status(second, "Accepted");
});

test("a branch manager only sees their own branch's orders", async ({ browser }) => {
  const uptown = guest();
  const main = guest();
  await customerOrders(browser, uptown, "Uptown");
  await customerOrders(browser, main, "Main");

  const owner = await staff(browser, "owner.diner@example.test");
  await expect(owner.getByRole("navigation", { name: "Branch" })).toContainText("Uptown");
  await expect(orderLink(owner, main)).toBeVisible();
  await owner.getByRole("navigation", { name: "Branch" }).getByRole("link", { name: "Uptown" }).click();
  await expect(orderLink(owner, uptown)).toBeVisible();
  await expect(orderLink(owner, main)).toHaveCount(0);
  await orderLink(owner, uptown).click();
  await status(owner, "New");
  const uptownUrl = owner.url();
  await owner.goto(ORDERS);
  await orderLink(owner, main).click();
  await status(owner, "New");
  const mainUrl = owner.url();

  const manager = await staff(browser, "manager.diner@example.test");
  await expect(manager.getByRole("navigation", { name: "Branch" })).toHaveCount(0);
  await expect(orderLink(manager, uptown)).toBeVisible();
  await expect(orderLink(manager, main)).toHaveCount(0);
  expect((await manager.goto(mainUrl))?.status()).toBe(404);
  expect((await manager.goto(uptownUrl))?.status()).toBe(200);
});

test("the queue page is private to staff who handle orders", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(ORDERS);
  await expect(page).toHaveURL(/\/login\?next=/);
  // Another business's owner gets "not found".
  const grill = await staff(browser, "owner.grill@example.test", "/");
  expect((await grill.goto(ORDERS))?.status()).toBe(404);
});
