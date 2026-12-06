import { randomUUID } from "node:crypto";
import { z } from "zod";
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function json(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      ...headers,
    },
  });
}
export async function body(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw new ApiError(415, "Send JSON data");
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "A JSON body is required");
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 16384) {
      await reader.cancel();
      throw new ApiError(413, "Request is too large");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
}
export function endpoint(
  handler: (request: Request, path: string[]) => Promise<Response>,
) {
  return async (request: Request, path: string[]) => {
    const requestId = randomUUID();
    try {
      if (!["GET", "HEAD"].includes(request.method)) {
        const origin =
          process.env.APP_ORIGIN ??
          (process.env.NODE_ENV !== "production"
            ? "http://localhost:3000"
            : "");
        if (!origin)
          throw new ApiError(503, "Application configuration is incomplete");
        if (request.headers.get("origin") !== origin)
          throw new ApiError(403, "Request origin is not allowed");
      }
      const response = await handler(request, path);
      response.headers.set("X-Request-Id", requestId);
      return response;
    } catch (error) {
      let status = 500,
        message = "Something went wrong. Please try again.";
      if (error instanceof ApiError) {
        status = error.status;
        message = error.message;
      } else if (error instanceof z.ZodError) {
        status = 400;
        message = error.issues[0]?.message ?? "Invalid input";
      } else {
        const code = (error as { code?: string }).code;
        if (code === "23505") {
          status = 409;
          message = "This record already exists";
        } else if (["23503", "23514", "22P02"].includes(code ?? "")) {
          status = 400;
          message = "Invalid related record or value";
        } else if (
          [
            "ECONNREFUSED",
            "ENOTFOUND",
            "ETIMEDOUT",
            "57P01",
            "53300",
            "57014",
          ].includes(code ?? "")
        ) {
          status = 503;
          message = "The service is temporarily unavailable";
        }
        console.error(
          JSON.stringify({ requestId, status, code: code ?? "internal" }),
        );
      }
      return json({ error: message, requestId }, status, {
        "X-Request-Id": requestId,
        ...(status === 429 ? { "Retry-After": "900" } : {}),
      });
    }
  };
}
