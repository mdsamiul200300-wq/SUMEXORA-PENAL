import "server-only";
import { db } from "@/db";
import { activityLogs, notifications, systemSettings, rateLimits, providerAccounts, users } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { decryptJson } from "./crypto";

export type PlatformSettings = {
  brandName: string;
  logoUrl: string;
  defaultProviderAccountId: string | null;
  defaultDomain: string;
  defaultExpiration: string; // preset key
  defaultExpirationAction: "unpublish" | "archive" | "delete";
  backupSchedule: "off" | "daily" | "weekly";
  lastScheduledBackupAt: string | null;
  autoBackupBeforeDeploy: boolean;
  publicPanelUrl: string;
};

export const DEFAULT_SETTINGS: PlatformSettings = {
  brandName: "SUMNEXORA PANEL",
  logoUrl: "",
  defaultProviderAccountId: null,
  defaultDomain: "",
  defaultExpiration: "none",
  defaultExpirationAction: "unpublish",
  backupSchedule: "off",
  lastScheduledBackupAt: null,
  autoBackupBeforeDeploy: true,
  publicPanelUrl: "",
};

export async function getSettings(): Promise<PlatformSettings> {
  const rows = await db.select().from(systemSettings).where(eq(systemSettings.key, "platform"));
  return { ...DEFAULT_SETTINGS, ...((rows[0]?.value as Partial<PlatformSettings>) ?? {}) };
}

export async function saveSettings(patch: Partial<PlatformSettings>) {
  const next = { ...(await getSettings()), ...patch };
  await db
    .insert(systemSettings)
    .values({ key: "platform", value: next })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value: next, updatedAt: new Date() } });
  return next;
}

export async function getClientInfo() {
  try {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") || h.get("x-real-ip") || "").split(",")[0].trim() || "unknown";
    return { ip, userAgent: h.get("user-agent") || "unknown", host: h.get("host") || "", proto: h.get("x-forwarded-proto") || "http" };
  } catch {
    return { ip: "system", userAgent: "system", host: "", proto: "http" };
  }
}

/** Public base URL of this admin panel, used in generated integration code. */
export async function getPanelUrl() {
  const s = await getSettings();
  if (s.publicPanelUrl) return s.publicPanelUrl.replace(/\/$/, "");
  if (process.env.PUBLIC_PANEL_URL) return process.env.PUBLIC_PANEL_URL.replace(/\/$/, "");
  const c = await getClientInfo();
  return c.host ? `${c.proto}://${c.host}` : "http://localhost:3000";
}

export async function logActivity(entry: {
  actorId?: string | null; actorName: string; category: string; action: string;
  result?: "success" | "failure"; details?: string; projectId?: string | null; projectName?: string | null;
}) {
  const { ip } = await getClientInfo();
  await db.insert(activityLogs).values({
    actorId: entry.actorId ?? null, actorName: entry.actorName, category: entry.category, action: entry.action,
    result: entry.result ?? "success", details: entry.details?.slice(0, 2000), projectId: entry.projectId ?? null,
    projectName: entry.projectName ?? null, ip,
  });
}

export async function notify(n: { type: string; level?: "info" | "success" | "warning" | "error"; title: string; message: string; link?: string }) {
  await db.insert(notifications).values({ type: n.type, level: n.level ?? "info", title: n.title, message: n.message.slice(0, 1000), link: n.link });
  void deliverExternal(n).catch((e) => console.error("[notify] external delivery failed", errMsg(e)));
}

/** Forwards platform notifications to configured providers: every enabled webhook account, and email (Resend) to the owner for warnings/errors. */
async function deliverExternal(n: { type: string; level?: string; title: string; message: string; link?: string }) {
  const accounts = await db.select().from(providerAccounts).where(and(eq(providerAccounts.category, "notification"), eq(providerAccounts.enabled, true)));
  const panel = await getPanelUrl().catch(() => "");
  for (const a of accounts) {
    const sec = decryptJson<Record<string, string>>(a.secretEnc);
    if (a.provider === "webhook" && a.baseUrl) {
      await fetch(a.baseUrl, {
        method: "POST", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json", ...(sec.apiKey ? { Authorization: `Bearer ${sec.apiKey}` } : {}) },
        body: JSON.stringify({ source: "sumnexora", type: n.type, level: n.level ?? "info", title: n.title, message: n.message, link: n.link ? panel + n.link : undefined, at: new Date().toISOString() }),
      }).catch(() => undefined);
    }
  }
  if (n.level === "error" || n.level === "warning") {
    const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.role, "owner")).limit(1);
    if (owner) await sendEmail(owner.email, `[SUMNEXORA] ${n.title}`, `<h3>${n.title}</h3><p>${n.message}</p>${n.link ? `<p><a href="${panel}${n.link}">Open in panel</a></p>` : ""}`);
  }
}

/** Simple fixed-window rate limiter backed by PostgreSQL. */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const rows = await db.execute(sql`
    insert into rate_limits (key, count, window_start) values (${key}, 1, now())
    on conflict (key) do update set
      count = case when rate_limits.window_start < now() - make_interval(secs => ${windowSec}) then 1 else rate_limits.count + 1 end,
      window_start = case when rate_limits.window_start < now() - make_interval(secs => ${windowSec}) then now() else rate_limits.window_start end
    returning count`);
  const count = Number((rows.rows[0] as { count: number }).count);
  return count <= limit;
}
void rateLimits;

/** Sends an email through RESEND_API_KEY env or an enabled "resend" notification account in the API Vault. */
export async function sendEmail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  let apiKey = process.env.RESEND_API_KEY || "";
  let from = process.env.EMAIL_FROM || "";
  if (!apiKey) {
    const acc = await db.select().from(providerAccounts)
      .where(and(eq(providerAccounts.provider, "resend"), eq(providerAccounts.enabled, true))).limit(1);
    if (acc[0]) {
      apiKey = decryptJson(acc[0].secretEnc).apiKey;
      from = acc[0].config.fromEmail || from;
    }
  }
  if (!apiKey) return { ok: false, error: "No email provider configured (add a Resend account in API Vault or set RESEND_API_KEY)." };
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: from || "SUMNEXORA <onboarding@resend.dev>", to: [to], subject, html }),
    });
    if (!r.ok) return { ok: false, error: `Email provider error ${r.status}: ${(await r.text()).slice(0, 200)}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "project";

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
