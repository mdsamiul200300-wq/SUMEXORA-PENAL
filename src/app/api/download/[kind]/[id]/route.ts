import { db } from "@/db";
import { backups, projectConnections, projectVersions, projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { generateIntegration } from "@/lib/integration";
import { makeZip } from "@/lib/zip";
import { getPanelUrl, slugify, errMsg } from "@/lib/core";
import { loadVersionFiles } from "@/lib/deploy";

import { withRequestToken } from "@/lib/token-context";

export const dynamic = "force-dynamic";

const zipResponse = (buf: Buffer, name: string) =>
  new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"` } });

async function GET_impl(_: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const { kind, id } = await ctx.params;
    if (kind === "backup") {
      await requireUser("backups.manage");
      const [b] = await db.select().from(backups).where(eq(backups.id, id));
      if (!b) return new Response("Not found", { status: 404 });
      return zipResponse(Buffer.from(b.data), `${slugify(b.label)}.zip`);
    }
    if (kind === "integration") {
      await requireUser("connections.manage");
      const [c] = await db.select().from(projectConnections).where(eq(projectConnections.id, id));
      if (!c) return new Response("Not found", { status: 404 });
      const files = generateIntegration({ panelUrl: await getPanelUrl(), projectKey: c.projectKey, publicKey: c.publicKey, name: c.name });
      return zipResponse(makeZip(files), `sumnexora-${slugify(c.name)}-integration.zip`);
    }
    if (kind === "panel") {
      await requireUser("settings.manage");
      const { collectPanelSource } = await import("@/lib/selfhost");
      return zipResponse(makeZip(collectPanelSource()), "sumnexora-panel-source.zip");
    }
    if (kind === "version") {
      await requireUser("projects.manage");
      const [v] = await db.select().from(projectVersions).where(eq(projectVersions.id, id));
      if (!v) return new Response("Not found", { status: 404 });
      const [p] = await db.select().from(projects).where(eq(projects.id, v.projectId));
      return zipResponse(makeZip(await loadVersionFiles(v.id)), `${p?.slug ?? "project"}-v${v.number}.zip`);
    }
    return new Response("Unknown kind", { status: 400 });
  } catch (e) {
    return new Response(errMsg(e), { status: 401 });
  }
}

export function GET(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  return withRequestToken(req, () => GET_impl(req, ctx));
}
