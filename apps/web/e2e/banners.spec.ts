import { randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { localSql } from "./local-db";
import { DINER, SHOP, staff } from "./order-helpers";

// Promo banners (ADR-025, slice 2) on Test Diner. The test adds its own banners with unique
// headlines and removes every Test Diner banner at the end, so other storefront tests see the
// usual hero again.
const coverFile = path.join(__dirname, "fixtures", "cover.jpg");

async function customer(browser: Browser, reducedMotion: "reduce" | "no-preference" = "no-preference") {
  const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  return (await browser.newContext({ reducedMotion, extraHTTPHeaders: { "x-forwarded-for": address } })).newPage();
}

test("an owner adds banners and customers see a carousel", async ({ browser }) => {
  test.setTimeout(120_000);
  const t = randomUUID().slice(0, 6);
  const burgerDeal = `Burger deal ${t}`;
  const drinks = `Drinks week ${t}`;
  const spare = `Spare ${t}`;

  try {
    const owner = await staff(browser, "owner.diner@example.test", `/t/${DINER}/settings/storefront`);
    async function addBanner(headline: string, link?: { type: "Opens a menu item" | "Goes to a category"; label: string; target: string; button: string }) {
      await owner.getByRole("button", { name: "Add banner" }).click();
      const dialog = owner.getByRole("dialog", { name: "Add banner" });
      await dialog.getByLabel("Upload banner photo").setInputFiles(coverFile);
      await owner.getByRole("dialog", { name: "Crop banner photo" }).getByRole("button", { name: "Crop and upload" }).click();
      await expect(dialog.getByRole("img", { name: "Banner photo" })).toBeVisible();
      await dialog.getByRole("textbox", { name: /^Headline/ }).fill(headline);
      if (link) {
        await dialog.getByRole("combobox", { name: /^Button/ }).selectOption({ label: link.type });
        await dialog.getByRole("combobox", { name: new RegExp(`^${link.label}`) }).selectOption({ label: link.target });
        await dialog.getByRole("textbox", { name: /^Button text/ }).fill(link.button);
      }
      await dialog.getByRole("button", { name: "Add banner" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(owner.getByRole("list", { name: "Banners" }).getByText(headline)).toBeVisible();
    }

    // A button without a link is refused with a field message.
    await owner.getByRole("button", { name: "Add banner" }).click();
    const first = owner.getByRole("dialog", { name: "Add banner" });
    await first.getByRole("textbox", { name: /^Headline/ }).fill("No photo");
    await first.getByRole("button", { name: "Add banner" }).click();
    await expect(first.getByText("Upload a banner photo.")).toBeVisible();
    await first.getByRole("button", { name: "Cancel" }).click();

    await addBanner(drinks, { type: "Goes to a category", label: "Category", target: "Drinks", button: "See drinks" });
    await addBanner(burgerDeal, { type: "Opens a menu item", label: "Menu item", target: "Diner Burger (Mains)", button: "Order now" });
    await addBanner(spare);

    // Reorder: the burger deal goes first; the spare banner is switched off.
    const list = owner.getByRole("list", { name: "Banners" });
    await owner.getByRole("button", { name: `Move banner ${burgerDeal} up` }).click();
    await expect(list.getByRole("listitem").first()).toContainText(burgerDeal);
    await owner.getByRole("checkbox", { name: `Show banner ${spare}` }).uncheck();
    await expect(list.getByRole("listitem").filter({ hasText: spare }).getByText("Off")).toBeVisible();

    // The customer's storefront: two banners, the burger deal first.
    const page = await customer(browser);
    await page.goto(`${SHOP}/`);
    const carousel = page.getByRole("region", { name: "Offers" });
    await expect(carousel.getByRole("group", { name: `1 of 2: ${burgerDeal}` })).toBeVisible();
    await expect(carousel.getByText(spare)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Test Diner" })).toBeAttached();

    // The item button opens the item; the dots and arrows move between banners.
    await carousel.getByRole("button", { name: "Order now" }).click();
    await expect(page.getByRole("dialog", { name: "Diner Burger" })).toBeVisible();
    await page.keyboard.press("Escape");
    await carousel.getByRole("button", { name: "Show banner 2" }).click();
    await expect(carousel.getByRole("group", { name: `2 of 2: ${drinks}` })).toBeVisible();
    await expect(carousel.getByRole("button", { name: "Show banner 2" })).toHaveAttribute("aria-current", "true");
    await carousel.getByRole("button", { name: "Next banner" }).click();
    await expect(carousel.getByRole("group", { name: `1 of 2: ${burgerDeal}` })).toBeVisible();
    await carousel.getByRole("button", { name: "Previous banner" }).click();
    await carousel.getByRole("link", { name: "See drinks" }).click();
    await expect(page).toHaveURL(/#drinks$/);

    // On its own, it moves on after a few seconds (pointer and focus away from it).
    await page.mouse.move(0, 0);
    await page.locator("body").focus();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(carousel.getByRole("group", { name: `1 of 2: ${burgerDeal}` })).toBeVisible({ timeout: 10_000 });
    // The pause button stops it.
    await carousel.getByRole("button", { name: "Pause banners" }).click();
    await expect(carousel.getByRole("button", { name: "Play banners" })).toBeVisible();

    // A visitor who asks for less motion gets no rotation and no pause button.
    const calm = await customer(browser, "reduce");
    await calm.goto(`${SHOP}/`);
    const calmCarousel = calm.getByRole("region", { name: "Offers" });
    await expect(calmCarousel.getByRole("group", { name: `1 of 2: ${burgerDeal}` })).toBeVisible();
    await expect(calmCarousel.getByRole("button", { name: "Pause banners" })).toHaveCount(0);
    await calm.waitForTimeout(7_000);
    await expect(calmCarousel.getByRole("group", { name: `1 of 2: ${burgerDeal}` })).toBeVisible();

    // Deleting asks first.
    await owner.getByRole("button", { name: `Delete banner ${spare}` }).click();
    await owner.getByRole("dialog", { name: "Delete this banner?" }).getByRole("button", { name: "Delete banner" }).click();
    await expect(list.getByText(spare)).toHaveCount(0);
  } finally {
    localSql(`delete from app.storefront_banners where tenant_id = '${DINER}';`);
  }

  // Without banners, the usual hero is back.
  const page = await customer(browser);
  await page.goto(`${SHOP}/`);
  await expect(page.getByRole("region", { name: "Offers" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "See the menu" })).toBeVisible();
});
