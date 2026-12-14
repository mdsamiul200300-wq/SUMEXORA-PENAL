import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { sessions, users } from "@/db/schema";
import { and, eq, gt } from "drizzle-orm";
import { randomToken, sha256 } from "./crypto";
import { getClientInfo } from "./core";
import { cache } from "react";
import { tokenContext } from "./token-context";

export const SESSION_COOKIE = "snx_session";

export const PERMISSIONS = [
  { id: "projects.manage", label: "Manage projects" },
  { id: "deploy", label: "Deploy & publish" },
  { id: "connections.manage", label: "Project connections" },
  { id: "ai.execute", label: "AI live update" },
  { id: "vault.manage", label: "API Vault" },
  { id: "domains.manage", label: "Domains" },
  { id: "backups.manage", label: "Backup & restore" },
  { id: "settings.manage", label: "Platform settings" },
  { id: "security.view", label: "Security center" },
  { id: "users.manage", label: "Administrator management" },
] as const;
export type Permission = (typeof PERMISSIONS)[number]["id"];
export const DEFAULT_ADMIN_PERMS: Permission[] = PERMISSIONS.map((p) => p.id).filter((p) => p !== "users.manage");

export type SessionUser = typeof users.$inferSelect;

export async function createSession(userId: string, remember: boolean, pending2fa = false) {
  const token = randomToken(32);
  const { ip, userAgent } = await getClientInfo();
  const ttl = remember ? 30 * 86400_000 : 86400_000;
  await db.insert(sessions).values({
    id: sha256(token), userId, ip, userAgent, remember, pending2fa, expiresAt: new Date(Date.now() + ttl),
  });
  const jar = await cookies();
  const secure = process.env.INSECURE_COOKIES !== "1";
  // SameSite=None + Partitioned (CHIPS) so the session also works when the panel is embedded in a preview iframe.
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: secure ? "none" : "lax", secure, partitioned: secure,
    path: "/", ...(remember ? { maxAge: ttl / 1000 } : {}),
  });
  return token;
}

/** Candidate session tokens: cookie first, then the x-snx-session header (used when the browser blocks cookies, e.g. in preview iframes). */
export async function getSessionTokens(): Promise<string[]> {
  const out: string[] = [];
  const ctx = tokenContext.getStore()?.token;
  if (ctx) out.push(ctx);
  const jar = await cookies();
  const c = jar.get(SESSION_COOKIE)?.value;
  if (c && !out.includes(c)) out.push(c);
  try {
    const h = (await headers()).get("x-snx-session");
    if (h && !out.includes(h)) out.push(h);
  } catch { /* no request headers */ }
  return out;
}
export async function getSessionToken(): Promise<string | null> {
  return (await getSessionTokens())[0] ?? null;
}

export const getSession = cache(async () => {
  for (const token of await getSessionTokens()) {
    const row = await lookupSession(token);
    if (row) return row;
  }
  return null;
});

async function lookupSession(token: string) {
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || row.user.disabled) return null;
  if (Date.now() - row.session.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.session.id));
  }
  return row;
}

export async function getUser() {
  const s = await getSession();
  if (!s || s.session.pending2fa) return null;
  return s.user;
}

export function hasPerm(user: SessionUser, perm?: Permission) {
  if (user.role === "owner") return true;
  if (user.role !== "admin") return false;
  if (!perm) return true;
  return user.permissions.includes(perm);
}

/** For server components / pages. Redirects when not authorized. */
export async function requirePanelUser() {
  const s = await getSession();
  if (!s) redirect("/auth/login");
  if (s.session.pending2fa) redirect("/auth/two-factor");
  if (s.user.role !== "owner" && s.user.role !== "admin") redirect("/auth/pending");
  return s.user;
}

/** For server actions / route handlers. Throws when not authorized. */
export async function requireUser(perm?: Permission) {
  const user = await getUser();
  if (!user) throw new Error("Not authenticated");
  if (!hasPerm(user, perm)) throw new Error("You do not have permission for this action");
  return user;
}

export async function destroySession() {
  const jar = await cookies();
  for (const token of await getSessionTokens()) await db.delete(sessions).where(eq(sessions.id, sha256(token)));
  const secure = process.env.INSECURE_COOKIES !== "1";
  jar.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: secure ? "none" : "lax", secure, partitioned: secure, path: "/", maxAge: 0 });
}
