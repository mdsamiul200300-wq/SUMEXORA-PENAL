// Netlify Scheduled Function equivalent of vercel.json's Cron Job. The in-process worker
// (src/lib/worker.ts's setInterval) is only reliable on a persistent-disk host like Render — on
// Netlify's serverless functions it can't be trusted to keep running, so expirations, scheduled
// backups, temporary-ban auto-lifting and stale-deployment cleanup need an external trigger here
// instead. Set DISABLE_INPROCESS_WORKER=1 on Netlify, and set CRON_SECRET + PUBLIC_PANEL_URL (the
// site's own URL) as environment variables.
export default async () => {
  const base = process.env.PUBLIC_PANEL_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("[cron] PUBLIC_PANEL_URL and/or CRON_SECRET not set — skipping worker tick.");
    return new Response("Missing PUBLIC_PANEL_URL or CRON_SECRET", { status: 500 });
  }
  const r = await fetch(`${base.replace(/\/$/, "")}/api/cron`, { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
  return new Response(await r.text(), { status: r.status });
};

export const config = { schedule: "*/5 * * * *" };
