import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/** Request-scoped session token supplied in the request body / query (proxies cannot strip these). */
export const tokenContext = new AsyncLocalStorage<{ token: string | null; source: string }>();

export function tokenFromRequest(req: Request): string | null {
  const url = new URL(req.url);
  return url.searchParams.get("st") || req.headers.get("x-snx-session") || req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null;
}

/** Runs a route handler with the token from the request query/header available to getSession(). */
export function withRequestToken<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  return tokenContext.run({ token: tokenFromRequest(req), source: "query" }, fn);
}
