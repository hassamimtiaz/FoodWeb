import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";

// Menu editing uses Test Cafe (fixture, empty menu), never Test Grill or Test Pizza, whose
// menus other tests check. Names carry a random suffix so runs never collide.
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";

// The price label also reads out its currency suffix ("Price PKR"), and must not match "Price change".
const basePrice = (page: Page) => page.getByRole("textbox", { name: /^Price(?! change)/ });

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an owner builds a category with a sized item, edits it, marks it sold out and archives it", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  const category = `Sides ${suffix}`;
  const item = `Fries ${suffix}`;

  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();

  // Add two categories; the item goes in the second, so it isn't the dropdown's first choice.
  for (const name of [`Mains ${suffix}`, category]) {
    await page.getByRole("button", { name: "Add category" }).first().click();
    const addDialog = page.getByRole("dialog", { name: "Add category" });
    await addDialog.getByLabel("Name").fill(name);
    await addDialog.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name })).toBeVisible(); // page refreshed with it
  }
  const region = page.getByRole("region", { name: category });
  await expect(region.getByText("No items in this category yet.")).toBeVisible();

  // Add an item with three sizes; the form shows what each size costs.
  await region.getByRole("link", { name: `Add item to ${category}` }).click();
  await expect(page.getByRole("heading", { name: "Add item" })).toBeVisible();
  await expect(page.getByLabel("Category")).toHaveValue(/.+/);
  await page.getByLabel("Name", { exact: true }).fill(item);
  await basePrice(page).fill("250");
  for (const [i, [name, change]] of [["Small", "0"], ["Medium", "100"], ["Large", "200"]].entries()) {
    await page.getByRole("button", { name: "Add size" }).click();
    await expect(page.getByLabel(`Size ${i + 1} name`)).toBeFocused();
    await page.getByLabel(`Size ${i + 1} name`).fill(name!);
    await page.getByLabel("Price change").nth(i).fill(change!);
  }
  await expect(page.getByRole("listitem").filter({ has: page.getByLabel("Size 3 name") })).toContainText("450");
  await page.getByRole("button", { name: "Add item" }).click();

  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  const row = region.getByRole("row", { name: new RegExp(item) });
  await expect(row).toContainText("Small · Medium · Large");
  await expect(row).toContainText(/250.*450/);
  await expect(row).toContainText("On menu");

  // A bad price is refused with a message, and what was typed stays.
  await row.getByRole("link", { name: item }).click();
  await expect(page.getByRole("heading", { name: item })).toBeVisible();
  await basePrice(page).fill("abc");
  await page.getByLabel("Description (optional)").fill("Crispy and salted");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter a price of zero or more.")).toBeVisible();
  await expect(page.getByLabel("Description (optional)")).toHaveValue("Crispy and salted");
  // Regression: a failed save once reset the category dropdown to the first category.
  await expect(page.getByLabel("Category").locator("option:checked")).toHaveText(category);

  // Fix it and drop a size.
  await basePrice(page).fill("300");
  await page.getByRole("button", { name: "Remove size Large" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  await expect(row).toContainText("Small · Medium");
  await expect(row).not.toContainText("Large");
  await expect(row).toContainText(/300.*400/);

  // Sold out and back, in one click each.
  await row.getByRole("button", { name: `Mark ${item} sold out` }).click();
  await expect(row).toContainText("Sold out");
  await row.getByRole("button", { name: `Mark ${item} available` }).click();
  await expect(row).toContainText("On menu");

  // Rename and hide the category.
  await region.getByRole("button", { name: `Edit category ${category}` }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit category" });
  await editDialog.getByLabel("Name").fill(`${category} (old)`);
  await editDialog.getByLabel("Show on the menu").uncheck();
  await editDialog.getByRole("button", { name: "Save category" }).click();
  const renamed = page.getByRole("region", { name: `${category} (old)` });
  await expect(renamed.getByText("Hidden")).toBeVisible();

  // A category with items can't be archived; archive the item first.
  await renamed.getByRole("button", { name: /Archive category/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Move them to another category or archive them first.");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

  await renamed.getByRole("link", { name: item }).click();
  await page.getByRole("button", { name: "Archive item" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive item" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  await expect(renamed.getByText("No items in this category yet.")).toBeVisible();

  await renamed.getByRole("button", { name: /Archive category/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive category" }).click();
  await expect(renamed).toHaveCount(0);

  const mains = page.getByRole("region", { name: `Mains ${suffix}` });
  await mains.getByRole("button", { name: /Archive category/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive category" }).click();
  await expect(mains).toHaveCount(0);
});

test("staff without menu editing rights see the menu read-only", async ({ page }) => {
  await signIn(page, "cashier.grill@example.test", `/t/${GRILL}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByText("Grill Burger")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Grill Burger" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /sold out/ })).toHaveCount(0);

  expect((await page.goto(`${ADMIN}/t/${GRILL}/menu/items/new`))?.status()).toBe(403);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/menu/items/00000000-0000-4000-9000-0000000000a1`))?.status()).toBe(403);
});

test("an owner can't open another business's item, even with its exact id", async ({ page }) => {
  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  // Test Grill's item, inside Test Cafe's admin: not found.
  expect((await page.goto(`${ADMIN}/t/${CAFE}/menu/items/00000000-0000-4000-9000-0000000000a1`))?.status()).toBe(404);
});

test("an owner creates an option group, adds it to an item, and archives it", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  const group = `Dips ${suffix}`;
  const category = `Options ${suffix}`;
  const item = `Wings ${suffix}`;

  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await page.getByRole("link", { name: "Option groups" }).click();
  await expect(page.getByRole("heading", { name: "Option groups", exact: true })).toBeVisible();

  // Create the group; the rule is shown in words as it's typed.
  await page.getByRole("link", { name: "Add option group" }).first().click();
  await page.getByLabel(/^Name/).fill(group); // the label also reads out its hint
  await page.getByLabel("Customers can choose up to").fill("2");
  await expect(page.getByText("Optional, up to 2")).toBeVisible();
  await page.getByLabel("Option 1 name").fill("Garlic");
  await page.getByLabel("Extra price").first().fill("50");
  await page.getByRole("button", { name: "Add option" }).click();
  await expect(page.getByLabel("Option 2 name")).toBeFocused();
  await page.getByLabel("Option 2 name").fill("Chilli");
  await page.getByLabel("Extra price").nth(1).fill("50");
  await page.getByRole("button", { name: "Add group" }).click();

  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu/options`);
  const card = page.getByRole("listitem").filter({ hasText: group });
  await expect(card).toContainText("Optional, up to 2 · used by 0 items");
  await expect(card).toContainText("Garlic +Rs 50");

  // A required count higher than the options offered is refused, and the options stay.
  await card.getByRole("link", { name: group }).click();
  await page.getByLabel("Customers must choose at least").fill("3");
  await page.getByLabel("Customers can choose up to").fill("3");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Customers must pick 3, but only 2 options are offered.")).toBeVisible();
  await expect(page.getByLabel("Option 2 name")).toHaveValue("Chilli");
  await page.getByRole("link", { name: "Cancel" }).click();

  // Add it to a new item.
  await page.getByRole("link", { name: "Menu", exact: true }).first().click();
  await page.getByRole("button", { name: "Add category" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill(category);
  await page.getByRole("dialog").getByRole("button", { name: "Add category" }).click();
  const region = page.getByRole("region", { name: category });
  await region.getByRole("link", { name: `Add item to ${category}` }).click();
  await page.getByLabel("Name", { exact: true }).fill(item);
  await basePrice(page).fill("900");
  await page.getByLabel("Add an option group").selectOption({ label: `${group} (Optional, up to 2)` });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: `Remove ${group} from this item` })).toBeVisible();
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  const row = region.getByRole("row", { name: new RegExp(item) });
  await expect(row).toContainText(`Options: ${group}`);

  // Archiving the group takes it off the item.
  await page.getByRole("link", { name: "Option groups" }).click();
  await expect(card).toContainText("used by 1 item");
  await card.getByRole("link", { name: group }).click();
  await page.getByRole("button", { name: "Archive group" }).click();
  await expect(page.getByRole("dialog")).toContainText("It's removed from the 1 item that offer it.");
  await page.getByRole("dialog").getByRole("button", { name: "Archive group" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu/options`);
  await expect(page.getByText(group)).toHaveCount(0);
  await page.getByRole("link", { name: "Menu", exact: true }).first().click();
  await expect(row).not.toContainText("Options:");
});

test("staff without menu editing rights see option groups read-only", async ({ page }) => {
  await signIn(page, "cashier.grill@example.test", `/t/${GRILL}/menu/options`);
  await expect(page.getByRole("heading", { name: "Option groups", exact: true })).toBeVisible();
  await expect(page.getByText("No option groups yet")).toBeVisible(); // Test Pizza's Toppings stay hidden
  await expect(page.getByRole("link", { name: "Add option group" })).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/menu/options/new`))?.status()).toBe(403);
  // Test Pizza's group, from Test Grill: 403 for this role before anything is looked up.
  expect((await page.goto(`${ADMIN}/t/${GRILL}/menu/options/00000000-0000-4000-9200-0000000000b1`))?.status()).toBe(403);
});

test("an owner can't open another business's option group", async ({ page }) => {
  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  expect((await page.goto(`${ADMIN}/t/${CAFE}/menu/options/00000000-0000-4000-9200-0000000000b1`))?.status()).toBe(404);
});

test("an owner uploads, sees, replaces and removes an item photo; disguised files are refused", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  const category = `Photos ${suffix}`;
  const item = `Burger ${suffix}`;
  const photoFile = path.join(__dirname, "fixtures", "photo.jpg");

  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await page.getByRole("button", { name: "Add category" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill(category);
  await page.getByRole("dialog").getByRole("button", { name: "Add category" }).click();
  const region = page.getByRole("region", { name: category });
  await region.getByRole("link", { name: `Add item to ${category}` }).click();
  await page.getByLabel("Name", { exact: true }).fill(item);
  await basePrice(page).fill("700");

  // A script named .jpg can't even be opened for cropping (the server also checks the bytes;
  // see the media database tests).
  await page.getByLabel("Upload photo").setInputFiles({ name: "evil.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<script>alert(1)</script>") });
  const crop = page.getByRole("dialog", { name: "Crop photo" });
  await expect(crop.getByText("This file couldn't be opened as an image.")).toBeVisible();
  await crop.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("img", { name: "Item photo" })).toHaveCount(0);

  // A real photo is cropped to a square, uploads, previews and is saved with the item.
  await page.getByLabel("Upload photo").setInputFiles(photoFile);
  await expect(crop.getByText("360 × 360 pixels selected")).toBeVisible();
  await crop.getByRole("button", { name: "Crop and upload" }).click();
  await expect(page.getByRole("img", { name: "Item photo" })).toBeVisible();
  await expect.poll(() => page.getByRole("img", { name: "Item photo" }).evaluate((img: HTMLImageElement) => img.naturalWidth === img.naturalHeight && img.naturalWidth > 0)).toBe(true);
  await expect(page.getByText("Replace photo")).toBeVisible();
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  const row = region.getByRole("row", { name: new RegExp(item) });
  await expect(row.locator("img")).toBeVisible();
  // The thumbnail really loads (signed link to the private bucket).
  await expect.poll(() => row.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  // Replace, then remove.
  await row.getByRole("link", { name: item }).click();
  await expect(page.getByRole("img", { name: "Item photo" })).toBeVisible();
  await page.getByLabel("Replace photo").setInputFiles(photoFile);
  await page.getByRole("dialog", { name: "Crop photo" }).getByRole("button", { name: "Crop and upload" }).click();
  await expect(page.getByText("Uploading…")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByText("No photo")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/menu`);
  await expect(row.locator("img")).toHaveCount(0);
});
