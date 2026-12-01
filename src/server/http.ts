/** Small helpers for route handlers: JSON responses shaped as ApiError, zod issue mapping, body parsing. */
import type { ZodError, ZodType } from "zod";
import type { ApiError } from "@/lib/types";

export function json<T>(data: T, init: number | ResponseInit = 200): Response {
  const opts: ResponseInit = typeof init === "number" ? { status: init } : init;
  const headers = new Headers(opts.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...opts, headers });
}

export function errorResponse(status: number, error: string, issues?: Record<string, string>): Response {
  const body: ApiError = issues ? { error, issues } : { error };
  return json(body, status);
}

export function noContent(headers?: HeadersInit): Response {
  return new Response(null, { status: 204, headers });
}

export function zodIssues(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** Thrown by service code to produce a specific HTTP error. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Parse + validate a JSON body. Returns the data or an error Response. */
export async function parseBody<T>(
  req: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    const text = await req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    return { ok: false, response: errorResponse(400, "Request body must be valid JSON") };
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    return { ok: false, response: errorResponse(400, "Invalid input", zodIssues(result.error)) };
  }
  return { ok: true, data: result.data };
}

/** Wrap a handler so HttpError → JSON error and unexpected errors → 500 JSON. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err.status, err.message, err.issues);
      console.error("[api] unhandled error", err);
      return errorResponse(500, "Something went wrong");
    }
  };
}
