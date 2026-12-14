"use server";
import dns from "node:dns/promises";
import tls from "node:tls";
import QRCode from "qrcode";
import { unzipSync, strFromU8 } from "fflate";
import { db } from "@/db";
import {
  providerAccounts, domains, notifications, activityLogs, loginHistory, sessions, users, projectConnections, backups, projects,
  deployments, aiCommands, expirationJobs, systemSettings,
} from "@/db/schema";
import { and, eq, desc, ilike, or, sql, count, gt, ne } from "drizzle-orm";
import { requireUser, getSession, PERMISSIONS, DEFAULT_ADMIN_PERMS, type Permission } from "@/lib/auth";
import { encryptJson, decryptJson, hint, randomToken, encrypt, decrypt, newTotpSecret, verifyTotp, hashPassword, verifyPassword, usingFallbackKey } from "@/lib/crypto";
import { adapterFor, UnsupportedError } from "@/lib/providers";
import { providerMeta } from "@/lib/catalog";
import { getSettings, saveSettings, logActivity, notify, errMsg, type PlatformSettings } from "@/lib/core";
import { createConfigBackup, runFullBackup } from "@/lib/worker";
import { backupVersion, createVersion } from "@/lib/deploy";

type Res<T> = { ok: true; data: T } | { ok: false; error: string };
async function run<T>(perm: Permission | undefined, fn: (u: { id: string; name: string; role: string }) => Promise<T>): Promise<Res<T>> {
  try {
    const u = await requireUser(perm);
    return { ok: true, data: await fn({ id: u.id, name: u.username, role: u.role }) };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}
const DOMAIN_RE = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

// ================= API VAULT =================
export async function listAccounts() {
  return run(undefined, async () => {
    const rows = await db.select().from(providerAccounts).orderBy(providerAccounts.category, providerAccounts.provider, providerAccounts.name);
    return rows.map(({ secretEnc, ...r }) => { void secretEnc; return r; });
  });
}

export async function saveAccount(input: { id?: string; name: string; provider: string; category: string; values: Record<string, string>; description?: string; fallbackAccountId?: string | null }) {
  return run("vault.manage", async (u) => {
    const meta = providerMeta(input.provider);
    if (!input.name.trim()) throw new Error("API name is required");
    const fields = meta?.fields ?? [];
    const secret: Record<string, string> = {};
    const config: Record<string, string> = {};
    let baseUrl: string | null = null;
    const existing = input.id ? (await db.select().from(providerAccounts).where(eq(providerAccounts.id, input.id)))[0] : null;
    const prevSecret = existing ? decryptJson<Record<string, string>>(existing.secretEnc) : {};
    const allKeys = new Set([...fields.map((f) => f.key), ...Object.keys(input.values)]);
    for (const key of allKeys) {
      const f = fields.find((x) => x.key === key);
      const v = (input.values[key] ?? "").trim();
      if (key === "baseUrl") { baseUrl = v || existing?.baseUrl || null; continue; }
      const isSecret = f?.secret || key === "apiKey" || key === "secretKey";
      if (isSecret) { if (v) secret[key] = v; else if (prevSecret[key]) secret[key] = prevSecret[key]; }
      else if (v) config[key] = v;
      if (f?.required && !v && !(isSecret && prevSecret[key]) && !(key === "baseUrl" && existing?.baseUrl)) throw new Error(`${f.label} is required`);
    }
    if (input.provider === "firebase" && secret.secretKey) { try { JSON.parse(secret.secretKey); } catch { throw new Error("Service Account JSON is invalid"); } }
    const mainSecret = secret.apiKey || secret.secretKey || "";
    const values = {
      name: input.name.trim(), provider: input.provider, category: input.category, baseUrl, secretEnc: encryptJson(secret), secretHint: mainSecret ? hint(mainSecret) : null,
      config, description: input.description?.trim() || null, fallbackAccountId: input.fallbackAccountId || null,
    };
    let id = input.id;
    const secretChanged = !existing || JSON.stringify(prevSecret) !== JSON.stringify(secret);
    if (existing) await db.update(providerAccounts).set({ ...values, ...(secretChanged ? { status: "untested", rotatedAt: new Date() } : {}) }).where(eq(providerAccounts.id, existing.id));
    else {
      const first = (await db.select({ n: count() }).from(providerAccounts).where(eq(providerAccounts.provider, input.provider)))[0].n === 0;
      [{ id }] = await db.insert(providerAccounts).values({ ...values, isDefault: first }).returning({ id: providerAccounts.id });
    }
    await logActivity({ actorId: u.id, actorName: u.name, category: "api", action: `${existing ? "Updated" : "Added"} API ${values.name} (${input.provider})` });
    return id!;
  });
}

export async function testAccount(id: string) {
  return run("vault.manage", async (u) => {
    const [a] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, id));
    if (!a) throw new Error("Account not found");
    const raw = { ...a.config, ...decryptJson<Record<string, string>>(a.secretEnc), ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}) };
    const creds = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "string" && k !== "secretKey" ? v.trim() : v])) as Record<string, string>;
    try {
      const label = await adapterFor(a.provider).test(creds);
      const config = (creds as Record<string, string>).__dropTeam ? Object.fromEntries(Object.entries(a.config).filter(([k]) => k !== "teamId")) : a.config;
      await db.update(providerAccounts).set({ status: "connected", lastError: null, lastTestedAt: new Date(), usageCount: a.usageCount + 1, lastUsedAt: new Date(), config }).where(eq(providerAccounts.id, id));
      await logActivity({ actorId: u.id, actorName: u.name, category: "api", action: `Connection test ${a.name}`, details: label });
      return { ok: true, message: label };
    } catch (e) {
      const unsupported = e instanceof UnsupportedError;
      await db.update(providerAccounts).set({ status: unsupported ? "untested" : "failed", lastError: errMsg(e), lastTestedAt: new Date() }).where(eq(providerAccounts.id, id));
      if (a.status === "connected" && !unsupported) await notify({ type: "api", level: "error", title: "API disconnected", message: `${a.name}: ${errMsg(e)}`, link: "/api-vault" });
      await logActivity({ actorId: u.id, actorName: u.name, category: "api", action: `Connection test ${a.name}`, result: "failure", details: errMsg(e) });
      return { ok: false, message: errMsg(e) };
    }
  });
}

export async function accountAction(id: string, action: "enable" | "disable" | "default" | "delete") {
  return run("vault.manage", async (u) => {
    const [a] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, id));
    if (!a) throw new Error("Account not found");
    if (action === "delete") {
      const used = await db.select({ n: count() }).from(projects).where(and(eq(projects.providerAccountId, id), ne(projects.status, "archived")));
      if (Number(used[0].n) > 0) throw new Error(`Account is used by ${used[0].n} project(s). Delete or move them first.`);
      await db.delete(providerAccounts).where(eq(providerAccounts.id, id));
    } else if (action === "default") {
      await db.update(providerAccounts).set({ isDefault: false }).where(eq(providerAccounts.provider, a.provider));
      await db.update(providerAccounts).set({ isDefault: true }).where(eq(providerAccounts.id, id));
    } else await db.update(providerAccounts).set({ enabled: action === "enable" }).where(eq(providerAccounts.id, id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "api", action: `${action} API ${a.name}` });
    return true;
  });
}

export async function listAccountResources(id: string) {
  return run("vault.manage", async () => {
    const [a] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, id));
    if (!a) throw new Error("Account not found");
    const ad = adapterFor(a.provider);
    if (!ad.list) throw new Error("Resource listing not supported for this provider");
    return ad.list({ ...a.config, ...decryptJson<Record<string, string>>(a.secretEnc) });
  });
}

// ================= DOMAINS =================
export async function listDomains() {
  return run(undefined, async () => {
    const [rows, ps] = await Promise.all([db.select().from(domains).orderBy(desc(domains.createdAt)), db.select({ id: projects.id, name: projects.name, slug: projects.slug, customDomain: projects.customDomain, provider: projects.provider }).from(projects)]);
    return { rows, projects: ps, settings: await getSettings() };
  });
}

export async function addDomain(kind: "admin" | "project", name: string, wildcard: boolean) {
  return run("domains.manage", async (u) => {
    const n = name.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, "");
    if (!DOMAIN_RE.test(n)) throw new Error("Enter a valid domain name");
    await db.insert(domains).values({ kind, name: n, wildcard: kind === "project" && wildcard, verificationToken: `snx-verify-${randomToken(12)}` });
    await logActivity({ actorId: u.id, actorName: u.name, category: "domain", action: `Added ${kind} domain ${n}` });
    return true;
  });
}

async function sslCheck(host: string): Promise<{ status: string; expires: Date | null }> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, timeout: 8000, rejectUnauthorized: false }, () => {
      const cert = sock.getPeerCertificate();
      const valid = sock.authorized;
      sock.end();
      resolve({ status: valid ? "valid" : "invalid", expires: cert?.valid_to ? new Date(cert.valid_to) : null });
    });
    sock.on("error", () => resolve({ status: "none", expires: null }));
    sock.on("timeout", () => { sock.destroy(); resolve({ status: "none", expires: null }); });
  });
}

export async function verifyDomain(id: string) {
  return run("domains.manage", async (u) => {
    const [d] = await db.select().from(domains).where(eq(domains.id, id));
    if (!d) throw new Error("Domain not found");
    const r = <T,>(p: Promise<T>) => p.catch(() => null);
    const [txt, a, cname, wild] = await Promise.all([
      r(dns.resolveTxt(`_sumnexora.${d.name}`)), r(dns.resolve4(d.name)), r(dns.resolveCname(d.name)),
      d.wildcard ? r(dns.resolve4(`snx-wildcard-check-${Date.now()}.${d.name}`)) : Promise.resolve(null),
    ]);
    const flat = (txt ?? []).map((x) => x.join(""));
    const ok = flat.includes(d.verificationToken);
    const ssl = await sslCheck(d.name);
    const dnsResult = { txt: flat, a: a ?? [], cname: cname ?? [], wildcardResolves: d.wildcard ? !!wild?.length : null, checkedAt: new Date().toISOString() };
    await db.update(domains).set({ status: ok ? "verified" : "failed", dnsResult, sslStatus: ssl.status, sslExpiresAt: ssl.expires, lastCheckedAt: new Date() }).where(eq(domains.id, id));
    if (ok && d.kind === "project" && d.wildcard) await saveSettings({ defaultDomain: d.name });
    await logActivity({ actorId: u.id, actorName: u.name, category: "domain", action: `Verify ${d.name}`, result: ok ? "success" : "failure" });
    return { verified: ok, ssl: ssl.status, dns: dnsResult };
  });
}

export async function domainAction(id: string, action: "primary" | "remove") {
  return run("domains.manage", async (u) => {
    const [d] = await db.select().from(domains).where(eq(domains.id, id));
    if (!d) throw new Error("Domain not found");
    if (action === "remove") {
      await db.delete(domains).where(eq(domains.id, id));
      if (d.isPrimary && d.kind === "admin") await saveSettings({ publicPanelUrl: "" });
    } else {
      if (d.status !== "verified") throw new Error("Verify DNS before setting as primary");
      if (d.kind === "admin" && d.sslStatus !== "valid") throw new Error("HTTPS certificate not valid yet — configure SSL at your host/CDN, then re-check");
      await db.update(domains).set({ isPrimary: false }).where(eq(domains.kind, d.kind));
      await db.update(domains).set({ isPrimary: true }).where(eq(domains.id, id));
      if (d.kind === "admin") await saveSettings({ publicPanelUrl: `https://${d.name}` });
      else await saveSettings({ defaultDomain: d.name });
    }
    await logActivity({ actorId: u.id, actorName: u.name, category: "domain", action: `${action} ${d.name}` });
    return true;
  });
}

// ================= NOTIFICATIONS & LOGS =================
export async function listNotifications(filter: string) {
  return run(undefined, async () => db.select().from(notifications).where(filter === "unread" ? eq(notifications.read, false) : filter !== "all" ? eq(notifications.type, filter) : undefined).orderBy(desc(notifications.createdAt)).limit(200));
}
export async function notificationAction(id: string | "all", action: "read" | "delete") {
  return run(undefined, async () => {
    const where = id === "all" ? undefined : eq(notifications.id, id);
    if (action === "read") await db.update(notifications).set({ read: true }).where(where);
    else await db.delete(notifications).where(where);
    return true;
  });
}
export async function unreadCount() {
  return run(undefined, async () => Number((await db.select({ n: count() }).from(notifications).where(eq(notifications.read, false)))[0].n));
}
export async function listLogs(q: { category?: string; result?: string; search?: string; page?: number }) {
  return run(undefined, async () => {
    const where = and(
      q.category && q.category !== "all" ? eq(activityLogs.category, q.category) : undefined,
      q.result && q.result !== "all" ? eq(activityLogs.result, q.result) : undefined,
      q.search ? or(ilike(activityLogs.action, `%${q.search}%`), ilike(activityLogs.actorName, `%${q.search}%`), ilike(activityLogs.projectName, `%${q.search}%`)) : undefined,
    );
    const page = Math.max(1, q.page ?? 1);
    const [rows, total, cats] = await Promise.all([
      db.select().from(activityLogs).where(where).orderBy(desc(activityLogs.createdAt)).limit(25).offset((page - 1) * 25),
      db.select({ n: count() }).from(activityLogs).where(where),
      db.selectDistinct({ c: activityLogs.category }).from(activityLogs),
    ]);
    return { rows, total: Number(total[0].n), page, categories: cats.map((c) => c.c) };
  });
}

// ================= SECURITY =================
export async function getSecurity() {
  return run("security.view", async (u) => {
    const s = await getSession();
    const day = new Date(Date.now() - 86400_000);
    const [failed24, logins, sess, conns, events, admins] = await Promise.all([
      db.select({ n: count() }).from(loginHistory).where(and(eq(loginHistory.success, false), gt(loginHistory.createdAt, day))),
      db.select().from(loginHistory).orderBy(desc(loginHistory.createdAt)).limit(40),
      db.select({ id: sessions.id, userId: sessions.userId, ip: sessions.ip, userAgent: sessions.userAgent, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt, username: users.username })
        .from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(and(gt(sessions.expiresAt, new Date()), u.role === "owner" ? undefined : eq(sessions.userId, u.id))).orderBy(desc(sessions.lastSeenAt)),
      db.select({ id: projectConnections.id, name: projectConnections.name, status: projectConnections.status, failedAuthCount: projectConnections.failedAuthCount, lastActiveAt: projectConnections.lastActiveAt, accessTokenPrefix: projectConnections.accessTokenPrefix, privateKeyPrefix: projectConnections.privateKeyPrefix, rotatedAt: projectConnections.rotatedAt, createdAt: projectConnections.createdAt }).from(projectConnections).orderBy(desc(projectConnections.failedAuthCount)),
      db.select().from(activityLogs).where(or(eq(activityLogs.category, "security"), eq(activityLogs.category, "auth"))).orderBy(desc(activityLogs.createdAt)).limit(40),
      db.select({ username: users.username, role: users.role, totpEnabled: users.totpEnabled }).from(users).where(or(eq(users.role, "owner"), eq(users.role, "admin"))),
    ]);
    const secrets = await db.select({ n: count() }).from(providerAccounts);
    return {
      failed24: Number(failed24[0].n), logins, sessions: sess.map((x) => ({ ...x, current: x.id === s?.session.id })), connections: conns, events, admins,
      encryption: { fallback: usingFallbackKey, secrets: Number(secrets[0].n) }, https: process.env.NODE_ENV === "production",
    };
  });
}
export async function revokeSession(id: string) {
  return run(undefined, async (u) => {
    const [s] = await db.select().from(sessions).where(eq(sessions.id, id));
    if (!s) throw new Error("Session not found");
    if (s.userId !== u.id && u.role !== "owner") throw new Error("Not allowed");
    await db.delete(sessions).where(eq(sessions.id, id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: "Revoked session", details: s.ip ?? undefined });
    return true;
  });
}

// ================= BACKUPS =================
export async function listBackups() {
  return run("backups.manage", async () => {
    const rows = await db.select({ id: backups.id, kind: backups.kind, scope: backups.scope, projectId: backups.projectId, label: backups.label, sizeBytes: backups.sizeBytes, createdBy: backups.createdBy, createdAt: backups.createdAt }).from(backups).orderBy(desc(backups.createdAt)).limit(200);
    const ps = await db.select({ id: projects.id, name: projects.name, activeVersionId: projects.activeVersionId }).from(projects);
    return { rows, projects: ps, settings: await getSettings() };
  });
}
export async function createBackup(scope: "configuration" | "project" | "full", projectId?: string) {
  return run("backups.manage", async (u) => {
    if (scope === "configuration") await createConfigBackup("manual", u.name);
    else if (scope === "full") await runFullBackup("manual", u.name);
    else {
      const [p] = await db.select().from(projects).where(eq(projects.id, projectId ?? ""));
      if (!p?.activeVersionId) throw new Error("Project has no source version");
      await backupVersion(p.id, p.activeVersionId, "manual", `${p.name} · source`, u.name);
    }
    await notify({ type: "backup", level: "success", title: "Backup complete", message: `${scope} backup created by ${u.name}`, link: "/backup" });
    await logActivity({ actorId: u.id, actorName: u.name, category: "backup", action: `Manual ${scope} backup` });
    return true;
  });
}
export async function restoreBackup(id: string) {
  return run("backups.manage", async (u) => {
    const [b] = await db.select().from(backups).where(eq(backups.id, id));
    if (!b) throw new Error("Backup not found");
    const files = unzipSync(new Uint8Array(b.data));
    if (b.scope === "configuration") {
      const cfg = JSON.parse(strFromU8(files["configuration.json"]));
      for (const s of cfg.settings ?? []) await db.insert(systemSettings).values({ key: s.key, value: s.value }).onConflictDoUpdate({ target: systemSettings.key, set: { value: s.value } });
      for (const a of cfg.providerAccounts ?? []) {
        const row = { ...a, createdAt: new Date(a.createdAt), lastTestedAt: a.lastTestedAt ? new Date(a.lastTestedAt) : null, lastUsedAt: a.lastUsedAt ? new Date(a.lastUsedAt) : null, rotatedAt: a.rotatedAt ? new Date(a.rotatedAt) : null };
        await db.insert(providerAccounts).values(row).onConflictDoUpdate({ target: providerAccounts.id, set: row });
      }
      for (const d of cfg.domains ?? []) {
        const row = { ...d, createdAt: new Date(d.createdAt), sslExpiresAt: d.sslExpiresAt ? new Date(d.sslExpiresAt) : null, lastCheckedAt: d.lastCheckedAt ? new Date(d.lastCheckedAt) : null, projectId: null };
        await db.insert(domains).values(row).onConflictDoNothing();
      }
    } else {
      if (!b.projectId) throw new Error("The project for this backup no longer exists");
      const map = new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]));
      const [p] = await db.select().from(projects).where(eq(projects.id, b.projectId));
      if (p.activeVersionId) await backupVersion(p.id, p.activeVersionId, "auto", `${p.name} · pre-restore`, u.name);
      const v = await createVersion(p.id, map, "restore", `Restore · ${b.label}`, p.activeVersionId);
      await db.update(projects).set({ activeVersionId: v.id }).where(eq(projects.id, p.id));
    }
    await logActivity({ actorId: u.id, actorName: u.name, category: "backup", action: `Restore ${b.label}` });
    return b.scope;
  });
}
export async function deleteBackup(id: string) {
  return run("backups.manage", async (u) => { await db.delete(backups).where(eq(backups.id, id)); await logActivity({ actorId: u.id, actorName: u.name, category: "backup", action: "Delete backup" }); return true; });
}

// ================= SETTINGS / ACCOUNT =================
export async function getSettingsData() {
  return run(undefined, async (u) => {
    const [me] = await db.select().from(users).where(eq(users.id, u.id));
    const all = await db.select({ id: users.id, name: users.name, username: users.username, email: users.email, role: users.role, permissions: users.permissions, emailVerifiedAt: users.emailVerifiedAt, disabled: users.disabled, totpEnabled: users.totpEnabled, createdAt: users.createdAt }).from(users).orderBy(users.createdAt);
    const hosting = await db.select({ id: providerAccounts.id, name: providerAccounts.name, provider: providerAccounts.provider }).from(providerAccounts).where(eq(providerAccounts.category, "hosting"));
    const history = await db.select().from(loginHistory).where(eq(loginHistory.userId, u.id)).orderBy(desc(loginHistory.createdAt)).limit(15);
    return {
      me: { id: me.id, name: me.name, username: me.username, email: me.email, role: me.role, avatarUrl: me.avatarUrl, totpEnabled: me.totpEnabled, prefs: me.prefs, permissions: me.permissions },
      users: all, platform: await getSettings(), hosting, permissions: PERMISSIONS, history,
    };
  });
}
export async function updateProfile(input: { name: string; username: string; email: string; avatarUrl: string }) {
  return run(undefined, async (u) => {
    const username = input.username.trim().toLowerCase(), email = input.email.trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new Error("Invalid username");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid email");
    const clash = await db.select({ id: users.id }).from(users).where(and(or(eq(users.username, username), eq(users.email, email)), ne(users.id, u.id)));
    if (clash.length) throw new Error("Username or email already in use");
    if (input.avatarUrl && !/^https:\/\//.test(input.avatarUrl) && !/^data:image\/(png|jpeg|webp);base64,/.test(input.avatarUrl)) throw new Error("Profile image must be an uploaded image or https URL");
    if (input.avatarUrl.length > 400_000) throw new Error("Profile image is too large");
    await db.update(users).set({ name: input.name.trim(), username, email, avatarUrl: input.avatarUrl || null }).where(eq(users.id, u.id));
    await logActivity({ actorId: u.id, actorName: username, category: "account", action: "Profile updated" });
    return true;
  });
}
export async function changePassword(current: string, next: string) {
  return run(undefined, async (u) => {
    const [me] = await db.select().from(users).where(eq(users.id, u.id));
    if (!(await verifyPassword(current, me.passwordHash))) throw new Error("Current password incorrect");
    if (next.length < 8) throw new Error("Password must be at least 8 characters");
    await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, u.id));
    const s = await getSession();
    await db.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.id, s?.session.id ?? "")));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: "Password changed (other sessions revoked)" });
    return true;
  });
}
export async function savePreferences(prefs: Record<string, unknown>) {
  return run(undefined, async (u) => {
    const [me] = await db.select({ prefs: users.prefs }).from(users).where(eq(users.id, u.id));
    await db.update(users).set({ prefs: { ...me.prefs, ...prefs } }).where(eq(users.id, u.id));
    return true;
  });
}
export async function savePlatformSettings(patch: Partial<PlatformSettings>) {
  return run("settings.manage", async (u) => {
    if (patch.publicPanelUrl && !/^https?:\/\/[^/]+$/.test(patch.publicPanelUrl.replace(/\/$/, ""))) throw new Error("Panel URL must be like https://panel.example.com");
    const allowed: (keyof PlatformSettings)[] = ["brandName", "logoUrl", "defaultProviderAccountId", "defaultDomain", "defaultExpiration", "defaultExpirationAction", "backupSchedule", "autoBackupBeforeDeploy", "publicPanelUrl"];
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k as keyof PlatformSettings)));
    await saveSettings(clean);
    await logActivity({ actorId: u.id, actorName: u.name, category: "settings", action: "Platform settings updated", details: Object.keys(clean).join(", ") });
    return true;
  });
}
export async function setUserRole(userId: string, role: "admin" | "user", permissions: string[]) {
  return run("users.manage", async (u) => {
    const [t] = await db.select().from(users).where(eq(users.id, userId));
    if (!t) throw new Error("User not found");
    if (t.role === "owner") throw new Error("The owner role cannot be changed");
    if (role === "admin" && !t.emailVerifiedAt) throw new Error("User must verify their email first");
    const valid = permissions.filter((p) => PERMISSIONS.some((x) => x.id === p));
    await db.update(users).set({ role, permissions: role === "admin" ? (valid.length ? valid : DEFAULT_ADMIN_PERMS) : [] }).where(eq(users.id, userId));
    if (role === "user") await db.delete(sessions).where(eq(sessions.userId, userId));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: `Set ${t.username} role → ${role}`, details: valid.join(", ") });
    return true;
  });
}
/** Rejects a pending signup outright (deletes the account) instead of merely disabling it, so the
 * email/username is freed up and the request stops cluttering the Administrators list. Refuses to
 * touch anyone who already has panel access (admin/owner) — use Disable for those. */
export async function rejectUserAction(userId: string) {
  return run("users.manage", async (u) => {
    const [t] = await db.select().from(users).where(eq(users.id, userId));
    if (!t) throw new Error("User not found");
    if (t.role !== "user") throw new Error("Only a pending (not yet approved) account can be rejected — disable an existing admin instead");
    await db.delete(users).where(eq(users.id, userId));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: `Rejected pending signup: ${t.username}` });
    return true;
  });
}
export async function setUserDisabled(userId: string, disabled: boolean) {
  return run("users.manage", async (u) => {
    const [t] = await db.select().from(users).where(eq(users.id, userId));
    if (!t || t.role === "owner") throw new Error("Cannot change this account");
    await db.update(users).set({ disabled }).where(eq(users.id, userId));
    if (disabled) await db.delete(sessions).where(eq(sessions.userId, userId));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: `${disabled ? "Disabled" : "Enabled"} ${t.username}` });
    return true;
  });
}

// ================= 2FA =================
export async function begin2fa() {
  return run(undefined, async (u) => {
    const secret = newTotpSecret();
    await db.update(users).set({ totpSecretEnc: encrypt(secret), totpEnabled: false }).where(eq(users.id, u.id));
    const otpauth = `otpauth://totp/SUMNEXORA:${encodeURIComponent(u.name)}?secret=${secret}&issuer=SUMNEXORA&digits=6&period=30`;
    return { secret, qr: await QRCode.toDataURL(otpauth, { margin: 1, width: 220 }) };
  });
}
export async function confirm2fa(code: string) {
  return run(undefined, async (u) => {
    const [me] = await db.select().from(users).where(eq(users.id, u.id));
    if (!me.totpSecretEnc || !verifyTotp(decrypt(me.totpSecretEnc), code)) throw new Error("Invalid code");
    await db.update(users).set({ totpEnabled: true }).where(eq(users.id, u.id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: "Two-factor enabled" });
    return true;
  });
}
export async function disable2fa(password: string) {
  return run(undefined, async (u) => {
    const [me] = await db.select().from(users).where(eq(users.id, u.id));
    if (!(await verifyPassword(password, me.passwordHash))) throw new Error("Password incorrect");
    await db.update(users).set({ totpEnabled: false, totpSecretEnc: null }).where(eq(users.id, u.id));
    await logActivity({ actorId: u.id, actorName: u.name, category: "security", action: "Two-factor disabled" });
    return true;
  });
}

// ================= ANALYTICS =================
export async function getAnalytics(days: number) {
  return run(undefined, async () => {
    const since = new Date(Date.now() - Math.min(Math.max(days, 1), 365) * 86400_000);
    const byDay = async (table: string, extra = "") =>
      (await db.execute(sql.raw(`select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') d, ${extra || "'all'"} k, count(*)::int n from ${table} where created_at >= '${since.toISOString()}' group by 1,2 order by 1`))).rows as { d: string; k: string; n: number }[];
    const [deps, acts, ai, provUsage, accUsage, storage, exp, totals] = await Promise.all([
      byDay("deployments", "status"), byDay("activity_logs", "category"), byDay("ai_commands", "status"),
      db.select({ provider: projects.provider, n: count() }).from(projects).groupBy(projects.provider),
      db.select({ name: providerAccounts.name, provider: providerAccounts.provider, category: providerAccounts.category, usage: providerAccounts.usageCount }).from(providerAccounts),
      db.select({ name: projects.name, bytes: projects.storageBytes }).from(projects).orderBy(desc(projects.storageBytes)).limit(10),
      db.select({ status: expirationJobs.status, n: count() }).from(expirationJobs).groupBy(expirationJobs.status),
      db.select({ n: count() }).from(projects),
    ]);
    const upcoming = await db.select({ name: projects.name, expiresAt: projects.expiresAt }).from(projects).where(and(gt(projects.expiresAt, new Date()), eq(projects.status, "live"))).orderBy(projects.expiresAt).limit(8);
    const aiTotal = await db.select({ n: count() }).from(aiCommands).where(gt(aiCommands.createdAt, since));
    const depTotal = await db.select({ n: count() }).from(deployments).where(gt(deployments.createdAt, since));
    return {
      deps, acts, ai, provUsage: provUsage.map((p) => ({ provider: p.provider ?? "none", n: Number(p.n) })), accUsage, storage: storage.map((s) => ({ name: s.name, mb: +(Number(s.bytes) / 1048576).toFixed(2) })),
      exp: exp.map((e) => ({ status: e.status, n: Number(e.n) })), upcoming, totals: { projects: Number(totals[0].n), ai: Number(aiTotal[0].n), deployments: Number(depTotal[0].n) },
    };
  });
}

// ================= SELF-HOSTING (your own server) =================
export async function selfHostStatus() {
  return run("settings.manage", async () => {
    const { getSelfHostState } = await import("@/lib/selfhost");
    const accs = await db.select({ provider: providerAccounts.provider, status: providerAccounts.status, enabled: providerAccounts.enabled }).from(providerAccounts).where(or(eq(providerAccounts.provider, "github"), eq(providerAccounts.provider, "render")));
    const has = (p: string) => accs.some((a) => a.provider === p && a.enabled);
    return { state: await getSelfHostState(), github: has("github"), render: has("render") };
  });
}
export async function selfHostStart() {
  return run("settings.manage", async (u) => {
    const { getSelfHostState, runSelfHost } = await import("@/lib/selfhost");
    const s = await getSelfHostState();
    if (s.status === "running" && s.startedAt && Date.now() - new Date(s.startedAt).getTime() < 30 * 60_000) throw new Error("Already running");
    const { after } = await import("next/server");
    const job = () => runSelfHost({ id: u.id, name: u.name }).catch((e) => console.error("[selfhost]", e));
    try { after(job); } catch { void job(); }
    return true;
  });
}
