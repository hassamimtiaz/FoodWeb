import { randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";
import { localSql } from "./local-db";
import { DINER, guest, orderLink, ORDERS, SHOP, staff, status } from "./order-helpers";

// Sales report (spec 11.7; M4 REP-001) and the M4 exit checks (QA-001). Exact figures use Test
// Diner's fixed history on 1 and 2 December 2026, which other tests never add to.

const REPORTS = `/t/${DINER}/reports`;
const figure = (page: Page, label: string) => page.getByRole("region", { name: "Summary" }).locator("div", { has: page.getByText(label, { exact: true }) }).last();
const row = (page: Page, table: string, header: string) => page.getByRole("table", { name: table }).getByRole("row", { name: new RegExp(`^${header}(\\s|$)`) });

test("the owner sees December's figures, by status, day, branch and item", async ({ browser }) => {
  const page = await staff(browser, "owner.diner@example.test", REPORTS);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");

  const filters = page.getByRole("form", { name: "Report filters" });
  await filters.getByLabel("From", { exact: true }).fill("2026-12-01");
  await filters.getByLabel("To", { exact: true }).fill("2026-12-02");
  await filters.getByRole("button", { name: "Show report" }).click();
  await expect(page).toHaveURL(/from=2026-12-01&to=2026-12-02/);
  await expect(page.getByRole("heading", { level: 2, name: "Tue, 1 Dec 2026 to Wed, 2 Dec 2026 · All branches" })).toBeVisible();

  await expect(figure(page, "Orders placed")).toContainText("7");
  await expect(figure(page, "Orders placed")).toContainText("Rs 4,300 in total");
  await expect(figure(page, "Completed sales")).toContainText("Rs 3,500");
  await expect(figure(page, "Completed sales")).toContainText("5 completed orders, including Rs 300 delivery fees");
  await expect(figure(page, "Average completed order")).toContainText("Rs 700");
  await expect(figure(page, "Cash collected")).toContainText("Rs 3,150");
  await expect(figure(page, "Refunds")).toContainText("Rs 300");
  await expect(figure(page, "Net cash")).toContainText("Rs 2,850");
  await expect(figure(page, "Completed but not paid")).toContainText("Rs 650");

  await expect(row(page, "Orders by status", "Completed")).toContainText("5Rs 3,500");
  await expect(row(page, "Orders by status", "Cancelled")).toContainText("1Rs 300");
  await expect(row(page, "Orders by status", "Rejected")).toContainText("1Rs 500");
  await expect(row(page, "Orders by day", "Tue, 1 Dec 2026")).toContainText("53Rs 1,850Rs 1,500Rs 300");
  await expect(row(page, "Orders by day", "Wed, 2 Dec 2026")).toContainText("22Rs 1,650Rs 1,650Rs 0");
  await expect(row(page, "Orders by branch", "Main")).toContainText("44Rs 2,350Rs 1,700Rs 0");
  await expect(row(page, "Orders by branch", "Uptown")).toContainText("31Rs 1,150Rs 1,450Rs 300");
  await expect(row(page, "Popular items", "Diner Burger")).toContainText("6Rs 3,000");
  await expect(row(page, "Popular items", "Diner Fries \\(Small\\)")).toContainText("1Rs 200");

  // One branch: no branch table, and the figures change with it.
  await filters.getByLabel("Branch").selectOption({ label: "Uptown" });
  await filters.getByRole("button", { name: "Show report" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /· Uptown$/ })).toBeVisible();
  await expect(figure(page, "Orders placed")).toContainText("3");
  await expect(page.getByRole("table", { name: "Orders by branch" })).toHaveCount(0);

  // Dates are checked.
  await page.goto(`${ADMIN}${REPORTS}?from=2026-12-02&to=2026-12-01`);
  await expect(page.getByText("The end date can't be before the start date.")).toBeVisible();
  await page.goto(`${ADMIN}${REPORTS}?from=2026-11-01&to=2026-11-02`);
  await expect(page.getByRole("status").filter({ hasText: "No orders were placed on these days." })).toBeVisible();
});

test("a branch manager's report covers only their branch", async ({ browser }) => {
  // Signing in keeps only the path, so the dates are opened afterwards.
  const page = await staff(browser, "manager.diner@example.test", REPORTS);
  await page.goto(`${ADMIN}${REPORTS}?from=2026-12-01&to=2026-12-02`);
  await expect(figure(page, "Orders placed")).toContainText("3");
  await expect(figure(page, "Completed sales")).toContainText("Rs 1,150");
  // Only one branch to choose from, so no branch filter or branch table.
  await expect(page.getByRole("form", { name: "Report filters" }).getByLabel("Branch")).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Orders by branch" })).toHaveCount(0);
  await page.goto(`${ADMIN}${REPORTS}?from=2026-12-01&to=2026-12-02&branch=00000000-0000-4000-e000-0000000000e1`);
  // Next.js's route announcer is an alert too, so match the message itself.
  await expect(page.getByRole("alert").filter({ hasText: "That branch isn't available." })).toBeVisible();
});

test("cashiers and kitchen staff have no Reports page", async ({ browser }) => {
  for (const email of ["cashier.diner@example.test", "kitchen.diner@example.test"]) {
    const page = await staff(browser, email);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" })).toHaveCount(0);
    expect((await page.goto(`${ADMIN}${REPORTS}`))?.status()).toBe(403);
  }
});

test("a checkout sent twice makes one order", async ({ browser }) => {
  const name = guest();
  const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  const page = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address } })).newPage();
  await page.goto(`${SHOP}/`);
  await page.getByRole("button", { name: "Add Diner Burger" }).click();
  await page.getByRole("dialog", { name: "Diner Burger" }).getByRole("button", { name: /Add to cart/ }).click();
  await page.getByRole("link", { name: /^Checkout ·/ }).click();
  await expect(page.getByRole("complementary", { name: "Order total" })).toContainText("TotalRs 500");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Phone").fill("+92 300 2222222");

  // A flaky connection: the browser's order request reaches the server twice, the same request
  // both times. Only the second answer comes back.
  let sent = 0;
  await page.route("**/checkout", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent += 1;
    await route.fetch();
    await route.fulfill({ response: await route.fetch() });
  });
  await page.getByRole("button", { name: "Place order" }).dblclick();
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
  expect(sent).toBeGreaterThanOrEqual(1);
  expect(localSql(`select count(*) from app.orders where tenant_id = '${DINER}' and customer_snapshot->>'name' = '${name}'`)).toBe("1");
});

test("the right restaurant completes an order with cash, and no one else can see it", async ({ browser }) => {
  const name = guest();
  const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  const customer = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address } })).newPage();
  await customer.goto(`${SHOP}/`);
  await customer.getByRole("button", { name: "Add Diner Burger" }).click();
  await customer.getByRole("dialog", { name: "Diner Burger" }).getByRole("button", { name: /Add to cart/ }).click();
  await customer.getByRole("link", { name: /^Checkout ·/ }).click();
  await customer.getByLabel("Name").fill(name);
  await customer.getByLabel("Phone").fill("+92 300 2222222");
  await customer.getByRole("button", { name: "Place order" }).click();
  await expect(customer.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();

  const owner = await staff(browser, "owner.diner@example.test");
  await owner.goto(ORDERS);
  await orderLink(owner, name).click();
  await status(owner, "New");
  const orderPath = new URL(owner.url()).pathname;
  for (const [button, label] of [["Accept", "Accepted"], ["Start preparing", "Preparing"], ["Mark ready", "Ready"]] as const) {
    await owner.getByRole("button", { name: button }).click();
    await status(owner, label);
  }
  await owner.getByRole("button", { name: "Complete" }).click();
  await owner.getByRole("dialog", { name: "Cash hasn't been recorded" }).getByRole("button", { name: "Cash received and complete" }).click();
  await status(owner, "Completed");
  await expect(customer.getByText("Completed", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // The order's figures are what the report adds up.
  const orderId = orderPath.split("/").pop();
  expect(localSql(`select status || ' ' || payment_status || ' ' || total_minor from app.orders where id = '${orderId}'`)).toBe("completed paid 50000");
  expect(localSql(`select status || ' ' || amount_minor from app.payments where order_id = '${orderId}'`)).toBe("paid 50000");

  // The other branch's manager and another business's owner can't open it.
  const manager = await staff(browser, "manager.diner@example.test");
  expect((await manager.goto(`${ADMIN}${orderPath}`))?.status()).toBe(404);
  const grill = await staff(browser, "owner.grill@example.test", "/t/00000000-0000-4000-a000-00000000000a/menu");
  expect((await grill.goto(`${ADMIN}${orderPath}`))?.status()).toBe(404);
  expect((await grill.goto(`${ADMIN}/t/00000000-0000-4000-a000-00000000000a/orders/${orderId}`))?.status()).toBe(404);
});
