import { expect, test, type Browser, type Page } from "@playwright/test";

import { ADMIN, PLATFORM } from "./hosts";
import { clearInbox, linkIn, messagesTo, waitForEmail } from "./mailpit";

// Forgot password on both staff portals. Each test account here exists only for these tests,
// because they change its password; the fixtures set it back to password123 on every run.
// Serial: later tests use the password the first one set.
test.describe.configure({ mode: "serial" });

const OWNER = "reset.owner@example.test";
const PLATFORM_OWNER = "reset.platform@example.test";
const NEW_PASSWORD = `New-pass-${Date.now()}`;
const SUBJECT = "Reset your password";

async function requestLink(page: Page, base: string, email: string) {
  await page.goto(`${base}/login`);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(`${base}/forgot-password`);
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Check your email" })).toContainText(`If an account exists for ${email}`);
}

/** The emailed link, checked to point at this portal's /auth/confirm, opened on the test server. */
async function emailedLink(base: string, email: string): Promise<string> {
  const link = linkIn(await waitForEmail(email, SUBJECT), "Reset password");
  expect(link.hostname).toBe(new URL(base).hostname);
  expect(link.pathname).toBe("/auth/confirm");
  expect(link.searchParams.get("type")).toBe("recovery");
  expect(link.searchParams.get("token_hash")).toBeTruthy();
  return `${base}${link.pathname}${link.search}`;
}

/** Opens the link in a fresh browser, as if on another device. */
async function openOnNewDevice(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(url);
  return page;
}

async function signIn(page: Page, base: string, email: string, password: string) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an owner resets a forgotten password from the emailed link", async ({ page, browser }) => {
  await clearInbox(OWNER);
  await requestLink(page, ADMIN, OWNER);
  const url = await emailedLink(ADMIN, OWNER);

  const phone = await openOnNewDevice(browser, url);
  await expect(phone).toHaveURL(`${ADMIN}/reset-password`);
  await expect(phone.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await expect(phone.getByLabel("Email")).toHaveValue(OWNER);
  await phone.getByLabel(/^New password/).fill(NEW_PASSWORD);
  await phone.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await phone.getByRole("button", { name: "Save new password" }).click();
  await expect(phone).toHaveURL(`${ADMIN}/`);
  await expect(phone.getByRole("heading", { name: "Your businesses" })).toBeVisible();

  // Supabase tells the account its password changed.
  await expect.poll(async () => (await messagesTo(OWNER)).map((m) => m.Subject)).toContain("Your password was changed");

  // The link works once.
  const again = await openOnNewDevice(browser, url);
  await expect(again).toHaveURL(`${ADMIN}/forgot-password?expired=1`);
  await expect(again.getByRole("alert").filter({ hasText: "That link has expired or was already used" })).toBeVisible();

  // The old password no longer works; the new one does.
  const fresh = await (await browser.newContext()).newPage();
  await signIn(fresh, ADMIN, OWNER, "password123");
  await expect(fresh.getByRole("alert").filter({ hasText: "Wrong email or password." })).toBeVisible();
  await signIn(fresh, ADMIN, OWNER, NEW_PASSWORD);
  await expect(fresh.getByRole("heading", { name: "Your businesses" })).toBeVisible();
});

test("the new password must follow the rules and differ from the current one", async ({ page, browser }) => {
  await clearInbox(OWNER);
  await requestLink(page, ADMIN, OWNER);
  const reset = await openOnNewDevice(browser, await emailedLink(ADMIN, OWNER));
  await expect(reset.getByRole("heading", { name: "Choose a new password" })).toBeVisible();

  const save = async (password: string, confirm: string) => {
    await reset.getByLabel(/^New password/).fill(password);
    await reset.getByLabel("Confirm new password").fill(confirm);
    await reset.getByRole("button", { name: "Save new password" }).click();
  };
  await save("short", "short");
  await expect(reset.getByText("Use at least 8 characters.")).toBeVisible();
  await save("long-enough-1", "long-enough-2");
  await expect(reset.getByText("The passwords don't match.")).toBeVisible();
  await save(NEW_PASSWORD, NEW_PASSWORD);
  await expect(reset.getByText("Choose a password different from your current one.")).toBeVisible();
  await expect(reset).toHaveURL(`${ADMIN}/reset-password`);
});

test("an unknown email gets the same answer and no email", async ({ page }) => {
  const nobody = `nobody-${Date.now()}@example.test`;
  await requestLink(page, ADMIN, nobody);
  await page.waitForTimeout(1500);
  expect(await messagesTo(nobody)).toHaveLength(0);
});

test("an ordinary sign-in can't change the password without a reset link", async ({ page }) => {
  await signIn(page, ADMIN, "owner.grill@example.test", "password123");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto(`${ADMIN}/reset-password`);
  await expect(page.getByRole("alert").filter({ hasText: "This reset link has expired or was already used" })).toBeVisible();
  await expect(page.getByLabel(/^New password/)).toHaveCount(0);
  await page.getByRole("link", { name: "Get a new link" }).click();
  await expect(page).toHaveURL(`${ADMIN}/forgot-password`);
});

test("a platform owner resets their password on the platform console", async ({ page, browser }) => {
  await clearInbox(PLATFORM_OWNER);
  await requestLink(page, PLATFORM, PLATFORM_OWNER);
  const reset = await openOnNewDevice(browser, await emailedLink(PLATFORM, PLATFORM_OWNER));
  await expect(reset).toHaveURL(`${PLATFORM}/reset-password`);
  await reset.getByLabel(/^New password/).fill(NEW_PASSWORD);
  await reset.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await reset.getByRole("button", { name: "Save new password" }).click();
  await expect(reset).toHaveURL(`${PLATFORM}/tenants`);
  await expect(reset.getByRole("heading", { name: "Businesses", exact: true })).toBeVisible();

  const fresh = await (await browser.newContext()).newPage();
  await signIn(fresh, PLATFORM, PLATFORM_OWNER, NEW_PASSWORD);
  await expect(fresh).toHaveURL(`${PLATFORM}/tenants`);
});

test("a sign-up email link that fails explains why on the sign-in page, with a reference", async ({ page }) => {
  await page.goto(`${ADMIN}/auth/confirm?token_hash=not-a-real-token&type=email&next=%2Finvite%2Fabc`);
  await expect(page).toHaveURL(/\/login\?next=%2Finvite%2Fabc&link=failed&ref=[0-9A-F]{8}$/);
  const note = page.getByRole("status").filter({ hasText: "That email link didn't work" });
  await expect(note).toContainText(/Reference [0-9A-F]{8}\./);
  // A made-up reference is never shown, so the address can't put text on the page.
  await page.goto(`${ADMIN}/login?link=failed&ref=${encodeURIComponent("call 0300 now")}`);
  await expect(page.getByRole("status").filter({ hasText: "That email link didn't work" })).not.toContainText("Reference");
});
