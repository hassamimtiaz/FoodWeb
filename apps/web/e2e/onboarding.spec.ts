import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, PLATFORM, storefront } from "./hosts";

// Businesses created here belong to the test platform owner, and owners use @example.test
// (never emailed: the mailer refuses reserved test domains); the fixture cleanup removes them.
async function signIn(page: Page, next = "/tenants/new") {
  await page.goto(`${PLATFORM}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill("platform@example.test");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "New business" })).toBeVisible();
}

/** Creates a business through the console; leaves the page on its detail page. */
async function createBusiness(page: Page, email?: string) {
  const suffix = randomUUID().slice(0, 6);
  const name = `Kebab House ${suffix}`;
  const slug = `kebab-house-${suffix}`;
  const ownerEmail = email ?? `owner.kebab.${suffix}@example.test`;
  await signIn(page);

  await page.getByLabel("Business name").fill(name);
  // A subdomain, suggested from the name.
  await page.getByRole("radio", { name: /^Subdomain/ }).check();
  await expect(page.getByRole("textbox", { name: /^Subdomain/ })).toHaveValue(slug);
  await page.getByLabel("Owner's email").fill(ownerEmail);
  await expect(page.getByLabel("Currency")).toHaveValue("PKR");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Karachi");
  await page.getByRole("button", { name: "Create business" }).click();

  await expect(page).toHaveURL(new RegExp(`${PLATFORM}/tenants/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return { name, slug, ownerEmail };
}

/** Sends a new invite from the detail page and returns the link shown once. */
async function newInviteLink(page: Page) {
  const field = page.getByLabel("Invite link");
  const previous = (await field.count()) ? await field.inputValue() : "";
  await page.getByRole("button", { name: "Send new invite" }).click();
  await expect(page.getByText("Invite created, email not sent")).toBeVisible();
  await expect(field).not.toHaveValue(previous);
  const link = await field.inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  return link.replace(/^https?:\/\/[^/]+/, ADMIN);
}

/** A signed-out browser for the invited person. */
const freshPage = async (browser: Browser) => (await browser.newContext()).newPage();

test("a platform owner creates a business, and the invited owner accepts and lands in it", async ({ page, browser }) => {
  const { name, slug, ownerEmail } = await createBusiness(page);
  await expect(page.getByRole("region", { name: "Status" }).getByText("Setting up", { exact: true })).toBeVisible();
  await expect(page.getByText("Complete", { exact: true })).toBeVisible();
  await expect(page.getByText(`${slug}.localhost`, { exact: true }).first()).toBeVisible();
  // The invite was created with the business; test addresses are never emailed.
  await expect(page.getByText("Invite pending")).toBeVisible();
  await expect(page.getByLabel("Owner's email")).toHaveValue(ownerEmail);

  const link = await newInviteLink(page);
  await page.getByRole("link", { name: "All businesses" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Invite pending");

  // The owner opens the link signed out, creates an account and lands in the new business.
  const owner = await freshPage(browser);
  await owner.goto(link);
  await expect(owner.getByRole("heading", { name })).toBeVisible();
  await expect(owner.getByLabel("Email")).toHaveValue(ownerEmail);
  await owner.getByLabel(/^Password/).fill("correct-horse-1");
  await owner.getByLabel("Confirm password").fill("correct-horse-1");
  await owner.getByRole("button", { name: "Create account and accept" }).click();
  // A business still being set up opens on "Get ready to open", the list of what's left.
  await expect(owner).toHaveURL(/\/t\/[0-9a-f-]{36}\/launch$/);
  await expect(owner.getByText("Still being set up")).toBeVisible();

  // The link is now used up for anyone else.
  const other = await freshPage(browser);
  await other.goto(link);
  await expect(other.getByRole("heading", { name: "This invite link isn't valid" })).toBeVisible();

  // The console shows the owner.
  await page.getByRole("row", { name: new RegExp(name) }).getByRole("link").click();
  await expect(page.getByText(ownerEmail)).toBeVisible();
  await expect(page.getByRole("button", { name: /Send/ })).toHaveCount(0);
});

test("an invite can't be accepted by a different account, and a replaced link stops working", async ({ page, browser }) => {
  await createBusiness(page);
  const first = await newInviteLink(page);
  const second = await newInviteLink(page);

  const visitor = await freshPage(browser);
  await visitor.goto(first);
  await expect(visitor.getByRole("heading", { name: "This invite link isn't valid" })).toBeVisible();

  // Signed in as someone else: told to switch accounts, with the address masked.
  await visitor.goto(`${ADMIN}/login?next=${encodeURIComponent(new URL(second).pathname)}`);
  await visitor.getByLabel("Email").fill("owner.grill@example.test");
  await visitor.getByLabel("Password").fill("password123");
  await visitor.getByRole("button", { name: "Sign in" }).click();
  await expect(visitor.getByText("Different account")).toBeVisible();
  await expect(visitor.getByText(/o•••@example\.test/)).toBeVisible();
  await expect(visitor.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);

  // Signing out returns to sign-in, then back to the invite.
  await visitor.getByRole("button", { name: "Sign out" }).click();
  await expect(visitor).toHaveURL(`${ADMIN}/login?next=${encodeURIComponent(new URL(second).pathname)}`);

  // Revoking the open invite kills the link.
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Invite revoked").first()).toBeVisible();
  await visitor.goto(second);
  await expect(visitor.getByRole("heading", { name: "This invite link isn't valid" })).toBeVisible();
});

test("someone who already has an account signs in and accepts", async ({ page, browser }) => {
  // nobody@example.test is a fixture account with no businesses.
  const { name } = await createBusiness(page, "nobody@example.test");
  const link = await newInviteLink(page);

  const owner = await freshPage(browser);
  await owner.goto(link);
  await owner.getByRole("link", { name: "Sign in" }).click();
  await owner.getByLabel("Email").fill("nobody@example.test");
  await owner.getByLabel("Password").fill("password123");
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner.getByText("Signed in as")).toBeVisible();
  await owner.getByRole("button", { name: "Accept invitation" }).click();
  await expect(owner).toHaveURL(/\/t\/[0-9a-f-]{36}\/launch$/);
  // Their only business opens straight away from the start; the list shows it too.
  await owner.goto(`${ADMIN}/`);
  await expect(owner).toHaveURL(/\/t\/[0-9a-f-]{36}\/launch$/);
  await owner.goto(`${ADMIN}/?pick=1`);
  await expect(owner.getByRole("link", { name: new RegExp(name) })).toBeVisible();
});

test("an unknown invite link says it isn't valid", async ({ page }) => {
  await page.goto(`${ADMIN}/invite/${"x".repeat(43)}`);
  await expect(page.getByRole("heading", { name: "This invite link isn't valid" })).toBeVisible();
});

test("a taken address is refused and the form keeps what was typed", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Business name").fill("Test Grill");
  await page.getByRole("radio", { name: /^Subdomain/ }).check();
  await expect(page.getByRole("textbox", { name: /^Subdomain/ })).toHaveValue("test-grill");
  await page.getByRole("textbox", { name: /^Subdomain/ }).fill("testgrill");
  await page.getByLabel("Owner's email").fill("someone@example.test");
  await page.getByLabel("Currency").selectOption("USD");
  await page.getByRole("button", { name: "Create business" }).click();

  await expect(page.getByText("That address is already taken.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Subdomain/ })).toHaveValue("testgrill");
  await expect(page.getByLabel("Owner's email")).toHaveValue("someone@example.test");
  await expect(page.getByLabel("Currency")).toHaveValue("USD");
});

test("missing fields are explained next to each field", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page.getByText("Enter the business name.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveAttribute("aria-invalid", "true");
});

test("a business gets its own domain, and its address can be changed later", async ({ page }) => {
  const suffix = randomUUID().slice(0, 6);
  await signIn(page);
  await page.getByLabel("Business name").fill(`Shawarma Spot ${suffix}`);
  // Own domain is the default and nothing is prefilled; the short name still comes from the name.
  await expect(page.getByRole("radio", { name: /^Own domain/ })).toBeChecked();
  const domain = page.getByRole("textbox", { name: /^Domain/ });
  await expect(domain).toHaveValue("");
  await expect(page.getByRole("textbox", { name: /^Short name/ })).toHaveValue(`shawarma-spot-${suffix}`);
  await page.getByLabel("Owner's email").fill(`owner.spot.${suffix}@example.test`);

  // Platform hosts are refused, with the reason on the field.
  await domain.fill("admin.localhost");
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page.getByText("That address is used by the platform itself.")).toBeVisible();

  // Pasted with https:// and capitals: tidied.
  await domain.fill(`https://Spot-${suffix}.Example.test/`);
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page).toHaveURL(new RegExp(`${PLATFORM}/tenants/[0-9a-f-]{36}$`));
  await expect(page.getByText(`spot-${suffix}.example.test`, { exact: true })).toBeVisible();

  // Change it to a subdomain: the storefront answers there straight away ("Coming soon" while
  // being set up), and the change is in the activity list.
  await page.getByRole("button", { name: "Change" }).click();
  const dialog = page.getByRole("dialog", { name: "Change storefront address" });
  await expect(dialog.getByRole("textbox", { name: /^Domain/ })).toHaveValue(`spot-${suffix}.example.test`);
  await dialog.getByRole("radio", { name: /^Subdomain/ }).check();
  await dialog.getByRole("textbox", { name: /^Subdomain/ }).fill(`spot-${suffix}`);
  await dialog.getByRole("button", { name: "Save address" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`spot-${suffix}.localhost`, { exact: true })).toBeVisible();
  await expect(page.getByText("Storefront address changed")).toBeVisible();

  const visitor = await page.context().browser()!.newPage();
  await visitor.goto(storefront(`spot-${suffix}`));
  await expect(visitor.getByRole("heading", { name: "Coming soon" })).toBeVisible();

  // Another business's address is refused in the dialog.
  await page.getByRole("button", { name: "Change" }).click();
  await dialog.getByRole("textbox", { name: /^Subdomain/ }).fill("testgrill");
  await dialog.getByRole("button", { name: "Save address" }).click();
  await expect(dialog.getByText("That address is already taken.")).toBeVisible();
});
