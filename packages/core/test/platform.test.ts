// Platform console services, run as the platform runtime role against the fixtures.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { listTenantsForPlatform, resolvePrincipal } from "../src";

const platform = new pg.Pool({
  connectionString: "postgresql://platform_runtime_login:local-platform-runtime@127.0.0.1:54322/postgres",
  max: 2,
});
afterAll(() => platform.end());

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const user = (n: number, email: string) =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-00000000000${n}`, email });

describe("listTenantsForPlatform", () => {
  it("lists every business with its primary host and owner, for a platform owner", async () => {
    const operator = await user(1, "platform@example.test");
    const rows = await listTenantsForPlatform(platform, operator);
    const bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
    expect(bySlug.testgrill).toMatchObject({
      name: "Test Grill", status: "active", primaryHost: "testgrill.localhost", ownerEmail: "owner.grill@example.test",
    });
    expect(bySlug.testpizza).toMatchObject({ primaryHost: "testpizza.localhost", ownerEmail: "owner.pizza@example.test" });
    // Active members only: Test Grill's disabled admin is not counted.
    expect(bySlug.testgrill?.activeMembers).toBe(5);
  });

  it("refuses anyone who isn't a platform owner, including business owners", async () => {
    for (const [n, email] of [[2, "owner.grill@example.test"], [4, "multi@example.test"]] as const) {
      await expect(listTenantsForPlatform(platform, await user(n, email))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});
