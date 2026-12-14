import { db } from "@/db";
import { uploads } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { LIMITS } from "@/lib/zip";
import { errMsg } from "@/lib/core";

import { withRequestToken } from "@/lib/token-context";

export const dynamic = "force-dynamic";

async function POST_impl(req: Request) {
  try {
    const user = await requireUser("deploy");
    const { filename, size } = (await req.json()) as { filename?: string; size?: number };
    if (!filename || !size || size <= 0) return Response.json({ error: "filename and size required" }, { status: 400 });
    const kind = /\.zip$/i.test(filename) ? "zip" : /\.html?$/i.test(filename) ? "html" : null;
    if (!kind) return Response.json({ error: "Only .zip or .html files are supported" }, { status: 400 });
    if (size > LIMITS.maxUploadBytes) return Response.json({ error: `File exceeds ${LIMITS.maxUploadBytes / 1048576} MB limit` }, { status: 413 });
    const [u] = await db.insert(uploads).values({ filename: filename.slice(0, 200), kind, totalBytes: size, data: Buffer.alloc(0), createdBy: user.id }).returning({ id: uploads.id });
    return Response.json({ id: u.id, chunkSize: 2 * 1024 * 1024 });
  } catch (e) {
    return Response.json({ error: errMsg(e) }, { status: 401 });
  }
}

export function POST(req: Request) {
  return withRequestToken(req, () => POST_impl(req));
}
