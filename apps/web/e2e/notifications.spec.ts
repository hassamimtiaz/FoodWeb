import { existsSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN, storefront } from "./hosts";
import { localSql } from "./local-db";
import { customerOrders, DINER, guest, staff } from "./order-helpers";

// Order notifications (spec 14.2, 14.3; M4 WORK-001) on Test Diner. Fixture addresses end in
// @example.test, which the mailer never sends to, so nothing leaves this machine.

const SETTINGS = `/t/${DINER}/settings/notifications`;

test("the owner saves alert addresses and the customer email switch", async ({ browser }) => {
  const page = await staff(browser, "owner.diner@example.test", SETTINGS);
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toHaveAttribute("aria-current", "page");

  await page.getByLabel("Alert address 1").fill("not an email");
  await page.getByRole("button", { name: "Save notification settings" }).click();
  await expect(page.getByText(`"not an email" isn't an email address.`)).toBeVisible();
  // Typed values survive the failed save.
  await expect(page.getByLabel("Alert address 1")).toHaveValue("not an email");

  await page.getByLabel("Alert address 1").fill("Kitchen@Example.test");
  await page.getByLabel("Alert address 2").fill("boss@example.test");
  await page.getByLabel("Email customers about their order").uncheck();
  await page.getByRole("button", { name: "Save notification settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Notification settings saved." })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Alert address 1")).toHaveValue("kitchen@example.test");
  await expect(page.getByLabel("Alert address 2")).toHaveValue("boss@example.test");
  await expect(page.getByLabel("Alert address 3")).toHaveValue("");
  await expect(page.getByLabel("Email customers about their order")).not.toBeChecked();

  // Back to the fixture's settings for the other tests.
  localSql(`update app.business_settings set order_alert_emails = '{}', customer_emails_enabled = true where tenant_id = '${DINER}'`);
});

test("a failed email shows up under delivery problems and Retry clears it", async ({ browser }) => {
  const name = guest();
  await customerOrders(browser, name);
  const orderId = localSql(`select id from app.orders where tenant_id = '${DINER}' and customer_snapshot->>'name' = '${name}'`);
  expect(orderId).toMatch(/^[0-9a-f-]{36}$/);
  // The run started after checkout handles the event first; then the email is marked failed,
  // as if the provider had refused it.
  await expect.poll(() => localSql(`select state from app.outbox_events where tenant_id = '${DINER}' and aggregate_id = '${orderId}' and type = 'order.placed'`))
    .toBe("done");
  localSql(`insert into app.notification_deliveries (tenant_id, event_id, recipient_key, recipient_masked, template, order_id, state, attempts, last_error_redacted)
            select tenant_id, id, 'customer', 'g•••@example.test', 'order_placed', aggregate_id, 'failed', 1, 'Email provider refused the message (HTTP 422).'
              from app.outbox_events where tenant_id = '${DINER}' and aggregate_id = '${orderId}' and type = 'order.placed'`);

  const page = await staff(browser, "owner.diner@example.test", SETTINGS);
  const number = localSql(`select order_number from app.orders where id = '${orderId}'`);
  const problems = page.getByRole("list", { name: "Emails that failed" });
  const row = problems.getByRole("listitem").filter({ hasText: `Order #${number} ·` });
  await expect(row).toContainText("Order received");
  await expect(row).toContainText("Customer");
  await expect(row).toContainText("g•••@example.test");
  await expect(row).toContainText("Email provider refused the message (HTTP 422).");
  await expect(row.getByRole("link", { name: `Order #${number}` })).toHaveAttribute("href", `/t/${DINER}/orders/${orderId}`);

  await row.getByRole("button", { name: /^Retry/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sending again." })).toBeVisible();
  // The customer gave no email at checkout, so the retried email is skipped and leaves the list.
  await expect(row).toHaveCount(0);
  await expect.poll(() => localSql(`select state from app.notification_deliveries where order_id = '${orderId}'`)).toBe("skipped");
});

test("cashiers and kitchen staff can't open the notification settings", async ({ browser }) => {
  for (const email of ["cashier.diner@example.test", "kitchen.diner@example.test"]) {
    const page = await staff(browser, email);
    expect((await page.goto(`${ADMIN}${SETTINGS}`))?.status()).toBe(403);
    await expect(page.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
  }
});

test("the scheduled run needs the worker secret", async ({ request }) => {
  const envFile = path.join(__dirname, "../.env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const secret = process.env.WORKER_SECRET;
  test.skip(!secret, "WORKER_SECRET isn't set in apps/web/.env.local, so the route is off.");

  for (const headers of [{}, { Authorization: "Bearer wrong" }, { Authorization: secret! }] as Record<string, string>[]) {
    const res = await request.post(`${ADMIN}/internal/outbox`, { headers });
    expect(res.status()).toBe(401);
    expect(res.headers()["cache-control"]).toContain("no-store");
  }
  const ok = await request.post(`${ADMIN}/internal/outbox`, { headers: { Authorization: `Bearer ${secret}` } });
  expect(ok.status()).toBe(200);
  expect(Object.keys(await ok.json()).sort()).toEqual(["claimed", "dead", "done", "retried", "tenants"]);
  // The route lives only on the admin host.
  expect((await request.post(`${ADMIN}/admin/internal/outbox`, { headers: { Authorization: `Bearer ${secret}` } })).status()).toBe(404);

  // Vercel Cron calls the deployment's own address (any host) with its user agent: that one
  // path reaches the route, which still needs the secret. Others on that host get the storefront.
  const other = storefront("cron-host-test");
  const cron = { "User-Agent": "vercel-cron/1.0" };
  expect((await request.get(`${other}/internal/outbox`, { headers: cron })).status()).toBe(401);
  const viaCron = await request.get(`${other}/internal/outbox`, { headers: { ...cron, Authorization: `Bearer ${secret}` } });
  expect(viaCron.status()).toBe(200);
  expect((await request.get(`${other}/internal/outbox`, { headers: { Authorization: `Bearer ${secret}` } })).status()).toBe(404);
});
