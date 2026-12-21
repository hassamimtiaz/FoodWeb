import { expect, test, type Page } from "@playwright/test";

import { ADMIN, PLATFORM } from "./hosts";

async function signIn(page: Page, base: string, email: string, next = "/") {
  await page.goto(`${base}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("signed-out visitors go to the platform sign-in", async ({ page }) => {
  await page.goto(`${PLATFORM}/tenants`);
  await expect(page).toHaveURL(`${PLATFORM}/login?next=%2Ftenants`);
  await expect(page.getByRole("heading", { name: "Platform sign in" })).toBeVisible();
});

test("a platform owner sees every business", async ({ page }) => {
  await signIn(page, PLATFORM, "platform@example.test");
  await expect(page).toHaveURL(`${PLATFORM}/tenants`);
  await expect(page.getByRole("heading", { name: "Businesses", exact: true })).toBeVisible();
  const foodweb = page.getByRole("row", { name: /Food Web/ });
  await expect(foodweb).toContainText("foodweb.localhost");
  await expect(foodweb).toContainText("owner.foodweb@example.test");
  await expect(foodweb).toContainText("Active");
  await expect(page.getByRole("row", { name: /Test Pizza/ })).toBeVisible();
});

test("restaurant staff can't use the platform console", async ({ page }) => {
  await signIn(page, PLATFORM, "owner.foodweb@example.test");
  await expect(page.getByRole("heading", { name: "No platform access" })).toBeVisible();
  await expect(page.getByText("owner.foodweb@example.test")).toHaveCount(0);
  const res = await page.goto(`${PLATFORM}/tenants`);
  expect(res?.status()).toBe(403);
  await expect(page.getByText("Food Web")).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("a restaurant-admin session doesn't carry over to the platform", async ({ page }) => {
  await signIn(page, ADMIN, "platform@example.test");
  await expect(page.getByRole("heading", { name: "Your businesses" })).toBeVisible();
  // Platform owners get no implicit access to businesses (spec 6.2).
  await expect(page.getByText("isn't part of any business yet")).toBeVisible();

  await page.goto(`${PLATFORM}/tenants`);
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("unknown platform pages are 404", async ({ page }) => {
  await signIn(page, PLATFORM, "platform@example.test");
  await expect(page).toHaveURL(`${PLATFORM}/tenants`);
  expect((await page.goto(`${PLATFORM}/nope`))?.status()).toBe(404);
});
