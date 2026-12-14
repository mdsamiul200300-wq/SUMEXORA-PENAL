"use server";
import { db } from "@/db";
import {
  projects, deployments, projectConnections, connectedUsers, userBans, projectNotifications, projectCommands, projectActivity,
  providerAccounts, activityLogs, projectVersions, backups, expirationJobs, notifications, users, loginHistory, projectFiles,
} from "@/db/schema";
import { and, eq, desc, asc, ilike, sql, count, inArray, or, isNull } from "drizzle-orm";
import { requireUser, type Permission } from "@/lib/auth";
import { createConnection, newCredentials } from "@/lib/connections";
import { queueDeployment, unpublishProject, deleteProjectEverywhere, scheduleExpiration, loadVersionFiles, createVersion, verifySiteConnection, backupVersion, absoluteServerUrl } from "@/lib/deploy";
import { adapterFor, loadAccount } from "@/lib/providers";
import { can, providerMeta, EXPIRATION_PRESETS } from "@/lib/catalog";
import { injectConnector, safePath } from "@/lib/zip";
import { getPanelUrl, getSettings, logActivity, errMsg, slugify } from "@/lib/core";
import { encryptJson } from "@/lib/crypto";

export type Res<T> = { ok: true; data: T } | { ok: false; error: string };
async function run<T>(perm: Permission | undefined, fn: (u: { id: string; name: string }) => Promise<T>): Promise<Res<T>> {
  try {
    const u = await requireUser(perm);
    return { ok: true, data: await fn({ id: u.id, name: u.username }) };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}
const safeConn = (c: typeof projectConnections.$inferSelect) => {
  const { accessTokenHash, privateKeyEnc, ...rest } = c;
  void accessTokenHash; void privateKeyEnc;
  return rest;
};

// ---------- Dashboard ----------
export async function getDashboard() {
  return run(undefined, async (u) => {
    const [ps, deps, conns, accs, logs, recent, backupSize, unread] = await Promise.all([
      db.select({ status: projects.status, n: count(), size: sql<number>`coalesce(sum(${projects.storageBytes}),0)` }).from(projects).groupBy(projects.status),
      db.select({ status: deployments.status, n: count() }).from(deployments).groupBy(deployments.status),
      db.select({ status: projectConnections.status, n: count() }).from(projectConnections).groupBy(projectConnections.status),
      db.select({ id: providerAccounts.id, name: providerAccounts.name, provider: providerAccounts.provider, category: providerAccounts.category, status: providerAccounts.status, enabled: providerAccounts.enabled, lastTestedAt: providerAccounts.lastTestedAt }).from(providerAccounts),
      db.select().from(activityLogs).orderBy(desc(activityLogs.createdAt)).limit(8),
      db.select({ id: projects.id, name: projects.name, status: projects.status, provider: projects.provider, publicUrl: projects.publicUrl }).from(projects).orderBy(desc(projects.updatedAt)).limit(6),
      db.select({ s: sql<number>`coalesce(sum(${backups.sizeBytes}),0)` }).from(backups),
      db.select({ n: count() }).from(notifications).where(eq(notifications.read, false)),
    ]);
    const pc = (s?: string) => ps.filter((p) => !s || p.status === s).reduce((a, b) => a + Number(b.n), 0);
    const liveDeps = await db.select({ n: count() }).from(projects).where(eq(projects.status, "live"));
    // Real 14-day daily series for stat-card sparklines.
    const series = (await db.execute(sql`
      with days as (select generate_series(current_date - 13, current_date, interval '1 day')::date d)
      select to_char(days.d, 'MM-DD') d,
        (select count(*) from projects p where p.created_at::date = days.d)::int projects,
        (select count(*) from deployments x where x.created_at::date = days.d)::int deployments,
        (select count(*) from deployments x where x.created_at::date = days.d and x.status = 'ready')::int live,
        (select count(*) from project_connections c where coalesce(c.verified_at, c.created_at)::date = days.d)::int connections,
        (select count(*) from activity_logs a where a.created_at::date = days.d)::int activity
      from days order by days.d`)).rows as { d: string; projects: number; deployments: number; live: number; connections: number; activity: number }[];
    const recentDeps = await db.select({ id: deployments.id, status: deployments.status, kind: deployments.kind, createdAt: deployments.createdAt, provider: deployments.provider, name: projects.name })
      .from(deployments).innerJoin(projects, eq(projects.id, deployments.projectId)).orderBy(desc(deployments.createdAt)).limit(5);
    const sum = (k: "projects" | "deployments" | "live" | "connections") => series.reduce((a, r) => a + r[k], 0);
    const [me] = await db.select({ name: users.name, totp: users.totpEnabled }).from(users).where(eq(users.id, u.id));
    const failed24 = Number((await db.select({ n: count() }).from(loginHistory).where(and(eq(loginHistory.success, false), sql`${loginHistory.createdAt} > now() - interval '24 hours'`)))[0].n);
    const admins = await db.select({ totp: users.totpEnabled }).from(users).where(or(eq(users.role, "owner"), eq(users.role, "admin")));
    const lastSecurity = (await db.select({ at: activityLogs.createdAt }).from(activityLogs).where(eq(activityLogs.category, "security")).orderBy(desc(activityLogs.createdAt)).limit(1))[0]?.at ?? null;
    return {
      stats: {
        total: pc(), active: pc("live"), live: Number(liveDeps[0].n), connected: Number(conns.find((c) => c.status === "connected")?.n ?? 0),
        expired: pc("expired"), storage: ps.reduce((a, b) => a + Number(b.size), 0), backupStorage: Number(backupSize[0].s),
        providers: accs.filter((a) => a.category === "hosting" && a.status === "connected" && a.enabled).length,
      },
      projectStatus: ps.map((p) => ({ status: p.status, n: Number(p.n) })),
      deploymentStatus: deps.map((d) => ({ status: d.status, n: Number(d.n) })),
      connectionStatus: conns.map((c) => ({ status: c.status, n: Number(c.n) })),
      accounts: accs, logs, recent, unread: Number(unread[0].n), series, recentDeps,
      me: { name: me?.name ?? u.name },
      security: { failed24, admins: admins.length, admins2fa: admins.filter((a) => a.totp).length, myTotp: !!me?.totp, lastEvent: lastSecurity },
      deltas: { projects: sum("projects"), deployments: sum("deployments"), live: sum("live"), connections: sum("connections") },
    };
  });
}

// ---------- Hosting ----------
export async function getHostingInit() {
  return run("deploy", async () => {
    const accs = await db.select({ id: providerAccounts.id, name: providerAccounts.name, provider: providerAccounts.provider, status: providerAccounts.status, enabled: providerAccounts.enabled, isDefault: providerAccounts.isDefault })
      .from(providerAccounts).where(eq(providerAccounts.category, "hosting")).orderBy(desc(providerAccounts.isDefault), asc(providerAccounts.name));
    const conns = await db.select({ id: projectConnections.id, name: projectConnections.name, projectKey: projectConnections.projectKey, status: projectConnections.status })
      .from(projectConnections).where(and(isNull(projectConnections.projectId), sql`${projectConnections.status} <> 'revoked'`));
    const s = await getSettings();
    return { accounts: accs, connections: conns, defaults: { providerAccountId: s.defaultProviderAccountId, expiration: s.defaultExpiration, action: s.defaultExpirationAction, domain: s.defaultDomain } };
  });
}

export async function getDeploymentStatus(id: string) {
  return run(undefined, async () => {
    const [d] = await db.select().from(deployments).where(eq(deployments.id, id));
    if (!d) throw new Error("Deployment not found");
    return d;
  });
}

// ---------- Projects ----------
export async function listProjects(q: { search?: string; status?: string; sort?: string; page?: number }) {
  return run(undefined, async () => {
    const where = and(q.search ? or(ilike(projects.name, `%${q.search}%`), ilike(projects.slug, `%${q.search}%`)) : undefined, q.status && q.status !== "all" ? eq(projects.status, q.status) : undefined);
    const order = q.sort === "name" ? asc(projects.name) : q.sort === "status" ? asc(projects.status) : q.sort === "oldest" ? asc(projects.createdAt) : desc(projects.updatedAt);
    const page = Math.max(1, q.page ?? 1);
    const [rows, total] = await Promise.all([
      db.select({ id: projects.id, name: projects.name, status: projects.status, provider: projects.provider, publicUrl: projects.publicUrl, updatedAt: projects.updatedAt, expiresAt: projects.expiresAt, expirationAction: projects.expirationAction })
        .from(projects).where(where).orderBy(order).limit(12).offset((page - 1) * 12),
      db.select({ n: count() }).from(projects).where(where),
    ]);
    const conns = rows.length ? await db.select({ projectId: projectConnections.projectId, status: projectConnections.status }).from(projectConnections).where(inArray(projectConnections.projectId, rows.map((r) => r.id))) : [];
    return { rows: rows.map((r) => ({ ...r, connection: conns.find((c) => c.projectId === r.id)?.status ?? null })), total: Number(total[0].n), page };
  });
}

export async function getProject(id: string) {
  return run(undefined, async () => {
    const [p] = await db.select().from(projects).where(eq(projects.id, id));
    if (!p) throw new Error("Project not found");
    const [conn] = await db.select().from(projectConnections).where(eq(projectConnections.projectId, id));
    const [account] = p.providerAccountId ? await db.select({ name: providerAccounts.name, provider: providerAccounts.provider }).from(providerAccounts).where(eq(providerAccounts.id, p.providerAccountId)) : [];
    const [versions, deps] = await Promise.all([
      db.select().from(projectVersions).where(eq(projectVersions.projectId, id)).orderBy(desc(projectVersions.number)),
      db.select({ id: deployments.id, status: deployments.status, kind: deployments.kind, url: deployments.url, createdAt: deployments.createdAt, error: deployments.error, versionId: deployments.versionId }).from(deployments).where(eq(deployments.projectId, id)).orderBy(desc(deployments.createdAt)).limit(30),
    ]);
    let extra = { users: [] as (typeof connectedUsers.$inferSelect)[], bans: [] as (typeof userBans.$inferSelect)[], notes: [] as (typeof projectNotifications.$inferSelect)[], activity: [] as (typeof projectActivity.$inferSelect)[], commands: [] as (typeof projectCommands.$inferSelect)[] };
    if (conn) {
      const [users, bans, notes, activity, commands] = await Promise.all([
        db.select().from(connectedUsers).where(eq(connectedUsers.connectionId, conn.id)).orderBy(desc(connectedUsers.lastActivityAt)).limit(500),
        db.select().from(userBans).where(eq(userBans.connectionId, conn.id)).orderBy(desc(userBans.createdAt)),
        db.select().from(projectNotifications).where(eq(projectNotifications.connectionId, conn.id)).orderBy(desc(projectNotifications.createdAt)).limit(50),
        db.select().from(projectActivity).where(eq(projectActivity.connectionId, conn.id)).orderBy(desc(projectActivity.createdAt)).limit(50),
        db.select().from(projectCommands).where(eq(projectCommands.connectionId, conn.id)).orderBy(desc(projectCommands.createdAt)).limit(50),
      ]);
      extra = { users, bans, notes, activity, commands };
    }
    const logs = await db.select().from(activityLogs).where(eq(activityLogs.projectId, id)).orderBy(desc(activityLogs.createdAt)).limit(40);
    const hostingAccounts = await db.select({ id: providerAccounts.id, name: providerAccounts.name, provider: providerAccounts.provider }).from(providerAccounts).where(eq(providerAccounts.category, "hosting"));
    return { project: p, account: account ?? null, connection: conn ? safeConn(conn) : null, versions, deployments: deps, logs, hostingAccounts, ...extra };
  });
}

export async function updateProjectSettings(id: string, input: { name: string; expiration: string; days?: number; hours?: number; minutes?: number; expirationAction: string; settingsJson: string; providerAccountId?: string }) {
  return run("projects.manage", async (u) => {
    const [p] = await db.select().from(projects).where(eq(projects.id, id));
    if (!p) throw new Error("Project not found");
    let settings: Record<string, unknown>;
    try { settings = JSON.parse(input.settingsJson || "{}"); } catch { throw new Error("Settings must be valid JSON"); }
    if (!input.name.trim()) throw new Error("Name required");
    await db.update(projects).set({ name: input.name.trim(), settings, updatedAt: new Date() }).where(eq(projects.id, id));
    if (input.providerAccountId && input.providerAccountId !== p.providerAccountId) {
      const [acc] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, input.providerAccountId));
      if (!acc || acc.category !== "hosting") throw new Error("Choose a hosting account");
      if (!can(acc.provider, "deploy")) throw new Error(`${providerMeta(acc.provider)?.name} cannot deploy directly`);
      // Moving to another host: the next Republish creates a fresh site there (old site is left untouched).
      await db.update(projects).set({ provider: acc.provider, providerAccountId: acc.id, providerSiteId: null, ...(p.status === "live" ? {} : { status: "unpublished" }) }).where(eq(projects.id, id));
    }
    if (input.expiration !== "keep") {
      const mins = input.expiration === "custom" ? (input.days ?? 0) * 1440 + (input.hours ?? 0) * 60 + (input.minutes ?? 0) : EXPIRATION_PRESETS.find((e) => e.id === input.expiration)?.minutes ?? 0;
      await scheduleExpiration(id, mins > 0 ? new Date(Date.now() + mins * 60_000) : null, input.expirationAction);
    } else {
      await db.update(projects).set({ expirationAction: input.expirationAction }).where(eq(projects.id, id));
      await db.update(expirationJobs).set({ action: input.expirationAction }).where(and(eq(expirationJobs.projectId, id), eq(expirationJobs.status, "scheduled")));
    }
    const [conn] = await db.select().from(projectConnections).where(eq(projectConnections.projectId, id));
    if (conn) {
      await db.update(projectConnections).set({ settings }).where(eq(projectConnections.id, conn.id));
      await db.insert(projectCommands).values({ connectionId: conn.id, type: "settings", payload: settings });
    }
    await logActivity({ actorId: u.id, actorName: u.name, category: "project", action: `Update settings ${p.name}`, projectId: id, projectName: p.name });
    return true;
  });
}

// ---------- Users / bans ----------
export async function banUser(input: { connectionId: string; externalUserId?: string; ip?: string; type: "permanent" | "temporary"; durationMinutes?: number; reason: string }) {
  return run("projects.manage", async (u) => {
    if (!input.externalUserId && !input.ip) throw new Error("User ID or IP required");
    if (input.type === "temporary" && !(Number(input.durationMinutes) > 0)) throw new Error("Ban duration required");
    const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, input.connectionId));
    if (!c) throw new Error("Connection not found");
    const expiresAt = input.type === "temporary" ? new Date(Date.now() + Number(input.durationMinutes) * 60_000) : null;
    const [ban] = await db.insert(userBans).values({ connectionId: c.id, externalUserId: input.externalUserId || null, ip: input.ip || null, type: input.type, reason: input.reason, expiresAt, createdBy: u.name }).returning();
    await db.insert(projectCommands).values({ connectionId: c.id, type: "ban", payload: { banId: ban.id, userId: ban.externalUserId, ip: ban.ip, type: ban.type, reason: ban.reason, expiresAt } });
    if (input.externalUserId) await db.update(connectedUsers).set({ status: "banned" }).where(and(eq(connectedUsers.connectionId, c.id), eq(connectedUsers.externalId, input.externalUserId)));
    await logActivity({ actorId: u.id, actorName: u.name, category: "ban", action: `Ban ${input.externalUserId || input.ip}`, projectId: c.projectId, projectName: c.name, details: `${input.type}: ${input.reason}` });
    return ban.id;
  });
}

export async function unbanUser(banId: string) {
  return run("projects.manage", async (u) => {
    const [b] = await db.update(userBans).set({ active: false, liftedAt: new Date(), liftedBy: u.name }).where(eq(userBans.id, banId)).returning();
    if (!b) throw new Error("Ban not found");
    await db.insert(projectCommands).values({ connectionId: b.connectionId, type: "unban", payload: { banId: b.id, userId: b.externalUserId, ip: b.ip } });
    if (b.externalUserId) await db.update(connectedUsers).set({ status: "active" }).where(and(eq(connectedUsers.connectionId, b.connectionId), eq(connectedUsers.externalId, b.externalUserId)));
    await logActivity({ actorId: u.id, actorName: u.name, category: "ban", action: `Unban ${b.externalUserId || b.ip}`, details: b.reason ?? undefined });
    return true;
  });
}

export async function sendProjectNotification(input: { connectionId: string; title: string; message: string; priority: string; target: "all" | "selected" | "user"; userIds: string[] }) {
  return run("projects.manage", async (u) => {
    if (!input.title.trim() || !input.message.trim()) throw new Error("Title and message are required");
    if (input.target !== "all" && !input.userIds.length) throw new Error("Select at least one user");
    const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, input.connectionId));
    if (!c) throw new Error("Connection not found");
    if (c.status !== "connected") throw new Error("Project must be connected (verified) to receive notifications");
    await db.insert(projectNotifications).values({ connectionId: c.id, title: input.title.trim(), message: input.message.trim(), priority: input.priority, target: input.target, userIds: input.target === "all" ? [] : input.userIds });
    await logActivity({ actorId: u.id, actorName: u.name, category: "notification", action: `Project notification: ${input.title}`, projectId: c.projectId, projectName: c.name });
    return true;
  });
}

export async function sendProjectCommand(connectionId: string, command: string, args: string) {
  return run("connections.manage", async (u) => {
    let payload: Record<string, unknown> = {};
    try { payload = args ? JSON.parse(args) : {}; } catch { throw new Error("Arguments must be JSON"); }
    if (!command.trim()) throw new Error("Command required");
    await db.insert(projectCommands).values({ connectionId, type: "command", payload: { command: command.trim(), args: payload } });
    await logActivity({ actorId: u.id, actorName: u.name, category: "connection", action: `Command queued: ${command}` });
    return true;
  });
}

// ---------- Deployments ----------
export async function listDeployments() {
  return run(undefined, async () => {
    const ps = await db.select().from(projects).where(sql`exists (select 1 from deployments d where d.project_id = ${projects.id})`).orderBy(desc(projects.updatedAt));
    const latest = ps.length ? await db.execute(sql`select distinct on (project_id) id, project_id, status, created_at, url from deployments order by project_id, created_at desc`) : { rows: [] };
    const accs = await db.select({ id: providerAccounts.id, name: providerAccounts.name }).from(providerAccounts);
    return ps.map((p) => {
      const d = (latest.rows as { id: string; project_id: string; status: string; created_at: string; url: string | null }[]).find((x) => x.project_id === p.id);
      return {
        id: p.id, name: p.name, provider: p.provider, account: accs.find((a) => a.id === p.providerAccountId)?.name ?? null, url: p.publicUrl, projectStatus: p.status,
        deploymentId: d?.id ?? null, deploymentStatus: d?.status ?? null, deployedAt: d?.created_at ?? null, expiresAt: p.expiresAt,
        caps: providerMeta(p.provider ?? "")?.capabilities ?? [],
      };
    });
  });
}

export async function getDeploymentDetails(projectId: string) {
  return run(undefined, async () => db.select().from(deployments).where(eq(deployments.projectId, projectId)).orderBy(desc(deployments.createdAt)).limit(20));
}

export async function deploymentAction(projectId: string, action: "unpublish" | "republish" | "redeploy" | "deleteProject") {
  return run("deploy", async (u) => {
    if (action === "unpublish") { await unpublishProject(projectId, u); return null; }
    if (action === "deleteProject") return deleteProjectEverywhere(projectId, u);
    return queueDeployment(projectId, action, u);
  });
}

export async function deleteDeployment(deploymentId: string) {
  return run("deploy", async (u) => {
    const [d] = await db.select().from(deployments).where(eq(deployments.id, deploymentId));
    if (!d) throw new Error("Deployment not found");
    const [p] = await db.select().from(projects).where(eq(projects.id, d.projectId));
    if (["queued", "building"].includes(d.status)) throw new Error("Deployment is still running");
    const [latestReady] = await db.select({ id: deployments.id }).from(deployments).where(and(eq(deployments.projectId, d.projectId), eq(deployments.status, "ready"))).orderBy(desc(deployments.createdAt)).limit(1);
    const isActive = d.status === "ready" && latestReady?.id === d.id && p.status === "live";
    if (isActive) {
      await unpublishProject(p.id, u);
    } else if (d.provider === "vercel" && d.providerDeploymentId && d.status === "ready" && d.providerAccountId) {
      const acc = await loadAccount(d.providerAccountId);
      await adapterFor("vercel").unpublish!(acc.creds, { siteId: d.providerSiteId, deploymentId: d.providerDeploymentId, slug: p.slug });
    }
    await db.update(deployments).set({ status: "deleted" }).where(eq(deployments.id, d.id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "deletion", action: `Delete deployment of ${p.name}`, projectId: p.id, projectName: p.name });
    return true;
  });
}

// ---------- Connections ----------
export async function listConnections() {
  return run("connections.manage", async () => {
    const rows = await db.select().from(projectConnections).orderBy(desc(projectConnections.createdAt));
    const ps = await db.select({ id: projects.id, name: projects.name, publicUrl: projects.publicUrl }).from(projects);
    return { rows: rows.map((r) => ({ ...safeConn(r), project: ps.find((p) => p.id === r.projectId) ?? null })), panelUrl: await getPanelUrl() };
  });
}

export async function generateConnection(input: { name: string; siteUrl?: string; providerLabel?: string }) {
  return run("connections.manage", async (u) => {
    if (!input.name.trim()) throw new Error("Project name required");
    const { connection, secrets } = await createConnection(input.name.trim(), null, input.providerLabel || "External");
    if (input.siteUrl) await db.update(projectConnections).set({ siteUrl: input.siteUrl.trim() }).where(eq(projectConnections.id, connection.id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "connection", action: `Generated connection ${input.name}`, details: secrets.projectId });
    return { id: connection.id, ...secrets };
  });
}

export async function connectionAction(id: string, action: "rotate" | "revoke" | "disconnect" | "reconnect" | "verify" | "update" | "delete", siteUrl?: string) {
  return run("connections.manage", async (u) => {
    const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, id));
    if (!c) throw new Error("Connection not found");
    const log = (a: string, details?: string) => logActivity({ actorId: u.id, actorName: u.name, category: "connection", action: `${a}: ${c.name}`, projectId: c.projectId, details });
    switch (action) {
      case "rotate": {
        const cr = newCredentials();
        await db.update(projectConnections).set({ ...cr.stored, status: c.status === "revoked" ? "revoked" : "pending", serverVerified: false, rotatedAt: new Date() }).where(eq(projectConnections.id, id));
        await log("Rotated credentials");
        return { accessToken: cr.accessToken, privateKey: cr.privateKey };
      }
      case "revoke":
        await db.update(projectConnections).set({ status: "revoked", serverVerified: false, clientVerified: false }).where(eq(projectConnections.id, id));
        await log("Revoked token");
        return null;
      case "disconnect":
        await db.update(projectConnections).set({ status: "disconnected" }).where(eq(projectConnections.id, id));
        await log("Disconnected");
        return null;
      case "reconnect":
        if (c.status === "revoked") throw new Error("Revoked connections must rotate credentials first");
        await db.update(projectConnections).set({ status: "pending", serverVerified: false }).where(eq(projectConnections.id, id));
        await log("Reconnect requested");
        return null;
      case "delete":
        await db.delete(projectConnections).where(eq(projectConnections.id, id));
        await log("Deleted connection");
        return null;
      case "verify": {
        const url = siteUrl?.trim() || c.siteUrl || (c.projectId ? (await db.select({ u: projects.publicUrl }).from(projects).where(eq(projects.id, c.projectId)))[0]?.u : null);
        if (siteUrl) await db.update(projectConnections).set({ siteUrl: siteUrl.trim() }).where(eq(projectConnections.id, id));
        let client = false;
        let clientMsg = "No site URL configured";
        if (url) {
          try {
            const r = await fetch(absoluteServerUrl(url), { signal: AbortSignal.timeout(15000), redirect: "follow" });
            const html = await r.text();
            client = r.ok && html.includes(c.projectKey) && html.includes(c.publicKey);
            clientMsg = client ? "Connector tag found on site" : `Connector tag not found at ${url} (HTTP ${r.status})`;
          } catch (e) { clientMsg = `Could not reach ${url}: ${errMsg(e)}`; }
        }
        const [fresh] = await db.select().from(projectConnections).where(eq(projectConnections.id, id));
        const server = fresh.serverVerified && fresh.status !== "auth_failed";
        const connected = (client || server || fresh.clientVerified) && !["revoked", "disconnected"].includes(fresh.status);
        await db.update(projectConnections).set({ clientVerified: client || fresh.clientVerified, ...(connected ? { status: "connected", verifiedAt: fresh.verifiedAt ?? new Date(), lastSyncAt: new Date() } : {}) }).where(eq(projectConnections.id, id));
        await log("Verification", `client=${client} server=${server}`);
        return { client, clientMsg, server, serverMsg: server ? `Signed server request received ${fresh.lastSyncAt?.toISOString()}` : "No valid signed server request yet", connected };
      }
      case "update": {
        if (!c.projectId) throw new Error("This connection is not linked to a hosted project; update the snippet on your site manually.");
        const [p] = await db.select().from(projects).where(eq(projects.id, c.projectId));
        if (!p.activeVersionId) throw new Error("Project has no source version");
        const files = await loadVersionFiles(p.activeVersionId);
        injectConnector(files, await getPanelUrl(), c.projectKey, c.publicKey);
        const v = await createVersion(p.id, files, "restore", "Integration update", p.activeVersionId);
        const depId = await queueDeployment(p.id, "redeploy", u, v.id);
        await log("Integration updated & redeploy queued");
        return { deploymentId: depId };
      }
    }
  });
}

// ---------- Live preview ----------
export async function listPreviewProjects() {
  return run(undefined, async () => db.select({ id: projects.id, name: projects.name, status: projects.status, publicUrl: projects.publicUrl, provider: projects.provider }).from(projects).orderBy(desc(projects.updatedAt)));
}

export async function checkFrameable(url: string) {
  return run(undefined, async () => {
    if (!/^https?:\/\//.test(url) && !url.startsWith("/sites/")) throw new Error("Invalid URL");
    const r = await fetch(absoluteServerUrl(url), { redirect: "follow", signal: AbortSignal.timeout(10000) });
    const xfo = r.headers.get("x-frame-options");
    const csp = r.headers.get("content-security-policy") ?? "";
    const fa = csp.match(/frame-ancestors([^;]*)/i)?.[1]?.trim();
    const blocked = !!xfo && /deny|sameorigin/i.test(xfo) || (!!fa && !/\*/.test(fa));
    return { status: r.status, blocked, reason: blocked ? (xfo ? `X-Frame-Options: ${xfo}` : `CSP frame-ancestors ${fa}`) : null };
  });
}

export async function attachCustomDomain(projectId: string, domain: string) {
  return run("domains.manage", async (u) => {
    const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!p?.provider || !p.providerAccountId || !p.providerSiteId) throw new Error("Project must be deployed first");
    if (!can(p.provider, "customDomain")) throw new Error(`${providerMeta(p.provider)?.name} custom domains are not supported by this adapter`);
    const acc = await loadAccount(p.providerAccountId);
    const msg = await adapterFor(p.provider).addDomain!(acc.creds, { siteId: p.providerSiteId, slug: p.slug }, domain.trim().toLowerCase());
    await db.update(projects).set({ customDomain: domain.trim().toLowerCase() }).where(eq(projects.id, projectId));
    await logActivity({ actorId: u.id, actorName: u.name, category: "domain", action: `Attach ${domain} → ${p.name}`, projectId, projectName: p.name, details: msg });
    return msg;
  });
}

export async function projectOptions() {
  return run(undefined, async () => db.select({ id: projects.id, name: projects.name, status: projects.status, provider: projects.provider, slug: projects.slug }).from(projects).orderBy(asc(projects.name)));
}
void slugify;

// ---------- Source file manager / code editor ----------
const TEXT_FILE = /\.(html?|css|js|mjs|cjs|jsx|ts|tsx|json|md|txt|svg|xml|vue|svelte|astro|yml|yaml|toml|env\.example|map)$/i;

export async function listProjectFiles(projectId: string) {
  return run("projects.manage", async () => {
    const [p] = await db.select({ v: projects.activeVersionId }).from(projects).where(eq(projects.id, projectId));
    if (!p?.v) throw new Error("Project has no source version");
    const rows = await db.select({ path: projectFiles.path, size: projectFiles.size }).from(projectFiles).where(eq(projectFiles.versionId, p.v)).orderBy(asc(projectFiles.path));
    return { versionId: p.v, files: rows.map((r) => ({ ...r, text: TEXT_FILE.test(r.path) })) };
  });
}

export async function readProjectFile(projectId: string, path: string) {
  return run("projects.manage", async () => {
    const [p] = await db.select({ v: projects.activeVersionId }).from(projects).where(eq(projects.id, projectId));
    if (!p?.v) throw new Error("Project has no source version");
    const [f] = await db.select().from(projectFiles).where(and(eq(projectFiles.versionId, p.v), eq(projectFiles.path, path)));
    if (!f) throw new Error("File not found");
    const buf = Buffer.from(f.content);
    if (TEXT_FILE.test(path)) return { path, kind: "text" as const, content: buf.toString("utf8") };
    const mime = /\.png$/i.test(path) ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" : /\.gif$/i.test(path) ? "image/gif" : /\.webp$/i.test(path) ? "image/webp" : /\.ico$/i.test(path) ? "image/x-icon" : "";
    return { path, kind: mime ? ("image" as const) : ("binary" as const), content: mime && buf.length < 3_000_000 ? `data:${mime};base64,${buf.toString("base64")}` : "", size: buf.length };
  });
}

/** Applies file edits (text or base64 binary) as a new immutable version; optionally redeploys. */
export async function saveProjectFiles(projectId: string, changes: { path: string; content?: string; base64?: string; delete?: boolean }[], label: string, deploy: boolean) {
  return run("projects.manage", async (u) => {
    if (!changes.length) throw new Error("No changes to save");
    const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!p?.activeVersionId) throw new Error("Project has no source version");
    const files = await loadVersionFiles(p.activeVersionId);
    for (const c of changes) {
      const path = safePath(c.path.replace(/^\/+/, ""));
      if (!path) throw new Error(`Invalid path: ${c.path}`);
      if (c.delete) files.delete(path);
      else if (c.base64 !== undefined) {
        const b = Buffer.from(c.base64, "base64");
        if (b.length > 10 * 1024 * 1024) throw new Error(`${path} exceeds 10 MB`);
        files.set(path, b);
      } else files.set(path, Buffer.from(c.content ?? "", "utf8"));
    }
    if (!files.size) throw new Error("A project must keep at least one file");
    await backupVersion(p.id, p.activeVersionId, "auto", `${p.name} · pre-edit backup`, u.name);
    const v = await createVersion(p.id, files, "edit", label.trim() || `Edited ${changes.length} file(s)`, p.activeVersionId);
    await db.update(projects).set({ activeVersionId: v.id }).where(eq(projects.id, p.id));
    let deploymentId: string | null = null;
    if (deploy && p.provider && can(p.provider, "deploy")) deploymentId = await queueDeployment(p.id, "redeploy", u, v.id);
    await logActivity({ actorId: u.id, actorName: u.name, category: "project", action: `Edited source of ${p.name}`, projectId: p.id, projectName: p.name, details: changes.map((c) => c.path).join(", ") });
    return { versionId: v.id, number: v.number, deploymentId };
  });
}
