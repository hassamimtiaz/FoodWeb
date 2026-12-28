import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN } from "./hosts";

// Branding and contact details use Test Cafe, which starts with no stored branding. The two
// tests touch different settings, so they can run in parallel.
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const logoFile = path.join(__dirname, "fixtures", "photo.jpg");

async function signIn(page: Page, email: string, next: string) {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const publishedBadge = (page: Page) => page.getByRole("complementary", { name: "Preview and publishing" });

test("an owner edits the branding draft, fixes unreadable text, adds a logo and publishes", async ({ page }) => {
  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/menu`);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${CAFE}/settings/branding`);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

  // Defaults named after the business; nothing published and nothing to publish yet.
  await expect(page.getByLabel("Business name")).toHaveValue("Test Cafe");
  const aside = publishedBadge(page);
  await expect(aside.getByText("Not published")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish branding" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled(); // nothing changed

  await page.getByLabel("Business name").fill("Cafe Brand Test");
  await page.getByLabel("Tagline").fill("Fake coffee, real tests");
  await page.getByRole("textbox", { name: "Main colour", exact: true }).fill("#E3A008");
  // Light text on a white background is refused, with the ratio shown while typing.
  await page.getByRole("textbox", { name: "Text colour", exact: true }).fill("#F5F5F5");
  await expect(page.getByText(/on the background \(needs 4.5:1\)/)).toBeVisible();
  await page.getByLabel("Font").selectOption("poppins");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/hard to read on the background/)).toBeVisible();
  // The typed values survive the failed save.
  await expect(page.getByLabel("Business name")).toHaveValue("Cafe Brand Test");
  await expect(page.getByLabel("Font")).toHaveValue("poppins");

  await page.getByRole("textbox", { name: "Text colour", exact: true }).fill("#111111");
  await expect(page.getByText(/on the background \(easy to read\)/)).toBeVisible();
  // The preview follows the form before anything is saved.
  await expect(page.getByRole("img", { name: "Storefront preview" }).getByText("Fake coffee, real tests")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish branding" })).toBeDisabled(); // unsaved changes
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();

  await page.getByRole("button", { name: "Publish branding" }).click();
  await expect(page.getByText("Branding published.")).toBeVisible();
  await expect(aside.getByText("Up to date")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish branding" })).toBeDisabled();

  // A logo: uploaded, checked and shown, then saved and published.
  await page.getByLabel("Upload logo").setInputFiles(logoFile);
  await expect(page.getByRole("img", { name: "Logo" })).toBeVisible();
  await expect(aside.getByText("Unpublished changes")).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish branding" }).click();
  await expect(aside.getByText("Up to date")).toBeVisible();

  // Everything is still there after a reload, and the logo really loads.
  await page.reload();
  await expect(page.getByLabel("Business name")).toHaveValue("Cafe Brand Test");
  await expect(page.getByRole("textbox", { name: "Main colour", exact: true })).toHaveValue("#E3A008");
  await expect(page.getByLabel("Font")).toHaveValue("poppins");
  await expect(aside.getByText(/Last published/)).toBeVisible();
  await expect.poll(() => page.getByRole("img", { name: "Logo" }).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test("an owner saves contact details; invalid ones are explained", async ({ page }) => {
  await signIn(page, "owner.cafe@example.test", `/t/${CAFE}/settings/contact`);
  await expect(page.getByRole("link", { name: "Contact details" })).toHaveAttribute("aria-current", "page");

  await page.getByLabel("Phone").fill("call me");
  await page.getByLabel("Email").fill("orders@cafe.example.test");
  await page.getByRole("button", { name: "Save contact details" }).click();
  await expect(page.getByText("Enter a phone number like +92 300 1234567.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("orders@cafe.example.test");

  await page.getByLabel("Phone").fill("+92 300 1234567");
  await page.getByLabel("Address").fill("1 Fake Street\nTest Town");
  await page.getByRole("button", { name: "Save contact details" }).click();
  await expect(page.getByText("Contact details saved.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Phone")).toHaveValue("+92 300 1234567");
  await expect(page.getByLabel("Address")).toHaveValue("1 Fake Street\nTest Town");
  await expect(page.getByLabel("WhatsApp")).toHaveValue("");
});

test("staff without branding rights get no Settings link and a 403 on its pages", async ({ page }) => {
  await signIn(page, "manager.grill@example.test", `/t/${GRILL}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Settings")).toHaveCount(0);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/settings/branding`))?.status()).toBe(403);
  expect((await page.goto(`${ADMIN}/t/${GRILL}/settings/contact`))?.status()).toBe(403);
});
