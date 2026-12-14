import { db } from "@/db";
import { uploads } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { analyze, readArchive } from "@/lib/zip";
import { errMsg } from "@/lib/core";

import { withRequestToken } from "@/lib/token-context";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

async function load(id: string) {
  const [u] = await db.select({ id: uploads.id, totalBytes: uploads.totalBytes, receivedBytes: uploads.receivedBytes, status: uploads.status, kind: uploads.kind, filename: uploads.filename })
    .from(uploads).where(eq(uploads.id, id));
  return u;
}

/** Resumable upload: returns the current offset. */
async function GET_impl(_: Request, ctx: Ctx) {
  try {
    await requireUser("deploy");
    const u = await load((await ctx.params).id);
    if (!u) return Response.json({ error: "Upload not found" }, { status: 404 });
    return Response.json(u);
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 401 });
  }
}

/** Appends a chunk at ?offset=N. Rejects out-of-order chunks with the server's offset so the client can resume. */
async function PUT_impl(req: Request, ctx: Ctx) {
  try {
    await requireUser("deploy");
    const id = (await ctx.params).id;
    const offset = Number(new URL(req.url).searchParams.get("offset") ?? "-1");
    const u = await load(id);
    if (!u) return Response.json({ error: "Upload not found" }, { status: 404 });
    if (u.status !== "uploading") return Response.json({ error: "Upload already complete", receivedBytes: u.receivedBytes }, { status: 409 });
    if (offset !== u.receivedBytes) return Response.json({ error: "Offset mismatch", receivedBytes: u.receivedBytes }, { status: 409 });
    const chunk = Buffer.from(await req.arrayBuffer());
    if (!chunk.length || chunk.length > 4 * 1024 * 1024) return Response.json({ error: "Invalid chunk size" }, { status: 400 });
    if (u.receivedBytes + chunk.length > u.totalBytes) return Response.json({ error: "Chunk exceeds declared size" }, { status: 400 });
    const done = u.receivedBytes + chunk.length === u.totalBytes;
    const [r] = await db.update(uploads).set({
      data: sql`${uploads.data} || ${chunk}`, receivedBytes: sql`${uploads.receivedBytes} + ${chunk.length}`, status: done ? "complete" : "uploading",
    }).where(and(eq(uploads.id, id), eq(uploads.receivedBytes, offset))).returning({ receivedBytes: uploads.receivedBytes });
    if (!r) return Response.json({ error: "Concurrent write", receivedBytes: (await load(id))?.receivedBytes }, { status: 409 });
    return Response.json({ receivedBytes: r.receivedBytes, complete: done });
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 500 });
  }
}

/** Validates + extracts the archive and returns detected project roots. */
async function POST_impl(_: Request, ctx: Ctx) {
  try {
    await requireUser("deploy");
    const id = (await ctx.params).id;
    const [u] = await db.select().from(uploads).where(eq(uploads.id, id));
    if (!u) return Response.json({ error: "Upload not found" }, { status: 404 });
    if (u.status === "uploading") return Response.json({ error: "Upload incomplete" }, { status: 400 });
    const { files, warnings } = readArchive(Buffer.from(u.data), u.kind as "zip" | "html", u.filename);
    const result = analyze(files, u.kind as "zip" | "html", warnings);
    if (!result.candidates.length) return Response.json({ error: "No deployable project found: the archive has no index.html and no supported framework package.json.", analysis: result }, { status: 422 });
    await db.update(uploads).set({ status: "analyzed", analysis: result as unknown as Record<string, unknown> }).where(eq(uploads.id, id));
    return Response.json({ analysis: result });
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 422 });
  }
}

async function DELETE_impl(_: Request, ctx: Ctx) {
  try {
    await requireUser("deploy");
    await db.delete(uploads).where(eq(uploads.id, (await ctx.params).id));
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 401 });
  }
}

export function GET(req: Request, ctx: Ctx) {
  return withRequestToken(req, () => GET_impl(req, ctx));
}

export function PUT(req: Request, ctx: Ctx) {
  return withRequestToken(req, () => PUT_impl(req, ctx));
}

export function POST(req: Request, ctx: Ctx) {
  return withRequestToken(req, () => POST_impl(req, ctx));
}

export function DELETE(req: Request, ctx: Ctx) {
  return withRequestToken(req, () => DELETE_impl(req, ctx));
}
