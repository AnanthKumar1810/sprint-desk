import nextEnv from "@next/env";
import { database } from "../src/lib/db";
nextEnv.loadEnvConfig(process.cwd());
const pool = database();
try {
  const sessions = await pool.query(
    "DELETE FROM sessions WHERE expires_at < now()",
  );
  const limits = await pool.query(
    "DELETE FROM auth_limits WHERE expires_at < now()",
  );
  console.log(
    JSON.stringify({
      expiredSessions: sessions.rowCount,
      expiredRateLimitBuckets: limits.rowCount,
    }),
  );
} finally {
  await pool.end();
}
