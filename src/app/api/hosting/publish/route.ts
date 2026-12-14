import { db } from "@/db";
import { uploads, projects, projectConnections, providerAccounts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { readArchive, selectRoot, analyze, injectConnector } from "@/lib/zip";
import { can, providerMeta, EXPIRATION_PRESETS } from "@/lib/catalog";
import { createVersion, queueDeployment, scheduleExpiration } from "@/lib/deploy";
import { createConnection } from "@/lib/connections";
import { getPanelUrl, logActivity, slugify, errMsg } from "@/lib/core";
import { loadAccount, adapterFor } from "@/lib/providers";

import { withRequestToken } from "@/lib/token-context";

export const dynamic = "force-dynamic";

type Body = {
  uploadId: string; root: string; name: string; slug?: string; providerAccountId: string;
  expiration: { preset: string; days?: number; hours?: number; minutes?: number };
  expirationAction: "unpublish" | "archive" | "delete";
  connection: { mode: "none" | "existing" | "new"; connectionId?: string };
};

function expirationMinutes(e: Body["expiration"]) {
  if (e.preset === "custom") return (Number(e.days) || 0) * 1440 + (Number(e.hours) || 0) * 60 + (Number(e.minutes) || 0);
  return EXPIRATION_PRESETS.find((p) => p.id === e.preset)?.minutes ?? 0;
}

async function POST_impl(req: Request) {
  let user;
  try { user = await requireUser("deploy"); } catch (e) { return Response.json({ error: errMsg(e) }, { status: 401 }); }
  try {
    const b = (await req.json()) as Body;
    const name = (b.name ?? "").trim();
    if (name.length < 2) throw new Error("Project name is required");
    const slug = slugify(b.slug || name);
    if (!["unpublish", "archive", "delete"].includes(b.expirationAction)) throw new Error("Invalid expiration action");
    const minutes = expirationMinutes(b.expiration);
    if (b.expiration.preset === "custom" && minutes < 1) throw new Error("Custom expiration must be at least 1 minute");

    const [up] = await db.select().from(uploads).where(eq(uploads.id, b.uploadId));
    if (!up || up.status === "uploading") throw new Error("Upload not found or incomplete");
    const [acc] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, b.providerAccountId));
    if (!acc || acc.category !== "hosting") throw new Error("Select a hosting provider account");
    if (!acc.enabled) throw new Error("Selected provider account is disabled");
    if (!can(acc.provider, "deploy")) throw new Error(`${providerMeta(acc.provider)?.name} does not support direct deployment from ZIP`);
    if ((await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, slug))).length) throw new Error(`Slug "${slug}" is already used by another project`);
    // Fail fast with the provider's exact reason instead of failing mid-deploy.
    try {
      const loaded = await loadAccount(acc.id);
      await adapterFor(acc.provider).test(loaded.creds);
      await db.update(providerAccounts).set({ status: "connected", lastError: null, lastTestedAt: new Date() }).where(eq(providerAccounts.id, acc.id));
    } catch (e) {
      await db.update(providerAccounts).set({ status: "failed", lastError: errMsg(e), lastTestedAt: new Date() }).where(eq(providerAccounts.id, acc.id));
      throw new Error(`${providerMeta(acc.provider)?.name}: ${errMsg(e)}`);
    }

    const { files: all, warnings } = readArchive(Buffer.from(up.data), up.kind as "zip" | "html", up.filename);
    const analysis = analyze(all, up.kind as "zip" | "html", warnings);
    const cand = analysis.candidates.find((c) => c.path === (b.root ?? ""));
    if (!cand) throw new Error("Selected project root is not valid");
    if (cand.type === "framework" && !can(acc.provider, "remoteBuild"))
      throw new Error(`${cand.framework} requires a build step. ${providerMeta(acc.provider)?.name} only hosts static files — choose Vercel or Render, or upload the built output folder.`);
    const files = selectRoot(all, cand.path);

    // Connection handling
    let connectionId: string | null = null;
    let secrets: Awaited<ReturnType<typeof createConnection>>["secrets"] | null = null;
    if (b.connection.mode === "existing") {
      const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, b.connection.connectionId ?? ""));
      if (!c) throw new Error("Selected connection not found");
      if (c.status === "revoked") throw new Error("Selected connection is revoked");
      if (c.projectId) throw new Error("Selected connection is already linked to another project");
      connectionId = c.id;
    }

    const [project] = await db.insert(projects).values({
      name, slug, provider: acc.provider, providerAccountId: acc.id, framework: cand.framework,
      buildCommand: cand.buildCommand ?? null, outputDir: cand.outputDir ?? null, expirationAction: b.expirationAction, status: "draft",
    }).returning();

    const panelUrl = await getPanelUrl();
    if (b.connection.mode === "new") {
      const created = await createConnection(name, project.id, providerMeta(acc.provider)?.name ?? acc.provider);
      connectionId = created.connection.id;
      secrets = created.secrets;
    } else if (connectionId) {
      await db.update(projectConnections).set({ projectId: project.id, providerLabel: providerMeta(acc.provider)?.name ?? acc.provider }).where(eq(projectConnections.id, connectionId));
    }
    let injected = 0;
    if (connectionId) {
      const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, connectionId));
      injected = injectConnector(files, panelUrl, c.projectKey, c.publicKey);
    }

    const version = await createVersion(project.id, files, "upload", `Upload · ${up.filename}`, null);
    await db.update(projects).set({ activeVersionId: version.id }).where(eq(projects.id, project.id));
    await scheduleExpiration(project.id, minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null, b.expirationAction);
    const deploymentId = await queueDeployment(project.id, "deploy", { id: user.id, name: user.username }, version.id);
    await db.update(uploads).set({ status: "consumed", data: Buffer.alloc(0) }).where(eq(uploads.id, up.id));
    await logActivity({ actorId: user.id, actorName: user.username, category: "project", action: `Create project ${name}`, projectId: project.id, projectName: name, details: `${files.size} files · ${acc.provider}${connectionId ? " · connected" : ""}` });

    return Response.json({ projectId: project.id, deploymentId, slug, injected, secrets, warnings: analysis.warnings });
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 400 });
  }
}

export function POST(req: Request) {
  return withRequestToken(req, () => POST_impl(req));
}
