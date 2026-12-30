import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";
import { DINER, staff } from "./order-helpers";

// CSV downloads from the Reports page, on Test Diner's fixed history of 1 and 2 December 2026.
const REPORT = `/t/${DINER}/reports?from=2026-12-01&to=2026-12-02`;
const EXPORT = (kind: string, query = "from=2026-12-01&to=2026-12-02") => `${ADMIN}/t/${DINER}/reports/export?kind=${kind}&${query}`;

/** Signs in, then opens the December report (sign-in returns to plain paths only, not query strings). */
async function onReport(browser: import("@playwright/test").Browser, email: string): Promise<Page> {
  const page = await staff(browser, email, `/t/${DINER}/reports`);
  await page.goto(`${ADMIN}${REPORT}`);
  return page;
}

/** Clicks a Download button and returns the file's name and lines (without the byte order mark). */
async function download(page: Page, label: string): Promise<{ name: string; lines: string[] }> {
  const card = page.getByRole("region", { name: "Download" });
  const [file] = await Promise.all([page.waitForEvent("download"), card.getByRole("link", { name: label }).click()]);
  const text = await readFile((await file.path())!, "utf8");
  expect(text.startsWith("﻿")).toBe(true);
  return { name: file.suggestedFilename(), lines: text.slice(1).trimEnd().split("\r\n") };
}

test("an owner downloads orders, the daily summary and items sold", async ({ browser }) => {
  const owner = await onReport(browser, "owner.diner@example.test");
  await expect(owner.getByRole("region", { name: "Download" })).toContainText("No customer details are included.");

  const orders = await download(owner, "Orders");
  expect(orders.name).toBe("testdiner-orders-2026-12-01-to-2026-12-02.csv");
  expect(orders.lines[0]).toBe("Date,Time (Asia/Karachi),Order,Branch,Status,Method,Items,Subtotal,Delivery fee,Total,Currency,Payment,Cash recorded,Refunded");
  expect(orders.lines).toHaveLength(8);
  expect(orders.lines.join("\n")).not.toContain("History");

  const daily = await download(owner, "Daily summary");
  expect(daily.name).toBe("testdiner-daily-summary-2026-12-01-to-2026-12-02.csv");
  expect(daily.lines.at(-1)).toBe("Total,7,5,3500.00,3150.00,300.00,2850.00");

  const items = await download(owner, "Items sold");
  expect(items.name).toBe("testdiner-items-sold-2026-12-01-to-2026-12-02.csv");
  expect(items.lines).toEqual(["Item,Size,Quantity sold,Revenue (PKR)", "Diner Burger,,6,3000.00", "Diner Fries,Small,1,200.00"]);
});

test("a branch manager's file has only their branch", async ({ browser }) => {
  const manager = await onReport(browser, "manager.diner@example.test");
  const orders = await download(manager, "Orders");
  expect(orders.lines).toHaveLength(4);
  expect(orders.lines.slice(1).every((l) => l.split(",")[3] === "Uptown")).toBe(true);
});

test("cashiers can't download, and bad dates go back to the report", async ({ browser }) => {
  const cashier = await staff(browser, "cashier.diner@example.test");
  const res = await cashier.request.get(EXPORT("orders"));
  expect(res.status()).toBe(403);

  const owner = await onReport(browser, "owner.diner@example.test");
  await owner.goto(EXPORT("orders", "from=2026-12-02&to=2026-12-01"));
  await expect(owner).toHaveURL(/\/reports\?from=2026-12-02&to=2026-12-01/);
  await expect(owner.getByText("The end date can't be before the start date.")).toBeVisible();
  expect((await owner.request.get(EXPORT("customers"))).status()).toBe(404);
});

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto(EXPORT("orders"));
  await expect(page).toHaveURL(/\/login\?next=/);
});
