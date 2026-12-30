import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";
import { customerOrders, DINER, guest, staff } from "./order-helpers";

// The restaurant dashboard (spec 13.4). Test Diner takes orders from other tests at the same
// time, so these check what this test's own order adds rather than exact counts; exact figures
// are covered by the database tests.
const DASHBOARD = `${ADMIN}/t/${DINER}/dashboard`;
const GRILL = "00000000-0000-4000-a000-00000000000a";

const tile = (page: Page, label: string) => page.getByRole("link", { name: new RegExp(`^${label}: \\d+\\.`) });
const tileCount = async (page: Page, label: string) =>
  Number(/: (\d+)\./.exec((await tile(page, label).getAttribute("aria-label")) ?? "")?.[1] ?? NaN);

test("an owner starts on the dashboard and sees a new order arrive", async ({ browser }) => {
  const owner = await staff(browser, "owner.diner@example.test", "/");
  await owner.getByRole("link", { name: /Test Diner/ }).click();
  await expect(owner).toHaveURL(DASHBOARD);
  await expect(owner.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(owner.getByRole("navigation").getByRole("link", { name: "Dashboard" }).first()).toBeVisible();

  const taking = owner.getByRole("region", { name: "Taking orders" });
  await expect(taking.getByRole("listitem").filter({ hasText: "Main" })).toContainText("Open");
  await expect(taking.getByRole("listitem").filter({ hasText: "Uptown" })).toContainText("Open");
  await expect(owner.getByRole("region", { name: "Today so far" })).toContainText("Completed sales");
  await expect(owner.getByRole("list", { name: "Completed sales, last 7 days" }).getByRole("listitem")).toHaveCount(7);
  await expect(owner.getByRole("link", { name: "Open storefront" })).toHaveAttribute("href", /testdiner\.localhost/);
  const before = await tileCount(owner, "New orders waiting");

  const name = guest();
  await customerOrders(browser, name);
  await owner.reload();
  expect(await tileCount(owner, "New orders waiting")).toBeGreaterThan(before);
  const latest = owner.getByRole("region", { name: "Latest orders" });
  await expect(latest.getByRole("link", { name: new RegExp(name) })).toContainText("New");
  await expect(latest.getByRole("link", { name: new RegExp(name) })).toContainText("Rs 500");

  await tile(owner, "New orders waiting").click();
  await expect(owner).toHaveURL(`${ADMIN}/t/${DINER}/orders?tab=new`);
});

test("a business with nothing waiting is all caught up", async ({ browser }) => {
  const owner = await staff(browser, "owner.grill@example.test", `/t/${GRILL}/dashboard`);
  await expect(owner.getByRole("status").filter({ hasText: "All caught up" })).toBeVisible();
  expect(await tileCount(owner, "New orders waiting")).toBe(0);
  await expect(owner.getByRole("region", { name: "Latest orders" })).toContainText("No orders yet.");
});

test("a cashier sees the queue but no sales, and still starts on Orders", async ({ browser }) => {
  const cashier = await staff(browser, "cashier.diner@example.test", "/");
  await cashier.getByRole("link", { name: /Test Diner/ }).click();
  await expect(cashier).toHaveURL(`${ADMIN}/t/${DINER}/orders`);
  await cashier.getByRole("navigation").getByRole("link", { name: "Dashboard" }).first().click();
  await expect(cashier).toHaveURL(DASHBOARD);
  await expect(tile(cashier, "New orders waiting")).toBeVisible();
  await expect(cashier.getByText("Refunds owed", { exact: true })).toBeVisible();
  await expect(cashier.getByRole("region", { name: "Today so far" })).toHaveCount(0);
  await expect(cashier.getByRole("link", { name: /^Emails that failed/ })).toHaveCount(0);
  await expect(cashier.getByRole("link", { name: "Preview" })).toHaveCount(0);
});

test("the kitchen sees counts with no money", async ({ browser }) => {
  const kitchen = await staff(browser, "kitchen.diner@example.test", `/t/${DINER}/dashboard`);
  await expect(tile(kitchen, "In progress")).toBeVisible();
  await expect(kitchen.getByText("Refunds owed", { exact: true })).toHaveCount(0);
  await expect(kitchen.getByText("Completed but not paid today")).toHaveCount(0);
  await expect(kitchen.getByRole("region", { name: "Today so far" })).toHaveCount(0);
  await expect(kitchen.getByRole("region", { name: "Latest orders" }).getByText(/Rs \d/)).toHaveCount(0);
});

test("a branch manager sees only their branch", async ({ browser }) => {
  const manager = await staff(browser, "manager.diner@example.test", "/");
  await manager.getByRole("link", { name: /Test Diner/ }).click();
  await expect(manager).toHaveURL(DASHBOARD);
  const taking = manager.getByRole("region", { name: "Taking orders" });
  await expect(taking.getByRole("listitem")).toHaveCount(1);
  await expect(taking).toContainText("Uptown");
  await expect(manager.getByRole("combobox", { name: "Branch" })).toHaveCount(0);
  await expect(manager.getByRole("region", { name: "Today so far" })).toBeVisible();
});

test("the owner can filter the dashboard to one branch", async ({ browser }) => {
  const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/dashboard`);
  await owner.getByRole("combobox", { name: "Branch" }).selectOption({ label: "Uptown" });
  await owner.getByRole("button", { name: "Show" }).click();
  await expect(owner).toHaveURL(/branch=/);
  const taking = owner.getByRole("region", { name: "Taking orders" });
  await expect(taking.getByRole("listitem")).toHaveCount(1);
  await expect(taking).toContainText("Uptown");
  await expect(tile(owner, "New orders waiting")).toHaveAttribute("href", /tab=new&branch=/);
});
