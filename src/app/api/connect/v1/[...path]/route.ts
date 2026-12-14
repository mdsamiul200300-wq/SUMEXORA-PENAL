import { db } from "@/db";
import { projectConnections, connectedUsers, userBans, projectCommands, projectNotifications, projectActivity } from "@/db/schema";
import { and, eq, or, desc, inArray, gt, isNull } from "drizzle-orm";
import { decrypt, hmac, safeEqual, sha256 } from "@/lib/crypto";
import { rateLimit, logActivity, notify } from "@/lib/core";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "content-type,x-snx-project,x-snx-public-key,x-snx-timestamp,x-snx-signature,authorization",
};
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: CORS });
type Conn = typeof projectConnections.$inferSelect;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

async function authFail(c: Conn, reason: string) {
  const count = c.failedAuthCount + 1;
  await db.update(projectConnections).set({
    failedAuthCount: count, ...(["pending", "connected"].includes(c.status) ? { status: "auth_failed" } : {}),
  }).where(eq(projectConnections.id, c.id));
  await logActivity({ actorName: `connector:${c.projectKey}`, category: "security", action: "Connector authentication failed", result: "failure", details: reason, projectId: c.projectId });
  if (count === 5) await notify({ type: "security", level: "warning", title: "Repeated connector auth failures", message: `${c.name}: ${reason}`, link: "/security" });
  return json({ error: "Authentication failed" }, 401);
}

function serverAuth(req: Request, c: Conn, path: string, body: string) {
  const sig = req.headers.get("x-snx-signature");
  const ts = req.headers.get("x-snx-timestamp");
  if (sig && ts) {
    if (Math.abs(Date.now() - Number(ts)) > 5 * 60_000) return "Timestamp outside replay window";
    const expected = hmac(decrypt(c.privateKeyEnc), `${ts}.${req.method}.${path}.${body}`);
    return safeEqual(expected, sig) ? null : "Invalid signature";
  }
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (bearer) return safeEqual(sha256(bearer), c.accessTokenHash) ? null : "Invalid access token";
  return "Missing credentials";
}

async function accessCheck(connectionId: string, userId: string | null, ip: string | null) {
  const conds = [userId ? eq(userBans.externalUserId, userId) : undefined, ip ? eq(userBans.ip, ip) : undefined].filter((x) => x !== undefined);
  if (!conds.length) return { allowed: true };
  const [ban] = await db.select().from(userBans).where(and(eq(userBans.connectionId, connectionId), eq(userBans.active, true), or(isNull(userBans.expiresAt), gt(userBans.expiresAt, new Date())), or(...conds))).limit(1);
  return ban ? { allowed: false, ban: { type: ban.type, reason: ban.reason, expiresAt: ban.expiresAt } } : { allowed: true };
}

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const url = new URL(req.url);
  const route = parts.join("/");
  const signedPath = url.pathname.replace(/^.*\/api\/connect\/v1/, "") + url.search;
  const projectKey = req.headers.get("x-snx-project") || url.searchParams.get("projectId") || "";
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (!projectKey) return json({ error: "Missing project id" }, 400);
  if (!(await rateLimit(`connect:${projectKey}:${ip}`, 300, 60))) return json({ error: "Rate limit exceeded" }, 429);

  const [c] = await db.select().from(projectConnections).where(eq(projectConnections.projectKey, projectKey));
  if (!c) return json({ error: "Unknown project" }, 404);
  if (c.status === "revoked") return json({ error: "Connection revoked" }, 403);
  if (c.status === "disconnected") return json({ error: "Connection disconnected by administrator" }, 403);
  const body = req.method === "POST" ? await req.text() : "";
  let data: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { data = body ? JSON.parse(body) : {}; } catch { return json({ error: "Invalid JSON" }, 400); }

  // ---------- Public (client SDK) endpoints ----------
  if (route === "ping" || route.startsWith("client/")) {
    const pk = req.headers.get("x-snx-public-key") || url.searchParams.get("publicKey") || "";
    if (!safeEqual(pk, c.publicKey)) return authFail(c, "Invalid public key");
    await db.update(projectConnections).set({
      lastActiveAt: new Date(),
      ...(route === "ping" ? { clientVerified: true, siteUrl: c.siteUrl ?? (data.url ? String(data.url).slice(0, 300) : null) } : {}),
    }).where(eq(projectConnections.id, c.id));
    if (route === "ping") return json({ ok: true, project: c.name, status: c.status });
    if (route === "client/identify" && req.method === "POST") {
      const externalId = String(data.id ?? "").slice(0, 128);
      if (!externalId) return json({ error: "id required" }, 400);
      await db.insert(connectedUsers).values({ connectionId: c.id, externalId, username: data.username ? String(data.username).slice(0, 120) : null, email: data.email ? String(data.email).slice(0, 200) : null, ip, lastActivityAt: new Date(), registeredAt: new Date() })
        .onConflictDoUpdate({ target: [connectedUsers.connectionId, connectedUsers.externalId], set: { lastActivityAt: new Date(), ip } });
      return json({ ok: true });
    }
    if (route === "client/access") return json(await accessCheck(c.id, url.searchParams.get("userId"), ip));
    if (route === "client/notifications") {
      const userId = url.searchParams.get("userId") || "";
      const rows = await db.select().from(projectNotifications).where(eq(projectNotifications.connectionId, c.id)).orderBy(desc(projectNotifications.createdAt)).limit(50);
      const mine = rows.filter((n) => n.target === "all" || (userId && n.userIds.includes(userId))).slice(0, 20);
      const pending = mine.filter((n) => n.status === "pending").map((n) => n.id);
      if (pending.length) await db.update(projectNotifications).set({ status: "delivered", deliveredAt: new Date() }).where(inArray(projectNotifications.id, pending));
      return json({ notifications: mine.map(({ id, title, message, priority, createdAt }) => ({ id, title, message, priority, createdAt })) });
    }
    return json({ error: "Not found" }, 404);
  }

  // ---------- Server (signed) endpoints ----------
  const fail = serverAuth(req, c, signedPath, body);
  if (fail) return authFail(c, fail);
  const now = new Date();
  await db.update(projectConnections).set({
    lastActiveAt: now, lastSyncAt: now, failedAuthCount: 0,
    ...(route === "verify" || c.status === "auth_failed" ? { status: "connected", serverVerified: true, verifiedAt: c.verifiedAt ?? now } : {}),
  }).where(eq(projectConnections.id, c.id));

  switch (`${req.method} ${route}`) {
    case "POST verify":
      if (c.status !== "connected") await logActivity({ actorName: `connector:${c.projectKey}`, category: "connection", action: `Connection verified: ${c.name}`, projectId: c.projectId, details: JSON.stringify(data).slice(0, 300) });
      return json({ ok: true, status: "connected", project: c.name, scopes: c.scopes });
    case "GET config":
      return json({ project: c.name, settings: c.settings, scopes: c.scopes });
    case "POST users/sync": {
      const list = Array.isArray(data.users) ? data.users.slice(0, 1000) : [];
      for (const u of list) {
        if (!u?.id) continue;
        const row = {
          username: u.username ? String(u.username).slice(0, 120) : null, email: u.email ? String(u.email).slice(0, 200) : null,
          ip: u.ip ? String(u.ip).slice(0, 64) : null, status: u.status ? String(u.status).slice(0, 30) : "active",
          registeredAt: u.registeredAt ? new Date(u.registeredAt) : null, lastActivityAt: u.lastActivityAt ? new Date(u.lastActivityAt) : now,
        };
        await db.insert(connectedUsers).values({ connectionId: c.id, externalId: String(u.id).slice(0, 128), ...row })
          .onConflictDoUpdate({ target: [connectedUsers.connectionId, connectedUsers.externalId], set: row });
      }
      return json({ ok: true, synced: list.length });
    }
    case "GET access":
      return json(await accessCheck(c.id, url.searchParams.get("userId"), url.searchParams.get("ip")));
    case "GET bans": {
      const bans = await db.select().from(userBans).where(and(eq(userBans.connectionId, c.id), eq(userBans.active, true), or(isNull(userBans.expiresAt), gt(userBans.expiresAt, now))));
      return json({ bans: bans.map((b) => ({ id: b.id, userId: b.externalUserId, ip: b.ip, type: b.type, reason: b.reason, expiresAt: b.expiresAt })) });
    }
    case "GET commands": {
      const cmds = await db.select().from(projectCommands).where(and(eq(projectCommands.connectionId, c.id), inArray(projectCommands.status, ["pending", "delivered"]))).orderBy(projectCommands.createdAt).limit(100);
      const ids = cmds.filter((x) => x.status === "pending").map((x) => x.id);
      if (ids.length) await db.update(projectCommands).set({ status: "delivered", deliveredAt: now }).where(inArray(projectCommands.id, ids));
      return json({ commands: cmds.map(({ id, type, payload, createdAt }) => ({ id, type, payload, createdAt })) });
    }
    case "GET notifications/pending": {
      const rows = await db.select().from(projectNotifications).where(and(eq(projectNotifications.connectionId, c.id), eq(projectNotifications.status, "pending")));
      if (rows.length) await db.update(projectNotifications).set({ status: "delivered", deliveredAt: now }).where(inArray(projectNotifications.id, rows.map((r) => r.id)));
      return json({ notifications: rows.map(({ id, title, message, priority, target, userIds, createdAt }) => ({ id, title, message, priority, target, userIds, createdAt })) });
    }
    case "POST activity":
      await db.insert(projectActivity).values({ connectionId: c.id, type: String(data.type ?? "event").slice(0, 60), message: String(data.message ?? "").slice(0, 1000), meta: data.meta ?? {} });
      return json({ ok: true });
  }
  const ack = route.match(/^commands\/([0-9a-f-]{36})\/ack$/);
  if (ack && req.method === "POST") {
    await db.update(projectCommands).set({ status: data.ok === false ? "failed" : "acknowledged", ackAt: now, result: String(data.result ?? "").slice(0, 1000) })
      .where(and(eq(projectCommands.id, ack[1]), eq(projectCommands.connectionId, c.id)));
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}

export { handle as GET, handle as POST };
