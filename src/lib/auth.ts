import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCb,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { query } from "./db";
import type { PoolClient } from "pg";
const scrypt = promisify(scryptCb);
export const SESSION_DAYS = 14;
export const COOKIE = "sprint_session";
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const key = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  return expected.length === key.length && timingSafeEqual(key, expected);
}
export function sessionToken(request: Request) {
  const token = request.headers
    .get("cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}
export async function currentUser(
  request: Request,
): Promise<{ id: string; username: string } | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const rows = await query(
    "SELECT u.id,u.username FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now()",
    [digest(token)],
  );
  return (rows[0] as { id: string; username: string }) ?? null;
}
export async function newSession(userId: string, client?: PoolClient) {
  const token = randomBytes(32).toString("hex");
  const sql =
    "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '14 days')";
  const values = [digest(token), userId];
  if (client) await client.query(sql, values);
  else await query(sql, values);
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}
export function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}
export async function checkAuthLimit(request: Request) {
  // Vercel overwrites this header. Outside Vercel, use a conservative shared bucket.
  const ip = process.env.VERCEL
    ? (request.headers.get("x-vercel-forwarded-for") ?? "unknown")
    : "local";
  const bucket = digest(ip + ":" + Math.floor(Date.now() / 900000));
  const [row] = await query(
    "INSERT INTO auth_limits(bucket,hits,expires_at) VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(bucket) DO UPDATE SET hits=auth_limits.hits+1 RETURNING hits",
    [bucket],
  );
  return Number(row.hits) <= 15;
}
export { randomUUID };
