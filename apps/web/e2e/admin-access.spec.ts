import { expect, test, type Page } from "@playwright/test";

import { ADMIN, PLATFORM, storefront } from "./hosts";

const A = "00000000-0000-4000-a000-00000000000a"; // Test Grill
const B = "00000000-0000-4000-a000-00000000000b"; // Test Pizza

async function signIn(page: Page, email: string, next = "/") {
  await page.goto(`${ADMIN}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an owner sees only their business, starting on its dashboard, and its menu", async ({ page }) => {
  // One business: signing in opens it straight away, on its start page.
  await signIn(page, "owner.grill@example.test");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  // Switch business still shows the list, with only their own business.
  await page.getByRole("link", { name: /Test Grill.*Switch business/ }).click();
  await expect(page.getByRole("heading", { name: "Your businesses" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Test Grill/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Test Pizza/ })).toHaveCount(0);

  await page.getByRole("link", { name: /Test Grill/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Menu" }).first().click();
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Test Grill.*Switch business/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Grill Burger", exact: true })).toBeVisible();
  await expect(page.getByText("Margherita")).toHaveCount(0);
});

test("an owner gets 404 for another business, even with its exact id", async ({ page }) => {
  await signIn(page, "owner.grill@example.test");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const res = await page.goto(`${ADMIN}/t/${B}/menu`);
  expect(res?.status()).toBe(404);
  await expect(page.getByText("Margherita")).toHaveCount(0);
});

test("a person in two businesses can open both", async ({ page }) => {
  await signIn(page, "multi@example.test");
  await expect(page.getByRole("link", { name: /Test Grill/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Test Pizza/ })).toBeVisible();
  await page.goto(`${ADMIN}/t/${B}/menu`);
  const margherita = page.getByRole("row", { name: /Margherita/ });
  await expect(margherita.getByRole("link", { name: "Margherita", exact: true })).toBeVisible();
  // Each business's own currency (Test Pizza: USD); its sizes make a price range.
  await expect(margherita).toContainText("US$12 – US$17");
});

test("a disabled membership shows no businesses and no menu", async ({ page }) => {
  await signIn(page, "disabled@example.test");
  await expect(page.getByText("isn't part of any business yet")).toBeVisible();
  expect((await page.goto(`${ADMIN}/t/${A}/menu`))?.status()).toBe(404);
});

test("signed-out visitors go to sign-in and come back where they were going", async ({ page }) => {
  await page.goto(`${ADMIN}/t/${A}/menu`);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill("kitchen.grill@example.test");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${ADMIN}/t/${A}/menu`);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Test Grill.*Kitchen/ })).toBeVisible();
});

test("a wrong password is refused", async ({ page }) => {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel("Email").fill("owner.grill@example.test");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  // getByRole("alert") would also match the route announcer Next.js adds to every page.
  await expect(page.getByText("Wrong email or password.")).toBeVisible();
  // The email stays filled in after a failed attempt.
  await expect(page.getByLabel("Email")).toHaveValue("owner.grill@example.test");
});

test("navigation only shows what the role allows", async ({ page }) => {
  await signIn(page, "kitchen.grill@example.test", `/t/${A}/menu`);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Menu" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByText("Orders")).toBeVisible();
  await expect(nav.getByText("Staff")).toHaveCount(0);
  await expect(nav.getByText("Settings")).toHaveCount(0);
});

test("the theme can be switched and is remembered", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${ADMIN}/login`);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");

  await page.getByRole("radio", { name: "Dark theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("radio", { name: "Dark theme" })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("radio", { name: "Match system theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("sign-in never redirects to another site", async ({ page }) => {
  await signIn(page, "owner.grill@example.test", "//evil.example/steal");
  // Back to this host's start: their one business's dashboard.
  await expect(page).toHaveURL(new RegExp(`^${ADMIN}/t/[0-9a-f-]{36}/dashboard$`));
});

test("the session cookie is host-only and sign-out ends it", async ({ page, context }) => {
  await signIn(page, "owner.grill@example.test");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const auth = (await context.cookies()).filter((c) => c.name.includes("auth-token"));
  expect(auth.length).toBeGreaterThan(0);
  for (const c of auth) expect(c.domain).toBe("admin.localhost");

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto(`${ADMIN}/`);
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("internal routes and unknown hosts are not reachable", async ({ request }) => {
  expect((await request.get(`${ADMIN}/admin/login`)).status()).toBe(404);
  // Internal paths can't be reached from a storefront host either, and unknown hosts are 404.
  expect((await request.get(`${storefront("testgrill")}/site/testgrill.localhost`)).status()).toBe(404);
  expect((await request.get(`${storefront("no-such-business")}/`)).status()).toBe(404);
  expect((await request.get(`${PLATFORM}/platform/tenants`)).status()).toBe(404);
});
