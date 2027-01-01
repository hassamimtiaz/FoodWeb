import { randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { ADMIN } from "./hosts";
import { localSql } from "./local-db";
import { DINER, SHOP, staff } from "./order-helpers";

// Storefront merchandising (ADR-025) on Test Diner (active, open all week). The promotion test
// adds its own category and items with unique names, so the other Diner tests never see two
// cards for the same dish, and puts Test Diner's storefront settings back at the end.
const photoFile = path.join(__dirname, "fixtures", "photo.jpg");

/** A customer's own browser, with their own forwarded address (the checkout rate limit counts per visitor). */
async function customer(browser: Browser) {
  const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  return (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address } })).newPage();
}

test("an owner promotes items and the storefront shows them", async ({ browser }) => {
  const t = randomUUID().slice(0, 6);
  const category = `Sides ${t}`;
  const rings = `Onion Rings ${t}`;
  const slaw = `Coleslaw ${t}`;
  const [categoryId, ringsId] = localSql(`
    with c as (insert into app.categories (tenant_id, name, slug, published, sort_order)
               values ('${DINER}', '${category}', 'sides-${t}', true, 900) returning id),
         r as (insert into app.menu_items (tenant_id, category_id, name, slug, base_price_minor, published)
               select '${DINER}', id, '${rings}', 'rings-${t}', 25000, true from c returning id),
         s as (insert into app.menu_items (tenant_id, category_id, name, slug, base_price_minor, published, sort_order)
               select '${DINER}', id, '${slaw}', 'slaw-${t}', 15000, true, 20 from c returning id)
    select (select id from c) || ',' || (select id from r);`).split(",");

  try {
    const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/menu/items/${ringsId}`);

    // The item: featured, with two badges (a third can't be picked).
    await owner.getByRole("checkbox", { name: "Featured" }).check();
    await owner.getByRole("checkbox", { name: "Deal" }).check();
    await owner.getByRole("checkbox", { name: "Spicy" }).check();
    await expect(owner.getByRole("checkbox", { name: "New" })).toBeDisabled();
    await owner.getByRole("button", { name: "Save changes" }).click();
    await expect(owner).toHaveURL(new RegExp(`/t/${DINER}/menu$`));

    // The category: a photo, cropped to a square.
    await owner.getByRole("button", { name: `Edit category ${category}` }).click();
    const dialog = owner.getByRole("dialog", { name: "Edit category" });
    await dialog.getByLabel("Upload photo").setInputFiles(photoFile);
    await owner.getByRole("dialog", { name: "Crop photo" }).getByRole("button", { name: "Crop and upload" }).click();
    await expect(dialog.getByRole("img", { name: "Category photo" })).toBeVisible();
    await dialog.getByRole("button", { name: "Save category" }).click();
    await expect(dialog).toHaveCount(0);

    // Settings -> Storefront: the offer bar and the cart suggestion.
    await owner.goto(`${ADMIN}/t/${DINER}/settings/storefront`);
    await owner.getByLabel("Text").fill(`Rings deal ${t}`);
    await owner.getByLabel("Links to").selectOption({ label: category });
    await owner.getByLabel("Suggest items from").selectOption({ label: category });
    await owner.getByRole("button", { name: "Save storefront settings" }).click();
    await expect(owner.getByText("Storefront settings saved.")).toBeVisible();

    // Settings -> Contact details: a wrong site is refused, the Instagram link is saved.
    await owner.goto(`${ADMIN}/t/${DINER}/settings/contact`);
    await owner.getByLabel("Instagram").fill("https://example.com/testdiner");
    await owner.getByRole("button", { name: "Save contact details" }).click();
    await expect(owner.getByText("Paste the link to your Instagram page")).toBeVisible();
    await owner.getByLabel("Instagram").fill("instagram.com/testdiner");
    await owner.getByRole("button", { name: "Save contact details" }).click();
    await expect(owner.getByText("Contact details saved.")).toBeVisible();

    // The customer's storefront.
    const page = await customer(browser);
    await page.goto(`${SHOP}/`);
    const best = page.getByRole("region", { name: "Best sellers" });
    await expect(best.getByRole("article", { name: rings })).toBeVisible();
    await expect(best.getByRole("article", { name: rings }).getByRole("list", { name: "Labels" })).toHaveText(/Spicy.*Deal|Deal.*Spicy/);
    await expect(page.getByRole("region", { name: "Deals" }).getByRole("article", { name: rings })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Explore the menu" }).getByRole("link", { name: category }).locator("img")).toBeVisible();
    await expect(page.getByRole("link", { name: "Test Diner on Instagram" })).toHaveAttribute("href", "https://instagram.com/testdiner");
    await page.getByRole("link", { name: new RegExp(`Rings deal ${t}`) }).click();
    await expect(page).toHaveURL(new RegExp(`#sides-${t}$`));

    // The cart suggests the category's items that aren't in the cart yet.
    await page.getByRole("button", { name: "Add Diner Burger" }).click();
    await page.getByRole("dialog", { name: "Diner Burger" }).getByRole("button", { name: /Add to cart/ }).click();
    const suggestions = page.getByRole("region", { name: "Your cart" }).getByRole("region", { name: "Suggestions" });
    await expect(suggestions.getByRole("button", { name: `Add ${rings}` })).toBeVisible();
    await suggestions.getByRole("button", { name: `Add ${slaw}` }).click();
    await expect(suggestions.getByRole("button", { name: `Add ${slaw}` })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Your cart" }).getByRole("listitem", { name: slaw })).toBeVisible();

    // Checkout offers them too.
    await page.getByRole("link", { name: /^Checkout ·/ }).click();
    await expect(page.getByRole("region", { name: "Suggestions" }).getByRole("button", { name: `Add ${rings}` })).toBeVisible();
  } finally {
    localSql(`
      update app.business_settings set announcement_text = null, announcement_category_id = null, suggestion_category_id = null,
             social_instagram = null where tenant_id = '${DINER}';
      update app.menu_items set published = false, archived_at = now() where tenant_id = '${DINER}' and category_id = '${categoryId}';
      update app.categories set published = false, archived_at = now() where tenant_id = '${DINER}' and id = '${categoryId}';`);
  }
});

test("quick add, pickup or delivery up front, and order again", async ({ browser }) => {
  const page = await customer(browser);
  await page.goto(`${SHOP}/`);

  // Nothing to choose: added from the card, then the stepper changes the quantity.
  await page.getByRole("button", { name: "Add Diner Shake" }).click();
  const stepper = page.getByRole("group", { name: "Diner Shake in your cart" });
  await expect(stepper).toContainText("1");
  await stepper.getByRole("button", { name: "One more Diner Shake" }).click();
  await expect(stepper).toContainText("2");
  await stepper.getByRole("button", { name: "One less Diner Shake" }).click();
  await expect(stepper).toContainText("1");

  // Delivery chosen on the storefront is where checkout starts; pickup is still one tap away.
  await page.getByRole("radiogroup", { name: "Pickup or delivery" }).getByRole("radio", { name: "Delivery" }).click();
  await page.getByRole("link", { name: /^Checkout ·/ }).click();
  await expect(page.getByRole("radio", { name: /^Delivery/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Pickup/ }).check();
  await page.getByLabel("Name").fill(`Again ${randomUUID().slice(0, 6)}`);
  await page.getByLabel("Phone").fill("+92 300 3333333");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();

  // Back on the storefront, the last order can be added again in one tap.
  await page.goto(`${SHOP}/`);
  await expect(page.getByRole("radio", { name: "Pickup" })).toHaveAttribute("aria-checked", "true");
  const again = page.getByRole("region", { name: "Order again" });
  await expect(again).toContainText("Diner Shake");
  await again.getByRole("button", { name: /^Add 1 item/ }).click();
  await expect(again.getByRole("status")).toHaveText("Added to your cart");
  await expect(page.getByRole("region", { name: "Your cart" }).getByRole("listitem", { name: "Diner Shake" })).toBeVisible();
});

test("the storefront's hours and locations open in a dialog", async ({ page }) => {
  await page.goto(`${SHOP}/`);
  await page.getByRole("button", { name: "Hours & locations" }).click();
  const dialog = page.getByRole("dialog", { name: "Hours & locations" });
  await expect(dialog.getByRole("region", { name: "Main" })).toContainText("Get directions");
  await expect(dialog.getByRole("region", { name: "Uptown" })).toContainText("Monday");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});

test("cashiers can't open the storefront settings", async ({ browser }) => {
  const cashier = await staff(browser, "cashier.diner@example.test");
  expect((await cashier.goto(`${ADMIN}/t/${DINER}/settings/storefront`))?.status()).toBe(403);
});
