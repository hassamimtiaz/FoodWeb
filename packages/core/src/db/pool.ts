import pg from "pg";

export type PoolOptions = {
  /** Connection string for a restricted runtime role, never the owner/postgres role. */
  connectionString: string;
  /** Upper bound on connections from one process. Keep small on serverless hosts. */
  max?: number;
};

/** A bounded pool. Create one per runtime role per process and reuse it. */
export function createPool({ connectionString, max = 5 }: PoolOptions): pg.Pool {
  return new pg.Pool({
    connectionString,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    // Bound every statement so a stuck query can't hold a connection forever.
    statement_timeout: 10_000,
    application_name: "restaurant-platform",
  });
}
