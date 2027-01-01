import { expect, test } from "@playwright/test";
import { localSql } from "./local-db";
import { storefront } from "./hosts";

// Customers order from Test Diner (active, open all week). Orders are numbered per branch and
// tests run in parallel, so numbers are matched loosely. Only the price test edits the menu,
// and only Diner Shake. Test Grill has no opening hours, so it's always closed.
const DINER = storefront("testdiner");
const SHAKE = "00000000-0000-4000-9000-0000000000e3";

test("a customer orders with a size and options for delivery and follows the order", async ({ page }) => {
  await page.goto(`${DINER}/`);
  await page.getByRole("button", { name: "Add Diner Fries" }).click();
  const fries = page.getByRole("dialog", { name: "Diner Fries" });
  // A required dip must be chosen first.
  await fries.getByRole("button", { name: /Add to cart/ }).click();
  await expect(fries.getByRole("alert")).toHaveText("Choose Dip.");
  await fries.getByRole("radio", { name: "Large" }).check();
  await fries.getByRole("radio", { name: "Chilli" }).check();
  await fries.getByRole("button", { name: "More" }).click();
  await fries.getByRole("button", { name: "Add to cart · Rs 640" }).click();
  await expect(fries).toBeHidden();

  await page.getByRole("button", { name: "Add Diner Burger" }).click();
  const burger = page.getByRole("dialog", { name: "Diner Burger" });
  await burger.getByRole("checkbox", { name: "Cheese" }).check();
  await burger.getByRole("button", { name: "Add to cart · Rs 550" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Cart: 3 items" })).toBeAttached();

  await page.getByRole("link", { name: "Checkout · 3 items · Rs 1,190" }).click();
  await expect(page).toHaveURL(`${DINER}/checkout`);
  const total = page.getByRole("complementary", { name: "Order total" });
  await expect(total).toContainText("Rs 1,190");
  await page.getByRole("radio", { name: "Delivery" }).check();
  await expect(total).toContainText("DeliveryRs 150");
  await expect(total).toContainText("TotalRs 1,340");
  await expect(page.getByRole("listitem", { name: "Diner Fries" })).toContainText("Large · Chilli");

  // Missing details are explained next to each field.
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await expect(page.getByText("Enter your phone number.")).toBeVisible();
  await page.getByLabel("Name").fill("Fake Customer");
  await page.getByLabel("Phone").fill("+92 300 0000000");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByText("Enter the delivery address.")).toBeVisible();
  await page.getByLabel("Delivery address").fill("2 Fake Road");
  await page.getByRole("button", { name: "Place order" }).click();

  // Tracking: the code sits after "#", never in the path or query.
  await expect(page).toHaveURL(new RegExp(`^${DINER}/order#[A-Za-z0-9_-]{43}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
  await expect(page.getByText(/^Order #\d+ · Delivery · Main$/)).toBeVisible();
  const details = page.getByRole("complementary", { name: "Order details" });
  await expect(details).toContainText("2 × Diner FriesLarge · Chilli");
  await expect(details).toContainText("TotalRs 1,340");
  await expect(details).toContainText("Pay cash on delivery.");
  await expect(page.getByText("Fake Customer")).toHaveCount(0);

  // The cart is empty again, and the storefront links back to the order.
  await page.goto(`${DINER}/`);
  await expect(page.getByRole("link", { name: /^Checkout ·/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your cart" })).toContainText("Your cart is empty");
  await page.getByRole("link", { name: /^Your order #\d+$/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
});

test("a price that changed after the quote is shown and must be confirmed again", async ({ page }) => {
  await page.goto(`${DINER}/`);
  // Nothing to choose, so it goes straight into the cart and the button becomes a stepper.
  await page.getByRole("button", { name: "Add Diner Shake" }).click();
  await expect(page.getByRole("group", { name: "Diner Shake in your cart" })).toContainText("1");
  await page.getByRole("link", { name: /^Checkout ·/ }).click();
  const total = page.getByRole("complementary", { name: "Order total" });
  await expect(total).toContainText("TotalRs 300");
  await page.getByLabel("Name").fill("Fake Customer");
  await page.getByLabel("Phone").fill("+92 300 0000000");

  localSql(`update app.menu_items set base_price_minor = 35000 where id = '${SHAKE}'`);
  try {
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Prices changed" })).toContainText("Prices changed since you opened your cart. The new total is Rs 350.");
    await expect(total).toContainText("TotalRs 350");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Order details" })).toContainText("TotalRs 350");
  } finally {
    localSql(`update app.menu_items set base_price_minor = 30000 where id = '${SHAKE}'`);
  }
});

test("a closed restaurant can be browsed but not added to", async ({ page }) => {
  await page.goto(`${storefront("testgrill")}/`);
  await expect(page.getByRole("status").filter({ hasText: "We're closed right now." })).toBeVisible();
  // Items still open to show what's in them, without an Add to cart button.
  await page.getByRole("button", { name: "Add Grill Burger" }).click();
  const sheet = page.getByRole("dialog", { name: "Grill Burger" });
  await expect(sheet).toContainText("We're closed right now.");
  await expect(sheet.getByRole("button", { name: /Add to cart/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("region", { name: "Your cart" })).toContainText("Your cart is empty");
});

test("checkout still refuses a closed branch when the cart was filled earlier", async ({ page }) => {
  await page.goto(`${storefront("testgrill")}/`);
  // A cart left over from when the restaurant was open (the cart lives in the browser).
  const burger = localSql("select id from app.menu_items where name = 'Grill Burger'");
  await page.evaluate((itemId) => localStorage.setItem("cart:v1", JSON.stringify({ lines: [{
    key: itemId, itemId, variantId: null, optionIds: [], quantity: 1, name: "Grill Burger", detail: "", unitPriceMinor: 0,
  }] })), burger);
  await page.goto(`${storefront("testgrill")}/checkout`);
  const total = page.getByRole("complementary", { name: "Order total" });
  await expect(total).toContainText("This branch is closed right now.");
  await expect(page.getByRole("button", { name: /Place order/ })).toBeDisabled();
});

test("tracking pages aren't cached or referred, and a wrong code finds nothing", async ({ page, request }) => {
  for (const path of ["/order", "/checkout"]) {
    const res = await request.get(`${DINER}${path}`);
    expect(res.status(), path).toBe(200);
    expect(res.headers()["cache-control"], path).toBe("no-store");
    expect(res.headers()["referrer-policy"], path).toBe("no-referrer");
    expect(await res.text(), path).toContain('content="noindex, nofollow"');
  }
  await page.goto(`${DINER}/order#${"A".repeat(43)}`);
  // Next.js adds its own hidden route announcer with the same role, so match by text.
  await expect(page.getByRole("alert").filter({ hasText: "Order not found" })).toHaveText("Order not found. Check the link you were given.");
});
