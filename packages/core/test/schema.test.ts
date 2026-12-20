// Database safety tests (spec 10.6). Need the local stack: pnpm db:start && pnpm db:reset:local.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { tenantTransaction } from "../src/db";

const HOST = "postgresql://%s@127.0.0.1:54322/postgres";
const owner = new pg.Pool({ connectionString: HOST.replace("%s", "postgres:postgres"), max: 2 });
const runtime = new pg.Pool({ connectionString: HOST.replace("%s", "app_runtime_login:local-app-runtime"), max: 1 });
afterAll(() => Promise.all([owner.end(), runtime.end()]));

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

describe("roles", () => {
  it("runtime roles cannot log in directly, bypass RLS or create objects", async () => {
    const { rows } = await owner.query(
      `select rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
       from pg_roles where rolname in ('app_runtime', 'platform_runtime') order by rolname`,
    );
    expect(rows).toEqual(
      ["app_runtime", "platform_runtime"].map((rolname) => ({
        rolname, rolcanlogin: false, rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false,
      })),
    );
  });

  it("the app runtime login belongs to app_runtime only", async () => {
    const { rows } = await owner.query(
      `select r.rolname from pg_auth_members m join pg_roles r on r.oid = m.roleid
       where m.member = 'app_runtime_login'::regrole`,
    );
    expect(rows.map((r) => r.rolname)).toEqual(["app_runtime"]);
  });

  it("browser roles have no access to the private schemas", async () => {
    const { rows } = await owner.query(
      `select r, s from unnest(array['anon','authenticated','service_role']) r,
       unnest(array['app','platform']) s where has_schema_privilege(r, s, 'usage')`,
    );
    expect(rows).toEqual([]);
  });

  it("the app runtime cannot use the platform schema or switch to a privileged role", async () => {
    await expect(runtime.query("create temp view x as select 1 from platform.nothing")).rejects.toThrow();
    await expect(runtime.query("set role postgres")).rejects.toThrow(/permission denied/);
  });
});

describe("tenant context", () => {
  it("is unset outside a tenant transaction", async () => {
    const { rows } = await runtime.query("select app.current_tenant_id() as t");
    expect(rows[0].t).toBeNull();
  });

  it("is set inside one, and does not leak to the next user of the connection", async () => {
    const seen = await tenantTransaction(runtime, { tenantId: A }, async (db) =>
      (await db.query("select app.current_tenant_id() as t")).rows[0].t,
    );
    expect(seen).toBe(A);
    // The pool has one connection, so this reuses it.
    const { rows } = await runtime.query("select app.current_tenant_id() as t");
    expect(rows[0].t).toBeNull();
    const next = await tenantTransaction(runtime, { tenantId: B }, async (db) =>
      (await db.query("select app.current_tenant_id() as t")).rows[0].t,
    );
    expect(next).toBe(B);
  });

  it("is cleared after a failed transaction", async () => {
    await expect(
      tenantTransaction(runtime, { tenantId: A }, async (db) => db.query("select 1/0")),
    ).rejects.toThrow();
    const { rows } = await runtime.query("select app.current_tenant_id() as t");
    expect(rows[0].t).toBeNull();
  });

  it("rejects a tenant id that is not a UUID", async () => {
    await expect(tenantTransaction(runtime, { tenantId: "a' or '1'='1" }, async () => 1)).rejects.toThrow(/invalid tenant id/);
  });
});
