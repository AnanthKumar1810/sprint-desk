import { z } from "zod";
import { randomUUID } from "node:crypto";
import { query, transaction } from "./db";
import {
  checkAuthLimit,
  clearCookie,
  currentUser,
  digest,
  hashPassword,
  newSession,
  sessionToken,
  verifyPassword,
} from "./auth";
import { ApiError, body, json } from "./http";
const credentials = z.strictObject({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,32}$/, "Use 3–32 letters, numbers or underscores"),
  password: z.string().min(12, "Use at least 12 characters").max(128),
});
export async function account(
  request: Request,
  path: string[],
): Promise<Response | null> {
  const route = path.join("/"),
    method = request.method;
  if (route === "auth/session" && method === "GET")
    return json({ user: await currentUser(request) });
  if (["auth/register", "auth/login"].includes(route) && method === "POST") {
    if (!(await checkAuthLimit(request)))
      throw new ApiError(429, "Too many attempts. Try again in 15 minutes.");
    const input = credentials.parse(await body(request));
    if (route === "auth/register") {
      const hash = await hashPassword(input.password),
        id = randomUUID();
      const result = await transaction(async (client) => {
        const { rows } = await client.query(
          "INSERT INTO users(id,username,password_hash) VALUES($1,$2,$3) RETURNING id,username",
          [id, input.username, hash],
        );
        return { user: rows[0], cookie: await newSession(id, client) };
      });
      return json({ user: result.user }, 201, { "Set-Cookie": result.cookie });
    }
    const [user] = await query(
      "SELECT id,username,password_hash FROM users WHERE username=$1",
      [input.username],
    );
    const valid = await verifyPassword(
      input.password,
      user?.password_hash ?? "0".repeat(32) + ":" + "0".repeat(128),
    );
    if (!user || !valid)
      throw new ApiError(401, "Username or password is incorrect");
    return json({ user: { id: user.id, username: user.username } }, 200, {
      "Set-Cookie": await newSession(user.id),
    });
  }
  if (route === "auth/logout" && method === "POST") {
    const token = sessionToken(request);
    if (token)
      await query("DELETE FROM sessions WHERE token_hash=$1", [digest(token)]);
    return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
  }
  return null;
}
