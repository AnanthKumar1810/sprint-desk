import { Pool, type PoolClient, type QueryResultRow } from "pg";

const globalDb = globalThis as unknown as { mealPool?: Pool };
export function database() {
  if (!globalDb.mealPool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    const url = new URL(process.env.DATABASE_URL);
    const local = ["localhost", "127.0.0.1", "::1", "db"].includes(
      url.hostname,
    );
    const disable = process.env.DATABASE_SSL === "disable";
    if (disable && !local)
      throw new Error("TLS cannot be disabled for a remote database");
    for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert"])
      url.searchParams.delete(key);
    globalDb.mealPool = new Pool({
      connectionString: url.toString(),
      ssl: disable || local ? false : { rejectUnauthorized: true },
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    globalDb.mealPool.on("error", () =>
      console.error("Database connection interrupted"),
    );
  }
  return globalDb.mealPool;
}
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  values: unknown[] = [],
) {
  return (await database().query<T>(sql, values)).rows;
}
export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  readOnly = false,
): Promise<T> {
  const client = await database().connect();
  try {
    await client.query(
      readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
