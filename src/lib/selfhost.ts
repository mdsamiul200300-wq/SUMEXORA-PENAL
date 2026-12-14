import "server-only";
import fs from "node:fs";
import path from "node:path";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getDefaultAccount, githubPush } from "./providers";
import { randomToken } from "./crypto";
import { errMsg, logActivity, notify } from "./core";

/** Files that make up the panel's own source code (secrets, builds and dependencies excluded). */
const INCLUDE = ["package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs", "eslint.config.mjs", "render.yaml", "vercel.json", "netlify.toml", "netlify", "README.md", ".env.example", "next-env.d.ts", "src", "public", "scripts"];
const SKIP = /(^|\/)(node_modules|\.next|\.git|\.env|\.env\.local|tmp-[^/]*)(\/|$)/;

export function collectPanelSource(): Map<string, Buffer> {
  const root = process.cwd();
  const out = new Map<string, Buffer>();
  const walk = (rel: string) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs) || SKIP.test(rel)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) for (const f of fs.readdirSync(abs)) walk(rel ? `${rel}/${f}` : f);
    else if (st.size < 15 * 1024 * 1024) out.set(rel, fs.readFileSync(abs));
  };
  for (const i of INCLUDE) walk(i);
  // On a fresh server the database URL comes from the environment, not the local sandbox config.
  out.set("drizzle.config.ts", Buffer.from(`import { defineConfig } from "drizzle-kit";\n\nexport default defineConfig({\n  dialect: "postgresql",\n  schema: "./src/db/schema.ts",\n  dbCredentials: { url: process.env.DATABASE_URL! },\n});\n`));
  out.set(".gitignore", Buffer.from("node_modules\n.next\n.env\n.env.local\n"));
  return out;
}

export type SelfHostState = { status: "idle" | "running" | "done" | "failed"; step: string; logs: string[]; url?: string; repo?: string; error?: string; startedAt?: string };

async function save(state: SelfHostState) {
  await db.insert(systemSettings).values({ key: "selfhost", value: state }).onConflictDoUpdate({ target: systemSettings.key, set: { value: state, updatedAt: new Date() } });
}
export async function getSelfHostState(): Promise<SelfHostState> {
  const [r] = await db.select().from(systemSettings).where(eq(systemSettings.key, "selfhost"));
  return (r?.value as SelfHostState) ?? { status: "idle", step: "", logs: [] };
}

const RD = process.env.RENDER_API_BASE || "https://api.render.com/v1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rd<T = any>(key: string, p: string, init: { method?: string; json?: unknown } = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await fetch(RD + p, { method: init.method ?? "GET", headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(init.json ? { "Content-Type": "application/json" } : {}) }, body: init.json ? JSON.stringify(init.json) : undefined });
  const t = await r.text();
  let d: unknown = {};
  try { d = t ? JSON.parse(t) : {}; } catch { d = { message: t }; }
  if (!r.ok) throw new Error(`Render ${r.status}: ${(d as { message?: string }).message ?? t.slice(0, 200)}`);
  return d as T;
}

/** Deploys this panel to the owner's own GitHub + Render (database + web service). Runs in the background. */
export async function runSelfHost(actor: { id: string; name: string }) {
  const state: SelfHostState = { status: "running", step: "Preparing", logs: [], startedAt: new Date().toISOString() };
  const log = async (m: string, step?: string) => { state.logs.push(`${new Date().toISOString().slice(11, 19)} ${m}`); if (step) state.step = step; await save(state); };
  try {
    await save(state);
    const gh = await getDefaultAccount("github");
    const render = await getDefaultAccount("render");
    if (!gh) throw new Error("Connect your GitHub account in API Vault first (token with repo scope).");
    if (!render) throw new Error("Connect your Render account in API Vault first (Render API key).");
    const key = render.creds.apiKey;

    const files = collectPanelSource();
    await log(`Collected ${files.size} source files`, "Uploading source to GitHub");
    const repo = await githubPush(gh.creds, "sumnexora-panel", files, (m) => log(m), "SUMNEXORA Admin Panel — self-hosted");
    state.repo = repo.htmlUrl;
    await log(`Source is in ${repo.fullName}`, "Creating database");

    const ownerId = render.creds.ownerId || (await rd<{ owner: { id: string } }[]>(key, "/owners?limit=1"))[0]?.owner?.id;
    if (!ownerId) throw new Error("No Render workspace found for this API key.");
    const existing = await rd<{ postgres: { id: string; name: string } }[]>(key, `/postgres?name=sumnexora-db&ownerId=${ownerId}&limit=1`).catch(() => []);
    let pgId = existing[0]?.postgres?.id;
    if (!pgId) {
      const pg = await rd<{ id: string }>(key, "/postgres", { method: "POST", json: { name: "sumnexora-db", ownerId, plan: "free", version: "16", databaseName: "sumnexora", databaseUser: "sumnexora" } });
      pgId = pg.id;
      await log("PostgreSQL database created");
    } else await log("Re-using existing sumnexora-db database");
    let conn: { internalConnectionString?: string } = {};
    for (let i = 0; i < 60 && !conn.internalConnectionString; i++) {
      conn = await rd(key, `/postgres/${pgId}/connection-info`).catch(() => ({}));
      if (!conn.internalConnectionString) await sleep(5000);
    }
    if (!conn.internalConnectionString) throw new Error("Render database did not become ready in time. Try again in a minute.");
    await log("Database is ready", "Creating web service");

    // Same encryption key → configuration backups (with API keys) restore correctly on the new server.
    const encKey = process.env.APP_ENCRYPTION_KEY || `${process.env.DATABASE_URL}::sumnexora-fallback-key`;
    const envVars = [
      { key: "DATABASE_URL", value: conn.internalConnectionString },
      { key: "APP_ENCRYPTION_KEY", value: encKey },
      { key: "CRON_SECRET", value: randomToken(24) },
      { key: "NODE_VERSION", value: "22" },
    ];
    const svcList = await rd<{ service: { id: string; name: string; serviceDetails?: { url?: string } } }[]>(key, `/services?name=sumnexora-panel&ownerId=${ownerId}&limit=1`).catch(() => []);
    let svcId = svcList[0]?.service?.id;
    let url = svcList[0]?.service?.serviceDetails?.url ?? "";
    let deployId = "";
    if (!svcId) {
      const created = await rd<{ service: { id: string; serviceDetails?: { url?: string } }; deployId?: string }>(key, "/services", {
        method: "POST",
        json: {
          type: "web_service", name: "sumnexora-panel", ownerId, repo: repo.htmlUrl, branch: repo.branch, autoDeploy: "yes", envVars,
          serviceDetails: { runtime: "node", plan: "free", region: "oregon", healthCheckPath: "/api/health", envSpecificDetails: { buildCommand: "npm ci && npx drizzle-kit push --force && npm run build", startCommand: "npm run start" } },
        },
      });
      svcId = created.service.id;
      url = created.service.serviceDetails?.url ?? "";
      deployId = created.deployId ?? "";
      await log("Web service created");
    } else {
      await rd(key, `/services/${svcId}/env-vars`, { method: "PUT", json: envVars });
      deployId = (await rd<{ id: string }>(key, `/services/${svcId}/deploys`, { method: "POST", json: {} })).id;
      await log("Existing web service updated");
    }
    if (url) await rd(key, `/services/${svcId}/env-vars/PUBLIC_PANEL_URL`, { method: "PUT", json: { value: url } }).catch(() => undefined);
    state.url = url;
    await log(`Building ${url || "your panel"} (first build takes a few minutes)`, "Building on Render");

    let status = "";
    for (let i = 0; i < 160 && deployId; i++) {
      const d = await rd<{ status: string }>(key, `/services/${svcId}/deploys/${deployId}`).catch(() => ({ status }));
      if (d.status !== status) { status = d.status; await log(`Render: ${status}`); }
      if (status === "live") break;
      if (/failed|canceled|deactivated/.test(status)) throw new Error(`Render build ${status}. Open the Render dashboard → sumnexora-panel → Logs.`);
      await sleep(10000);
    }
    state.status = status === "live" || !deployId ? "done" : "running";
    await log(state.status === "done" ? `Your panel is live at ${url}` : "Still building — check back shortly", state.status === "done" ? "Live" : "Building on Render");
    if (state.status === "done") await notify({ type: "deployment", level: "success", title: "Your own panel server is live", message: `${url} — open it on your phone and install the app from there.`, link: "/dashboard" });
    await logActivity({ actorId: actor.id, actorName: actor.name, category: "deployment", action: "Self-hosted panel on Render", details: url });
  } catch (e) {
    state.status = "failed";
    state.error = errMsg(e);
    await log(`Error: ${state.error}`);
  }
}
