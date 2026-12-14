import * as auth from "@/app/actions/auth";
import * as projects from "@/app/actions/projects";
import * as system from "@/app/actions/system";
import * as ai from "@/app/actions/ai";
import { tokenContext, tokenFromRequest } from "@/lib/token-context";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Fn = (...args: unknown[]) => Promise<unknown>;
// Auth uses the body token (not cookies), so permissive CORS is safe and lets sandboxed preview frames (opaque origin) work.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, x-snx-session", "Access-Control-Max-Age": "86400" };
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
const MODULES: Record<string, Record<string, unknown>> = { auth, projects, system, ai };

/**
 * JSON RPC bridge to the server functions. Authentication is performed inside each function
 * (cookie or x-snx-session header), so this works even where third-party cookies are blocked.
 */
export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const [mod, fn] = name.split(".");
  const f = MODULES[mod]?.[fn];
  if (typeof f !== "function") return Response.json({ ok: false, error: "Unknown function" }, { status: 404, headers: CORS });
  let args: unknown[] = [];
  let token: string | null = tokenFromRequest(req);
  try {
    const body = await req.text();
    const parsed = body ? JSON.parse(body) : [];
    // Body format: { t: sessionToken, a: args[] } (preferred) or a bare args array.
    if (Array.isArray(parsed)) args = parsed;
    else if (parsed && Array.isArray(parsed.a)) { args = parsed.a; if (typeof parsed.t === "string" && parsed.t) token = parsed.t; }
    else throw new Error();
  } catch {
    return Response.json({ ok: false, error: "Invalid request body" }, { status: 400, headers: CORS });
  }
  try {
    const result = await tokenContext.run({ token, source: "body" }, () => (f as Fn)(...args));
    return Response.json(result ?? null, { headers: { "Cache-Control": "no-store", ...CORS } });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : "Server error" }, { status: 500, headers: CORS });
  }
}
