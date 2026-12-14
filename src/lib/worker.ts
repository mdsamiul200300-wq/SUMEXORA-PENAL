import "server-only";
import { db } from "@/db";
import { expirationJobs, userBans, deployments, backups, systemSettings, providerAccounts, domains, projectConnections, projects } from "@/db/schema";
import { and, eq, lte, lt, inArray, isNotNull } from "drizzle-orm";
import { runExpirationJob, backupVersion } from "./deploy";
import { getSettings, saveSettings, notify, logActivity, errMsg } from "./core";
import { makeZip } from "./zip";

export async function createConfigBackup(kind: "manual" | "scheduled" | "auto", actor: string) {
  const [settings, accounts, doms, conns] = await Promise.all([
    db.select().from(systemSettings), db.select().from(providerAccounts), db.select().from(domains), db.select().from(projectConnections),
  ]);
  const payload = { version: 1, createdAt: new Date().toISOString(), settings, providerAccounts: accounts, domains: doms, connections: conns };
  const zip = makeZip({ "configuration.json": JSON.stringify(payload, null, 2), "README.txt": "SUMNEXORA configuration backup. Secrets remain AES-256-GCM encrypted and can only be restored with the same APP_ENCRYPTION_KEY." });
  const [b] = await db.insert(backups).values({ kind, scope: "configuration", label: `Configuration · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, sizeBytes: zip.length, data: zip, createdBy: actor }).returning({ id: backups.id });
  return b.id;
}

export async function runFullBackup(kind: "manual" | "scheduled", actor: string) {
  await createConfigBackup(kind, actor);
  const ps = await db.select().from(projects).where(isNotNull(projects.activeVersionId));
  for (const p of ps) await backupVersion(p.id, p.activeVersionId!, kind, `${p.name} · source`, actor);
  return ps.length;
}

async function tick() {
  // 1. Expirations
  const due = await db.select({ id: expirationJobs.id }).from(expirationJobs).where(and(eq(expirationJobs.status, "scheduled"), lte(expirationJobs.runAt, new Date()))).limit(20);
  for (const j of due) await runExpirationJob(j.id);
  // 2. Temporary bans that elapsed
  await db.update(userBans).set({ active: false, liftedAt: new Date(), liftedBy: "auto-expire" }).where(and(eq(userBans.active, true), lte(userBans.expiresAt, new Date())));
  // 3. Stale deployments (process restarted mid-deploy)
  await db.update(deployments).set({ status: "failed", error: "Deployment worker interrupted (timeout)", finishedAt: new Date() })
    .where(and(inArray(deployments.status, ["queued", "building"]), lt(deployments.createdAt, new Date(Date.now() - 45 * 60_000))));
  // 4. Scheduled backups
  const s = await getSettings();
  if (s.backupSchedule !== "off") {
    const interval = s.backupSchedule === "daily" ? 86400_000 : 7 * 86400_000;
    const last = s.lastScheduledBackupAt ? new Date(s.lastScheduledBackupAt).getTime() : 0;
    if (Date.now() - last > interval) {
      await saveSettings({ lastScheduledBackupAt: new Date().toISOString() });
      try {
        const n = await runFullBackup("scheduled", "Backup scheduler");
        await notify({ type: "backup", level: "success", title: "Scheduled backup complete", message: `Configuration + ${n} project sources backed up.`, link: "/backup" });
        await logActivity({ actorName: "Backup scheduler", category: "backup", action: "Scheduled backup" });
      } catch (e) {
        await notify({ type: "backup", level: "error", title: "Scheduled backup failed", message: errMsg(e) });
      }
    }
  }
}

const g = globalThis as typeof globalThis & { __snxWorker?: NodeJS.Timeout; __snxRunning?: boolean };

export function startWorker() {
  if (g.__snxWorker) return;
  const run = async () => {
    if (g.__snxRunning) return;
    g.__snxRunning = true;
    try { await tick(); } catch (e) { console.error("[worker]", errMsg(e)); } finally { g.__snxRunning = false; }
  };
  g.__snxWorker = setInterval(run, 30_000);
  setTimeout(run, 5_000);
  console.log("[worker] SUMNEXORA background worker started");
}

export { tick as runWorkerTick };
