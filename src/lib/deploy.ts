import "server-only";
import { db } from "@/db";
import { deployments, projects, projectVersions, projectFiles, expirationJobs, projectConnections, backups } from "@/db/schema";
import { and, eq, desc, sql, inArray } from "drizzle-orm";
import { after } from "next/server";
import { adapterFor, loadAccount, isQuotaError, type LoadedAccount, type DeployInput, type DeployResult } from "./providers";
import { can, providerMeta } from "./catalog";
import { getSettings, logActivity, notify, errMsg } from "./core";
import { makeZip } from "./zip";

export async function loadVersionFiles(versionId: string) {
  const rows = await db.select({ path: projectFiles.path, content: projectFiles.content }).from(projectFiles).where(eq(projectFiles.versionId, versionId));
  return new Map(rows.map((r) => [r.path, Buffer.from(r.content)]));
}

export async function createVersion(projectId: string, files: Map<string, Buffer>, source: string, label: string, parentVersionId: string | null) {
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${projectVersions.number}), 0)` }).from(projectVersions).where(eq(projectVersions.projectId, projectId));
  const size = [...files.values()].reduce((s, b) => s + b.length, 0);
  return db.transaction(async (tx) => {
    const [v] = await tx.insert(projectVersions).values({ projectId, number: Number(max) + 1, label, source, parentVersionId, fileCount: files.size, sizeBytes: size }).returning();
    const entries = [...files.entries()];
    for (let i = 0; i < entries.length; i += 200) {
      await tx.insert(projectFiles).values(entries.slice(i, i + 200).map(([path, content]) => ({ versionId: v.id, path, content, size: content.length })));
    }
    await tx.update(projects).set({ storageBytes: size, updatedAt: new Date() }).where(eq(projects.id, projectId));
    return v;
  });
}

async function appendLog(id: string, msg: string, level = "info") {
  const entry = [{ t: new Date().toISOString(), level, msg }];
  await db.execute(sql`update deployments set logs = logs || ${JSON.stringify(entry)}::jsonb where id = ${id}`);
}

export async function backupVersion(projectId: string, versionId: string, kind: "auto" | "manual" | "scheduled", label: string, actor: string) {
  const files = await loadVersionFiles(versionId);
  if (!files.size) return null;
  const zip = makeZip(files);
  const [b] = await db.insert(backups).values({ kind, scope: "project", projectId, versionId, label, sizeBytes: zip.length, data: zip, createdBy: actor }).returning({ id: backups.id });
  return b.id;
}

/** Creates a deployment record and runs it in the background. Progress is persisted to deployment logs. */
export async function queueDeployment(projectId: string, kind: string, actor: { id: string | null; name: string }, versionId?: string) {
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) throw new Error("Project not found");
  if (!p.providerAccountId || !p.provider) throw new Error("Project has no hosting provider account");
  if (!can(p.provider, "deploy")) throw new Error(`${providerMeta(p.provider)?.name ?? p.provider} does not support direct deployment`);
  const vId = versionId ?? p.activeVersionId;
  if (!vId) throw new Error("Project has no source version");
  const busy = await db.select({ id: deployments.id }).from(deployments).where(and(eq(deployments.projectId, projectId), inArray(deployments.status, ["queued", "building"])));
  if (busy.length) throw new Error("A deployment is already in progress for this project");
  const [d] = await db.insert(deployments).values({ projectId, versionId: vId, provider: p.provider, providerAccountId: p.providerAccountId, kind, status: "queued", providerSiteId: p.providerSiteId }).returning();
  await db.update(projects).set({ status: "deploying", activeVersionId: vId, updatedAt: new Date() }).where(eq(projects.id, projectId));
  const s = await getSettings();
  if (s.autoBackupBeforeDeploy && kind !== "deploy") await backupVersion(projectId, vId, "auto", `Pre-${kind} backup · ${p.name}`, actor.name);
  const run = () => runDeployment(d.id, actor).catch((e) => console.error("deployment runner", e));
  try { after(run); } catch { void run(); }
  return d.id;
}

export async function runDeployment(deploymentId: string, actor: { id: string | null; name: string }) {
  const [d] = await db.select().from(deployments).where(eq(deployments.id, deploymentId));
  if (!d) return;
  const [p] = await db.select().from(projects).where(eq(projects.id, d.projectId));
  const log = (m: string, l: "info" | "warn" | "error" = "info") => appendLog(d.id, m, l);
  try {
    await db.update(deployments).set({ status: "building" }).where(eq(deployments.id, d.id));
    await log(`Starting ${d.kind} via ${providerMeta(d.provider)?.name ?? d.provider}`);
    const files = await loadVersionFiles(d.versionId!);
    await log(`Prepared ${files.size} files from version`);
    const { account, res } = await deployWithFallback(d.providerAccountId!, d.provider, p.providerSiteId, {
      slug: p.slug, files, siteId: p.providerSiteId, framework: p.framework, buildCommand: p.buildCommand, outputDir: p.outputDir, log,
    });
    await log(`Live at ${res.url}`);
    if (account.id !== d.providerAccountId) {
      // A fallback account actually served this deploy — switch the project to it so redeploys (and
      // unpublish/delete later) use the account that's known to still have quota, instead of bouncing
      // off the exhausted one every time.
      await db.update(deployments).set({ providerAccountId: account.id }).where(eq(deployments.id, d.id));
      await db.update(projects).set({ providerAccountId: account.id }).where(eq(projects.id, p.id));
    }
    await db.update(deployments).set({ status: "ready", url: res.url, providerDeploymentId: res.deploymentId, providerSiteId: res.siteId, finishedAt: new Date() }).where(eq(deployments.id, d.id));
    await db.update(projects).set({ status: "live", publicUrl: res.url, providerSiteId: res.siteId, publishedAt: p.publishedAt ?? new Date(), updatedAt: new Date() }).where(eq(projects.id, p.id));
    await notify({ type: "deployment", level: "success", title: "Deployment succeeded", message: `${p.name} is live at ${res.url}`, link: "/deployment" });
    await logActivity({ actorId: actor.id, actorName: actor.name, category: "deployment", action: `${d.kind} ${p.name}`, projectId: p.id, projectName: p.name, details: res.url });
    await verifySiteConnection(p.id, res.url).catch(() => undefined);
  } catch (e) {
    const msg = errMsg(e);
    await log(msg, "error");
    await db.update(deployments).set({ status: "failed", error: msg, finishedAt: new Date() }).where(eq(deployments.id, d.id));
    await db.update(projects).set({ status: p.publicUrl && p.status === "live" ? "live" : "failed", updatedAt: new Date() }).where(eq(projects.id, p.id));
    await notify({ type: "deployment", level: "error", title: "Deployment failed", message: `${p.name}: ${msg}`, link: "/deployment" });
    await logActivity({ actorId: actor.id, actorName: actor.name, category: "deployment", action: `${d.kind} ${p.name}`, result: "failure", projectId: p.id, projectName: p.name, details: msg });
  }
}

/**
 * Runs a deploy against the given account; if it fails with a rate-limit / plan-quota error (e.g. "a
 * few deploys then it stops working" on a free Vercel account) and that account has a fallback account
 * configured (API Vault → edit the account → "Fallback account"), retries on the fallback instead of
 * failing the deployment outright. Chains through further fallbacks the same way, up to a small depth
 * limit, and refuses to revisit an account already tried (a fallback loop would otherwise retry forever).
 */
async function deployWithFallback(
  accountId: string, provider: string, originalSiteId: string | null, input: DeployInput,
): Promise<{ account: LoadedAccount; res: DeployResult }> {
  const tried = new Set<string>();
  let currentId: string | null = accountId;
  let first = true;
  for (let depth = 0; depth < 5 && currentId; depth++) {
    if (tried.has(currentId)) break;
    tried.add(currentId);
    const account = await loadAccount(currentId);
    await input.log(`Authenticated provider account: ${account.name}`);
    try {
      // A site/project created under one account doesn't exist under another — only the account this
      // deployment already belongs to can target its existing site; any fallback account always creates
      // a fresh one.
      const res = await adapterFor(provider).deploy!(account.creds, { ...input, siteId: first ? originalSiteId : null });
      return { account, res };
    } catch (e) {
      const next = account.fallbackAccountId;
      if (!isQuotaError(e) || !next) throw e;
      await input.log(`${account.name} hit a rate limit / plan quota (${e instanceof Error ? e.message : String(e)}) — switching to its configured fallback account`, "warn");
      currentId = next;
      first = false;
    }
  }
  throw new Error("All configured provider accounts for this project are rate-limited or out of quota.");
}

/** Fetches the deployed site and confirms the public connector tag with this project's ID is present. */
export async function verifySiteConnection(projectId: string, url: string) {
  const [c] = await db.select().from(projectConnections).where(eq(projectConnections.projectId, projectId));
  if (!c || c.status === "revoked") return false;
  const r = await fetch(absoluteServerUrl(url), { redirect: "follow", signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  const ok = r.ok && html.includes(c.projectKey) && html.includes(c.publicKey);
  await db.update(projectConnections).set({
    siteUrl: url, clientVerified: ok, ...(ok ? { status: "connected", verifiedAt: new Date(), lastSyncAt: new Date() } : {}),
  }).where(eq(projectConnections.id, c.id));
  return ok;
}

export async function unpublishProject(projectId: string, actor: { id: string | null; name: string }, reason = "manual") {
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) throw new Error("Project not found");
  if (!p.provider || !p.providerAccountId) throw new Error("Project is not hosted");
  if (!can(p.provider, "unpublish")) throw new Error(`${providerMeta(p.provider)?.name} does not support unpublishing through its API`);
  const [last] = await db.select().from(deployments).where(and(eq(deployments.projectId, p.id), eq(deployments.status, "ready"))).orderBy(desc(deployments.createdAt)).limit(1);
  const acc = await loadAccount(p.providerAccountId);
  await adapterFor(p.provider).unpublish!(acc.creds, { siteId: p.providerSiteId, deploymentId: last?.providerDeploymentId, slug: p.slug });
  // Netlify / Vercel unpublish removes the provider resource; the next publish creates a fresh one.
  const resetSite = p.provider === "netlify" || p.provider === "cloudflare";
  await db.update(deployments).set({ status: "unpublished" }).where(and(eq(deployments.projectId, p.id), eq(deployments.status, "ready")));
  await db.update(projects).set({ status: reason === "expired" ? "expired" : "unpublished", ...(resetSite ? { providerSiteId: null } : {}), updatedAt: new Date() }).where(eq(projects.id, p.id));
  await logActivity({ actorId: actor.id, actorName: actor.name, category: "deployment", action: `Unpublish ${p.name}`, projectId: p.id, projectName: p.name, details: reason });
}

/** Removes the provider resource (when present) and deletes the project with all versions. */
export async function deleteProjectEverywhere(projectId: string, actor: { id: string | null; name: string }) {
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) throw new Error("Project not found");
  let warning: string | null = null;
  if (p.provider && p.providerAccountId && p.providerSiteId && can(p.provider, "delete")) {
    try {
      const acc = await loadAccount(p.providerAccountId);
      await adapterFor(p.provider).remove!(acc.creds, { siteId: p.providerSiteId, slug: p.slug });
    } catch (e) {
      warning = `Removed from the panel, but the provider site could not be deleted: ${errMsg(e)}`;
    }
  }
  await db.delete(projects).where(eq(projects.id, p.id));
  await logActivity({ actorId: actor.id, actorName: actor.name, category: "deletion", action: `Delete project ${p.name}`, projectName: p.name, details: warning ?? undefined });
  return warning;
}

export async function scheduleExpiration(projectId: string, expiresAt: Date | null, action: string) {
  await db.update(expirationJobs).set({ status: "cancelled" }).where(and(eq(expirationJobs.projectId, projectId), eq(expirationJobs.status, "scheduled")));
  await db.update(projects).set({ expiresAt, expirationAction: action }).where(eq(projects.id, projectId));
  if (expiresAt) await db.insert(expirationJobs).values({ projectId, runAt: expiresAt, action });
}

export async function runExpirationJob(jobId: string) {
  const [job] = await db.update(expirationJobs).set({ status: "running", attempts: sql`${expirationJobs.attempts} + 1` })
    .where(and(eq(expirationJobs.id, jobId), eq(expirationJobs.status, "scheduled"))).returning();
  if (!job) return;
  const [p] = await db.select().from(projects).where(eq(projects.id, job.projectId));
  const sys = { id: null, name: "Expiration worker" };
  try {
    if (!p) throw new Error("Project missing");
    if (job.action === "delete") {
      await deleteProjectEverywhere(p.id, sys);
    } else {
      if (p.provider && can(p.provider, "unpublish") && ["live", "failed"].includes(p.status)) await unpublishProject(p.id, sys, "expired");
      else if (p.provider && !can(p.provider, "unpublish")) throw new Error(`${p.provider} cannot be unpublished via API — public access may remain active`);
      await db.update(projects).set({ status: job.action === "archive" ? "archived" : "expired", updatedAt: new Date() }).where(eq(projects.id, p.id));
    }
    await db.update(expirationJobs).set({ status: "done", executedAt: new Date() }).where(eq(expirationJobs.id, job.id));
    await notify({ type: "expiration", level: "warning", title: "Project expired", message: `${p?.name} expired (${job.action}).`, link: "/projects" });
    await logActivity({ actorName: sys.name, category: "expiration", action: `Expire (${job.action}) ${p?.name}`, projectId: job.action === "delete" ? null : p?.id, projectName: p?.name });
  } catch (e) {
    const msg = errMsg(e);
    const retry = job.attempts < 3;
    await db.update(expirationJobs).set({ status: retry ? "scheduled" : "failed", lastError: msg, runAt: new Date(Date.now() + 5 * 60_000) }).where(eq(expirationJobs.id, job.id));
    if (p) await db.update(projects).set({ status: "expired" }).where(eq(projects.id, p.id));
    await notify({ type: "expiration", level: "error", title: "Expiration action failed", message: `${p?.name ?? "Project"}: ${msg}${retry ? " (will retry)" : ""}` });
    await logActivity({ actorName: sys.name, category: "expiration", action: `Expire ${p?.name}`, result: "failure", details: msg });
  }
}

/** Resolves relative built-in site URLs for server-side fetches. */
export function absoluteServerUrl(url: string) {
  return url.startsWith("/") ? `http://127.0.0.1:${process.env.PORT || 3000}${url}` : url;
}
