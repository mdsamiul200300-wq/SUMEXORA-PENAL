import { runWorkerTick } from "@/lib/worker";
import { safeEqual } from "@/lib/crypto";

export const dynamic = "force-dynamic";

/**
 * External scheduler entrypoint. Requires CRON_SECRET.
 * - Render: render.yaml's "sumnexora-worker" cron service POSTs here every minute.
 * - Vercel: the in-process worker (instrumentation.ts's setInterval) is not reliable on serverless
 *   functions that freeze/recycle between requests, so vercel.json's Cron Jobs config hits this
 *   route on a schedule instead. Vercel sends a GET and automatically attaches
 *   "Authorization: Bearer $CRON_SECRET" when a CRON_SECRET project env var is set, so both verbs
 *   are accepted here with the same check.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !safeEqual(secret, given)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  await runWorkerTick();
  return Response.json({ ok: true, at: new Date().toISOString() });
}

export const POST = run;
export const GET = run;
