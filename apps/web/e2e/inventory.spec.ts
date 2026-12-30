import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";
import { DINER, staff } from "./order-helpers";

// Inventory stock (ADR-023, slice A) in Test Diner. Each test adds its own ingredient with a
// random name, so tests running at the same time never share stock.
const INVENTORY = `${ADMIN}/t/${DINER}/inventory`;
const unique = (name: string) => `${name} ${randomUUID().slice(0, 6)}`;

async function addIngredient(page: Page, name: string, unit: string, kind: "Bought" | "Made in-house") {
  await page.goto(`${INVENTORY}/new`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Measured in").selectOption({ label: unit });
  await page.getByRole("radio", { name: kind }).check();
  await page.getByRole("button", { name: "Add ingredient" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("an owner adds Shami, records a purchase, waste and a count, and sees the history", async ({ browser }) => {
  const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/inventory`);
  await expect(owner.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
  const name = unique("Shami");
  await addIngredient(owner, name, "Pieces", "Made in-house");
  await expect(owner.getByText("Nothing recorded yet.")).toBeVisible();

  // A bad amount keeps what was typed.
  const purchase = owner.getByRole("form", { name: "Record purchase" });
  await purchase.getByLabel("Quantity").fill("0");
  await purchase.getByLabel("Total paid").fill("5000");
  await purchase.getByRole("button", { name: "Record purchase" }).click();
  await expect(purchase.getByText("Enter an amount above zero.")).toBeVisible();
  await expect(purchase.getByLabel("Total paid")).toHaveValue("5000");

  await purchase.getByLabel("Quantity").fill("100");
  await purchase.getByLabel("Supplier").fill("Fake Foods");
  await purchase.getByRole("button", { name: "Record purchase" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Purchase recorded." })).toBeVisible();
  await expect(owner.getByText("100 pcs").first()).toBeVisible();
  await expect(owner.getByText("Rs 50 / pc")).toBeVisible();

  await owner.getByRole("tab", { name: "Waste" }).click();
  const waste = owner.getByRole("form", { name: "Record waste" });
  await waste.getByLabel("Quantity").fill("3");
  await waste.getByLabel("Reason").selectOption({ label: "Burnt" });
  await waste.getByRole("button", { name: "Record waste" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Waste recorded." })).toBeVisible();

  await owner.getByRole("tab", { name: "Count" }).click();
  const count = owner.getByRole("form", { name: "Save count" });
  await count.getByLabel("Counted").fill("90");
  await count.getByRole("button", { name: "Save count" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Count recorded." })).toBeVisible();

  const history = owner.getByRole("table", { name: "Stock history" });
  await expect(history.getByRole("row")).toHaveCount(4); // header + 3 entries
  await expect(history.getByRole("row").nth(1)).toContainText("Stock count");
  await expect(history.getByRole("row").nth(1)).toContainText("-7 pcs");
  await expect(history.getByRole("row").nth(1)).toContainText("90 pcs");
  await expect(history.getByRole("row").nth(2)).toContainText("Waste · Burnt");
  await expect(history.getByRole("row").nth(3)).toContainText("Fake Foods");
  await expect(history.getByRole("row").nth(3)).toContainText("+100 pcs");

  // The stock list shows the balance and value: 90 x Rs 50.
  await owner.getByRole("link", { name: "Inventory" }).first().click();
  const row = owner.getByRole("table", { name: "Stock" }).getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("90 pcs");
  await expect(row).toContainText("Rs 4,500");

  // Archive moves it to the Archived list.
  await row.getByRole("link", { name }).click();
  await owner.getByRole("button", { name: "Archive" }).click();
  await owner.getByRole("button", { name: "Archive ingredient" }).click();
  await expect(owner.getByText("This ingredient is archived.")).toBeVisible();
  await owner.goto(`${INVENTORY}?show=archived`);
  await expect(owner.getByRole("table", { name: "Stock" })).toContainText(name);
});

test("kilograms convert to grams and cost shows per kg", async ({ browser }) => {
  const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/inventory`);
  const name = unique("Garlic Sauce");
  await addIngredient(owner, name, "Weight (grams)", "Made in-house");
  const purchase = owner.getByRole("form", { name: "Record purchase" });
  await purchase.getByLabel("Quantity").fill("2.5");
  await purchase.getByLabel("Unit").selectOption("kg");
  await purchase.getByLabel("Total paid").fill("1500");
  await purchase.getByRole("button", { name: "Record purchase" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Purchase recorded." })).toBeVisible();
  await expect(owner.getByText("2.5 kg").first()).toBeVisible();
  await expect(owner.getByText("Rs 600 / kg")).toBeVisible();
});

test("the kitchen records waste but can't buy, count or add ingredients", async ({ browser }) => {
  const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/inventory`);
  const name = unique("Buns");
  await addIngredient(owner, name, "Pieces", "Bought");
  const id = owner.url().split("/inventory/")[1]!.split("?")[0]!;

  const kitchen = await staff(browser, "kitchen.diner@example.test", `/t/${DINER}/inventory/${id}`);
  await expect(kitchen.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(kitchen.getByRole("tab")).toHaveCount(0);
  await expect(kitchen.getByRole("form", { name: "Record purchase" })).toHaveCount(0);
  await expect(kitchen.getByRole("button", { name: "Archive" })).toHaveCount(0);
  // Quantities only: no costs or values for the kitchen.
  await expect(kitchen.getByText("Average cost", { exact: true })).toHaveCount(0);
  await expect(kitchen.getByText("Stock value", { exact: true })).toHaveCount(0);
  const waste = kitchen.getByRole("form", { name: "Record waste" });
  await waste.getByLabel("Quantity").fill("2");
  await waste.getByLabel("Reason").selectOption({ label: "Dropped" });
  await waste.getByRole("button", { name: "Record waste" }).click();
  await expect(kitchen.getByRole("status").filter({ hasText: "Waste recorded." })).toBeVisible();
  await expect(kitchen.getByRole("table", { name: "Stock history" })).toContainText("Waste · Dropped");

  await kitchen.goto(INVENTORY);
  await expect(kitchen.getByRole("link", { name: "Add ingredient" })).toHaveCount(0);
  await expect(kitchen.getByRole("table", { name: "Stock" }).getByRole("row").filter({ hasText: name })).not.toContainText("Rs");
  const response = await kitchen.goto(`${INVENTORY}/new`);
  expect(response?.status()).toBe(403);
});

test("a cashier has no inventory", async ({ browser }) => {
  const cashier = await staff(browser, "cashier.diner@example.test", `/t/${DINER}/orders`);
  await expect(cashier.getByRole("navigation").getByRole("link", { name: "Inventory" })).toHaveCount(0);
  const response = await cashier.goto(INVENTORY);
  expect(response?.status()).toBe(403);
});
