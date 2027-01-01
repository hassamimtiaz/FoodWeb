import { expect, test, type Page } from "@playwright/test";
import { ADMIN, storefront } from "./hosts";

// Storefronts only read. Test Pizza has published branding, sizes and an option group; Test
// Grill has no branding (defaults) and a draft category. Test Cafe is left alone: other
// tests change its branding and status at the same time.
const GRILL = "00000000-0000-4000-a000-00000000000a";

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("a customer sees the published storefront with the menu", async ({ page }) => {
  const response = await page.goto(`${storefront("testpizza")}/`);
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Test Pizza");
  // Active storefronts can be indexed.
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Test Pizza" })).toBeVisible();
  await expect(page.getByRole("region", { name: "About Test Pizza" }).getByText("Fake slices", { exact: true })).toBeVisible();

  await expect(page.getByRole("region", { name: "Ordering information" })).toContainText(/Open now|Closed/);
  await page.getByRole("navigation", { name: "Menu categories" }).getByRole("link", { name: "Pizza" }).click();
  await expect(page).toHaveURL(/#pizza$/);

  const item = page.getByRole("article", { name: "Margherita" });
  await expect(item).toContainText(/From \D*12/);
  await expect(item).toContainText("2 sizes · Add-ons available");
  // Sizes and add-ons are in the item's sheet.
  await page.getByRole("button", { name: "Add Margherita" }).click();
  const sheet = page.getByRole("dialog", { name: "Margherita" });
  await expect(sheet.getByRole("radio", { name: "Small" })).toBeChecked();
  await expect(sheet.getByRole("radio", { name: "Large" })).toBeVisible();
  await expect(sheet.getByRole("checkbox", { name: "Olives" })).toBeVisible();
  await expect(sheet).toContainText(/Mushrooms\s*\+\D*1\.5/);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);

  // Search narrows the menu.
  await page.getByRole("searchbox", { name: "Search the menu" }).fill("marg");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search the menu" }).fill("nothing like this");
  await expect(page.getByText("No dishes match")).toBeVisible();
  await page.getByRole("button", { name: "Show the whole menu" }).click();
  await expect(page.getByRole("article", { name: "Margherita" })).toBeVisible();
});

test("draft categories stay hidden and missing branding falls back to defaults", async ({ page }) => {
  await page.goto(`${storefront("testgrill")}/`);
  await expect(page.getByRole("heading", { level: 1, name: "Test Grill" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Menu categories" });
  await expect(nav.getByRole("link")).toHaveText(["Burgers", "Wraps"]);
  await expect(page.getByRole("article", { name: "Grill Burger" })).toBeVisible();
  await expect(page.getByText("Seasonal (draft)")).toHaveCount(0);
});

test("unknown hosts, other paths and images that aren't public are 404", async ({ request }) => {
  expect((await request.get(`${storefront("no-such-business")}/`)).status()).toBe(404);
  expect((await request.get(`${storefront("testpizza")}/cart`)).status()).toBe(404);
  const unknown = await request.get(`${storefront("testpizza")}/media/00000000-0000-4000-a000-000000000000`, { maxRedirects: 0 });
  expect(unknown.status()).toBe(404);
  expect(unknown.headers()["cache-control"]).toBe("no-store");
  expect((await request.get(`${storefront("testpizza")}/media/not-a-uuid`, { maxRedirects: 0 })).status()).toBe(404);
});

test("branding editors preview the storefront; other staff get a 403", async ({ page, browser }) => {
  await signIn(page, "owner.grill@example.test", `/t/${GRILL}/settings/branding`);
  await page.getByRole("link", { name: "Preview storefront" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${GRILL}/preview`);
  await expect(page.getByText("Preview with your draft branding")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Test Grill" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Chicken Wrap" })).toBeVisible();
  // The preview shows the menu without ordering.
  await expect(page.getByRole("button", { name: /^Add / })).toHaveCount(0);
  await expect(page.getByText("Seasonal (draft)")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to branding" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${GRILL}/settings/branding`);

  const cashier = await (await browser.newContext()).newPage();
  await signIn(cashier, "cashier.grill@example.test", `/t/${GRILL}/menu`);
  await expect(cashier.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  expect((await cashier.goto(`${ADMIN}/t/${GRILL}/preview`))?.status()).toBe(403);
});
