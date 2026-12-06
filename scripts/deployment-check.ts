import nextEnv from "@next/env";
import { database, query } from "../src/lib/db";
nextEnv.loadEnvConfig(process.cwd());
try {
  const origin = process.env.APP_ORIGIN;
  if (!origin) throw Error("APP_ORIGIN is required");
  let app: URL;
  try {
    app = new URL(origin);
  } catch {
    throw Error("APP_ORIGIN must be an absolute URL");
  }
  if (app.origin !== origin)
    throw Error(
      "APP_ORIGIN must be an exact origin without a path or trailing slash",
    );
  if (
    app.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(app.hostname)
  )
    throw Error("Public APP_ORIGIN must use HTTPS");
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL is required");
  let dbUrl: URL;
  try {
    dbUrl = new URL(process.env.DATABASE_URL);
  } catch {
    throw Error("DATABASE_URL must be a valid PostgreSQL URL");
  }
  if (!["postgres:", "postgresql:"].includes(dbUrl.protocol))
    throw Error("DATABASE_URL must use PostgreSQL");
  if (
    !["localhost", "127.0.0.1", "db"].includes(dbUrl.hostname) &&
    dbUrl.password === "meal_local_only"
  )
    throw Error("Local example credentials cannot be used remotely");
  const [migration] = await query(
    "SELECT count(*)::integer AS n FROM schema_migrations WHERE name IN ('001_initial.sql')",
  );
  if (migration.n !== 1)
    throw Error("Apply the included migrations before deployment");
  await query("SELECT 1 FROM issues LIMIT 0");
  if (process.env.OLLAMA_URL && !process.env.OLLAMA_MODEL)
    throw Error("OLLAMA_MODEL is required when OLLAMA_URL is set");
  console.log(
    "PASS exact origin, database connection, and required schema. No secrets printed.",
  );
} catch (error) {
  const code = (error as { code?: string }).code;
  console.error(
    code
      ? `Deployment check failed (${code}). Check the database configuration and migrations.`
      : (error as Error).message,
  );
  process.exitCode = 1;
} finally {
  if (process.env.DATABASE_URL)
    try {
      await database().end();
    } catch {}
}
