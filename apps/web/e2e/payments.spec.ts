import { expect, test, type Page } from "@playwright/test";
import { customerOrders, DINER, guest, orderLink, ORDERS, staff, status } from "./order-helpers";

// Cash payments, refunds and the receipt (spec 11.3, 11.6; M4 PAY-001) on Test Diner.

/** The owner opens the customer's order and moves it on to `to`. */
async function ownerMoves(page: Page, name: string, to: "Accepted" | "Ready") {
  await page.goto(ORDERS);
  await orderLink(page, name).click();
  await page.getByRole("button", { name: "Accept" }).click();
  await status(page, "Accepted");
  if (to === "Ready") {
    await page.getByRole("button", { name: "Start preparing" }).click();
    await status(page, "Preparing");
    await page.getByRole("button", { name: "Mark ready" }).click();
    await status(page, "Ready");
  }
}

const payment = (page: Page) => page.getByRole("heading", { name: "Payment" }).locator("xpath=ancestor::div[contains(@class,'rounded-card')][1]");

test("the cashier records cash received, completes the order, and the customer sees it's paid", async ({ browser }) => {
  const name = guest();
  const customer = await customerOrders(browser, name);
  const owner = await staff(browser, "owner.diner@example.test");
  await ownerMoves(owner, name, "Ready");

  const cashier = await staff(browser, "cashier.diner@example.test", new URL(owner.url()).pathname);
  await expect(payment(cashier)).toContainText("Not paid");
  await cashier.getByRole("button", { name: "Mark cash received · Rs 500" }).click();
  await expect(payment(cashier)).toContainText("Paid in cash");
  await expect(payment(cashier)).toContainText("cashier.diner@example.test");
  await expect(cashier.getByRole("button", { name: /Mark cash received/ })).toHaveCount(0);

  // Paid already, so completing doesn't ask about cash.
  await cashier.getByRole("button", { name: "Complete" }).click();
  await status(cashier, "Completed");
  await customer.reload();
  await expect(customer.getByText("Paid in cash.")).toBeVisible();

  // The kitchen sees no payment at all.
  const kitchen = await staff(browser, "kitchen.diner@example.test", new URL(cashier.url()).pathname);
  await expect(kitchen.getByRole("heading", { name: "Payment" })).toHaveCount(0);
});

test("completing an unpaid order asks about the cash first", async ({ browser }) => {
  const unpaid = guest();
  const paidNow = guest();
  await customerOrders(browser, unpaid);
  await customerOrders(browser, paidNow);
  const owner = await staff(browser, "owner.diner@example.test");
  await ownerMoves(owner, unpaid, "Ready");

  const ask = owner.getByRole("dialog", { name: "Cash hasn't been recorded" });
  await owner.getByRole("button", { name: "Complete" }).click();
  await ask.getByRole("button", { name: "Go back" }).click();
  await expect(ask).toBeHidden();
  await status(owner, "Ready");
  await owner.getByRole("button", { name: "Complete" }).click();
  await ask.getByRole("button", { name: "Complete without payment" }).click();
  await status(owner, "Completed");
  await expect(payment(owner)).toContainText("Not paid");

  // The Done list flags it for the cash count; cash can still be recorded afterwards.
  await owner.goto(`${ORDERS}?tab=done`);
  await expect(orderLink(owner, unpaid)).toHaveAccessibleName(/, Not paid, /);
  await orderLink(owner, unpaid).click();
  await owner.getByRole("button", { name: /Mark cash received/ }).click();
  await expect(payment(owner)).toContainText("Paid in cash");

  await ownerMoves(owner, paidNow, "Ready");
  await owner.getByRole("button", { name: "Complete" }).click();
  await ask.getByRole("button", { name: "Cash received and complete" }).click();
  await status(owner, "Completed");
  await expect(payment(owner)).toContainText("Paid in cash");
});

test("cancelling a paid order asks if the cash was given back, and a refund owed is recorded later", async ({ browser }) => {
  const name = guest();
  const customer = await customerOrders(browser, name);
  const owner = await staff(browser, "owner.diner@example.test");
  await ownerMoves(owner, name, "Accepted");
  await owner.getByRole("button", { name: /Mark cash received/ }).click();
  await expect(payment(owner)).toContainText("Paid in cash");

  await owner.getByRole("button", { name: "Cancel order" }).click();
  const cancel = owner.getByRole("dialog", { name: "Cancel this order?" });
  await cancel.getByLabel("Reason").fill("Ran out of buns");
  await cancel.getByRole("button", { name: "Cancel order" }).click();
  await expect(cancel.getByText("Choose one.")).toBeVisible();
  await cancel.getByRole("radio", { name: /Not yet/ }).check();
  await cancel.getByRole("button", { name: "Cancel order" }).click();
  await status(owner, "Cancelled");
  await expect(payment(owner)).toContainText("Refund owed");

  await owner.goto(`${ORDERS}?tab=done`);
  await expect(orderLink(owner, name)).toHaveAccessibleName(/, Refund owed, /);
  await orderLink(owner, name).click();
  await owner.getByRole("button", { name: "Record cash returned" }).click();
  const refund = owner.getByRole("dialog", { name: "Record cash returned?" });
  await refund.getByLabel("Reason").fill("Customer came back for it");
  await refund.getByRole("button", { name: "Record cash returned" }).click();
  await expect(refund).toBeHidden();
  await expect(payment(owner)).toContainText("Refunded in cash");
  await expect(payment(owner)).toContainText("Reason: Customer came back for it");
  await expect(owner.getByRole("button", { name: "Record cash returned" })).toHaveCount(0);

  await customer.reload();
  await expect(customer.getByText("Paid in cash, then refunded.")).toBeVisible();
});

test("front-of-house staff print a receipt; the kitchen can't open it", async ({ browser }) => {
  const name = guest();
  await customerOrders(browser, name);
  const cashier = await staff(browser, "cashier.diner@example.test");
  await orderLink(cashier, name).click();
  await status(cashier, "New");
  const orderPath = new URL(cashier.url()).pathname;
  await cashier.getByRole("link", { name: "Print receipt" }).click();
  // Only this test opens the receipt, so in `next dev` it pays the page's first compile.
  await expect(cashier).toHaveURL(/\/receipt$/, { timeout: 15_000 });

  const receipt = cashier.getByRole("article", { name: /^Receipt for order #\d+$/ });
  await expect(receipt.getByRole("heading", { name: "Test Diner" })).toBeVisible();
  await expect(receipt).toContainText(name);
  await expect(receipt.getByRole("list", { name: "Items" })).toContainText("1 × Diner Burger");
  await expect(receipt).toContainText("TotalRs 500");
  await expect(receipt).toContainText("No tax included.");
  await expect(receipt).toContainText("Not paid yet");
  await expect(cashier.getByRole("button", { name: "Print" })).toBeVisible();
  await cashier.getByRole("link", { name: "Back to order" }).click();
  await expect(cashier).toHaveURL(new RegExp(`${orderPath}$`));

  const kitchen = await staff(browser, "kitchen.diner@example.test", `/t/${DINER}/orders`);
  expect((await kitchen.goto(`${new URL(cashier.url()).origin}${orderPath}/receipt`))?.status()).toBe(403);
});
