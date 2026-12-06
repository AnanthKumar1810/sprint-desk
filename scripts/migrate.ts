import nextEnv from "@next/env";
import { readFile, readdir } from "node:fs/promises";
import { database } from "../src/lib/db";
nextEnv.loadEnvConfig(process.cwd());
const pool = database();
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(714021)");
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY,applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  for (const name of (await readdir("db"))
    .filter((v) => v.endsWith(".sql"))
    .sort()) {
    const found = await client.query(
      "SELECT 1 FROM schema_migrations WHERE name=$1",
      [name],
    );
    if (found.rows.length) continue;
    await client.query(await readFile(`db/${name}`, "utf8"));
    await client.query("INSERT INTO schema_migrations(name) VALUES($1)", [
      name,
    ]);
    console.log(`Applied ${name}`);
  }
  await client.query("COMMIT");
  console.log("Database is up to date");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
