import "server-only";
import crypto from "node:crypto";
import { blake3 } from "@noble/hashes/blake3.js";
import zlib from "node:zlib";
import { db } from "@/db";
import { providerAccounts } from "@/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { decryptJson } from "./crypto";
import { makeZip, contentType } from "./zip";
import {
  S3Client, CreateBucketCommand, PutPublicAccessBlockCommand, PutBucketPolicyCommand, PutBucketWebsiteCommand,
  PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, DeleteBucketCommand, ListBucketsCommand,
  DeleteBucketPolicyCommand, type BucketLocationConstraint,
} from "@aws-sdk/client-s3";

export type Creds = Record<string, string>;
export type Log = (msg: string, level?: "info" | "warn" | "error") => Promise<void>;
export type DeployInput = {
  slug: string; files: Map<string, Buffer>; siteId?: string | null; framework?: string | null;
  buildCommand?: string | null; outputDir?: string | null; log: Log;
};
export type DeployResult = { siteId: string; deploymentId: string; url: string };
export type Target = { siteId: string | null; deploymentId?: string | null; slug: string };

export class UnsupportedError extends Error {}

export interface Adapter {
  test(c: Creds): Promise<string>;
  deploy?(c: Creds, i: DeployInput): Promise<DeployResult>;
  unpublish?(c: Creds, t: Target): Promise<void>;
  remove?(c: Creds, t: Target): Promise<void>;
  addDomain?(c: Creds, t: Target, domain: string): Promise<string>;
  list?(c: Creds): Promise<string[]>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T = any>(url: string, init: RequestInit & { json?: unknown } = {}, okStatuses: number[] = []): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { json, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* keep text */ }
  if (!res.ok && !okStatuses.includes(res.status)) {
    const d = data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const msg = d?.message || d?.error?.message || d?.errors?.[0]?.message || (typeof d?.error === "string" ? d.error : "") || text.slice(0, 300);
    const err = new Error(`${res.status} ${msg || res.statusText}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return Object.assign(data as object, { __status: res.status }) as T;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()!); }));
}

// ---------------- Netlify ----------------
const NL = process.env.NETLIFY_API_BASE || "https://api.netlify.com/api/v1";
const netlify: Adapter = {
  async test(c) {
    const u = await api(`${NL}/user`, { headers: { Authorization: `Bearer ${c.apiKey}` } });
    return u.email || u.full_name || "Netlify account";
  },
  async deploy(c, i) {
    const H = { Authorization: `Bearer ${c.apiKey}` };
    let siteId = i.siteId;
    if (!siteId) {
      let name = i.slug;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const site = await api(c.accountSlug ? `${NL}/${encodeURIComponent(c.accountSlug)}/sites` : `${NL}/sites`, { method: "POST", headers: H, json: { name } });
          siteId = site.id;
          await i.log(`Netlify site created: ${site.name}`);
          break;
        } catch (e) {
          if ((e as { status?: number }).status === 422) { name = `${i.slug}-${crypto.randomBytes(2).toString("hex")}`; await i.log(`Name taken, retrying as ${name}`, "warn"); }
          else throw e;
        }
      }
      if (!siteId) throw new Error("Could not create Netlify site");
    }
    await i.log(`Uploading ZIP bundle (${i.files.size} files) to Netlify`);
    const zip = makeZip(i.files);
    const dep = await api(`${NL}/sites/${siteId}/deploys`, { method: "POST", headers: { ...H, "Content-Type": "application/zip" }, body: new Uint8Array(zip) });
    await i.log(`Deploy ${dep.id} created, state: ${dep.state}`);
    let state = dep.state;
    for (let n = 0; n < 90 && !["ready", "error"].includes(state); n++) {
      await sleep(2000);
      const d = await api(`${NL}/deploys/${dep.id}`, { headers: H });
      if (d.state !== state) await i.log(`Netlify state: ${d.state}`);
      state = d.state;
      if (state === "error") throw new Error(`Netlify deploy failed: ${d.error_message || "unknown error"}`);
    }
    if (state !== "ready") throw new Error("Timed out waiting for Netlify deploy");
    const site = await api(`${NL}/sites/${siteId}`, { headers: H });
    return { siteId: siteId!, deploymentId: dep.id, url: site.ssl_url || site.url };
  },
  async unpublish(c, t) { if (t.siteId) await api(`${NL}/sites/${t.siteId}`, { method: "DELETE", headers: { Authorization: `Bearer ${c.apiKey}` } }, [404]); },
  async remove(c, t) { if (t.siteId) await api(`${NL}/sites/${t.siteId}`, { method: "DELETE", headers: { Authorization: `Bearer ${c.apiKey}` } }, [404]); },
  async addDomain(c, t, domain) {
    await api(`${NL}/sites/${t.siteId}`, { method: "PATCH", headers: { Authorization: `Bearer ${c.apiKey}` }, json: { custom_domain: domain } });
    return `Assigned ${domain} to Netlify site. Point a CNAME to the site's netlify.app hostname.`;
  },
  async list(c) { const s = await api<any[]>(`${NL}/sites?per_page=50`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return s.map((x) => x.name); }, // eslint-disable-line @typescript-eslint/no-explicit-any
};

// ---------------- Vercel ----------------
const VC = "https://api.vercel.com";
const VERCEL_SCOPE_MSG = "This Vercel token is limited to existing project(s) and cannot create new sites. Create a new token at vercel.com/account/tokens with Scope = your account (Full Account), then press “Update key”.";
/** Non-destructive permission probe: an invalid project-create request returns 400 when allowed, 403 when the token can't create projects. */
async function vercelCanCreate(c: Creds) {
  const H = { Authorization: `Bearer ${c.apiKey}`, "Content-Type": "application/json" };
  // Re-using an existing project's name never creates anything: 409 = allowed, 403 = token can't create projects.
  const list = await fetch(`${VC}/v9/projects${vq(c) || "?"}${vq(c) ? "&" : ""}limit=1`, { headers: H }).then((r) => r.json()).catch(() => ({}));
  const name = list.projects?.[0]?.name;
  if (!name) return;
  const r = await fetch(`${VC}/v11/projects${vq(c)}`, { method: "POST", headers: H, body: JSON.stringify({ name }) });
  if (r.status === 403) throw new Error(VERCEL_SCOPE_MSG);
}
// Team accepts an ID (team_…) or a slug; personal/scoped tokens work without it.
const vq = (c: Creds) => (!c.teamId ? "" : c.teamId.startsWith("team_") ? `?teamId=${encodeURIComponent(c.teamId)}` : `?slug=${encodeURIComponent(c.teamId)}`);
const vercel: Adapter = {
  async test(c) {
    const H = { Authorization: `Bearer ${c.apiKey}` };
    try {
      const r = await api(`${VC}/v9/projects${vq(c) || "?"}${vq(c) ? "&" : ""}limit=1`, { headers: H });
      await vercelCanCreate(c);
      return `Connected · ${r.pagination?.count ?? r.projects?.length ?? 0}+ projects visible · can publish new sites`;
    } catch (e) {
      if (!c.teamId || (e as { status?: number }).status !== 403) {
        if ((e as { status?: number }).status === 403 || (e as { status?: number }).status === 401) throw new Error("Vercel rejected the token. Create a new token at vercel.com/account/tokens with Full Account scope.");
        throw e;
      }
      await api(`${VC}/v9/projects?limit=1`, { headers: H });
      await vercelCanCreate({ ...c, teamId: "" });
      c.__dropTeam = "1"; // token works without the team value → panel removes the invalid team setting
      return "Connected (the Team value was not valid for this token and has been removed)";
    }
  },
  async deploy(c, i) {
    const H = { Authorization: `Bearer ${c.apiKey}` };
    const manifest: { file: string; sha: string; size: number }[] = [];
    let done = 0;
    await i.log(`Uploading ${i.files.size} files to Vercel`);
    await pool([...i.files.entries()], 6, async ([file, buf]) => {
      const sha = crypto.createHash("sha1").update(buf).digest("hex");
      await api(`${VC}/v2/files${vq(c)}`, { method: "POST", headers: { ...H, "Content-Type": "application/octet-stream", "x-vercel-digest": sha, "Content-Length": String(buf.length) }, body: new Uint8Array(buf) });
      manifest.push({ file, sha, size: buf.length });
      done++;
      if (done % 25 === 0) await i.log(`Uploaded ${done}/${i.files.size}`);
    });
    const isStatic = !i.framework || i.framework === "static-html";
    const fwMap: Record<string, string> = { nextjs: "nextjs", vite: "vite", "create-react-app": "create-react-app", astro: "astro", nuxtjs: "nuxtjs", sveltekit: "sveltekit-1", gatsby: "gatsby", angular: "angular", vue: "vue" };
    const body = {
      name: i.slug, files: manifest, target: "production",
      projectSettings: isStatic ? { framework: null } : { framework: fwMap[i.framework!] ?? null, ...(i.buildCommand ? { buildCommand: i.buildCommand } : {}) },
    };
    const dep = await api(`${VC}/v13/deployments${vq(c)}${vq(c) ? "&" : "?"}skipAutoDetectionConfirmation=1`, { method: "POST", headers: H, json: body }).catch((e) => {
      if ((e as { status?: number }).status === 403) throw new Error(VERCEL_SCOPE_MSG);
      throw e;
    });
    await i.log(`Deployment ${dep.id} created (${dep.readyState})`);
    let d = dep;
    for (let n = 0; n < 150 && !["READY", "ERROR", "CANCELED"].includes(d.readyState); n++) {
      await sleep(3000);
      const nd = await api(`${VC}/v13/deployments/${dep.id}${vq(c)}`, { headers: H });
      if (nd.readyState !== d.readyState) await i.log(`Vercel state: ${nd.readyState}`);
      d = nd;
    }
    if (d.readyState !== "READY") throw new Error(`Vercel deployment ${d.readyState === "ERROR" ? "failed" : "did not finish"}: ${d.errorMessage || d.readyState}`);
    // Make the site public (new projects protect deployments with Vercel login by default).
    await api(`${VC}/v9/projects/${d.projectId}${vq(c)}`, { method: "PATCH", headers: H, json: { ssoProtection: null, passwordProtection: null } }).catch(() => i.log("Could not change deployment protection", "warn"));
    for (let n = 0; n < 15 && !d.aliasAssigned; n++) { await sleep(2000); d = await api(`${VC}/v13/deployments/${dep.id}${vq(c)}`, { headers: H }); }
    const alias: string | undefined = (d.alias as string[] | undefined)?.find((a) => a.endsWith(".vercel.app")) ?? d.alias?.[0];
    await i.log(`Public address: ${alias ?? d.url}`);
    return { siteId: d.projectId, deploymentId: dep.id, url: `https://${alias || d.url}` };
  },
  async unpublish(c, t) { if (t.deploymentId) await api(`${VC}/v13/deployments/${t.deploymentId}${vq(c)}`, { method: "DELETE", headers: { Authorization: `Bearer ${c.apiKey}` } }, [404]); },
  async remove(c, t) { await api(`${VC}/v9/projects/${t.siteId || t.slug}${vq(c)}`, { method: "DELETE", headers: { Authorization: `Bearer ${c.apiKey}` } }, [404]); },
  async addDomain(c, t, domain) {
    const r = await api(`${VC}/v10/projects/${t.siteId || t.slug}/domains${vq(c)}`, { method: "POST", headers: { Authorization: `Bearer ${c.apiKey}` }, json: { name: domain } });
    return r.verified ? `${domain} attached and verified on Vercel.` : `${domain} attached on Vercel; DNS verification pending.`;
  },
  async list(c) { const r = await api(`${VC}/v9/projects${vq(c)}`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return (r.projects ?? []).map((p: { name: string }) => p.name); },
};

// ---------------- Cloudflare Workers ----------------
const CF = process.env.CF_API_BASE || "https://api.cloudflare.com/client/v4";
function workerScript(files: Map<string, Buffer>) {
  const entries = [...files.entries()].map(([p, b]) => `${JSON.stringify("/" + p)}:[${JSON.stringify(contentType(p))},${JSON.stringify(b.toString("base64"))}]`);
  return `const F={${entries.join(",")}};
const dec=(b)=>Uint8Array.from(atob(b),(c)=>c.charCodeAt(0));
const out=(f,s)=>new Response(dec(f[1]),{status:s,headers:{"content-type":f[0],"cache-control":"public, max-age=60"}});
export default{async fetch(req){let p=decodeURIComponent(new URL(req.url).pathname);if(p.endsWith("/"))p+="index.html";
let f=F[p]||F[p+"/index.html"]||F[p+".html"];if(f)return out(f,200);
if(F["/404.html"])return out(F["/404.html"],404);if(F["/index.html"]&&!p.includes("."))return out(F["/index.html"],200);
return new Response("Not found",{status:404});}};`;
}
const cfName = (slug: string) => slug.slice(0, 63);
const cfH = (c: Creds) => ({ Authorization: `Bearer ${(c.apiKey ?? "").trim()}` });

/** Turns Cloudflare's generic 401/403 into the precise cause and the fix. */
async function cfDiagnose(c: Creds, original: unknown): Promise<Error> {
  const status = (original as { status?: number }).status;
  if (status !== 401 && status !== 403) return original as Error;
  try {
    const v = await fetch(`${CF}/user/tokens/verify`, { headers: cfH(c) }).then((r) => r.json());
    if (!v.success) return new Error("Cloudflare: the API token is invalid or expired. Create a new API token (My Profile → API Tokens).");
    const a = await fetch(`${CF}/accounts`, { headers: cfH(c) }).then((r) => r.json());
    const ipErr = (a.errors ?? []).find((e: { code: number }) => e.code === 9109);
    if (ipErr) {
      const ip = String(ipErr.message).match(/(\d+\.\d+\.\d+\.\d+|[0-9a-f:]{6,})/i)?.[1] ?? "the panel server";
      return new Error(`Cloudflare blocked this token because of IP Address Filtering. Edit the token in Cloudflare → "Client IP Address Filtering" → remove the restriction or allow ${ip}.`);
    }
    const ids: string[] = (a.result ?? []).map((x: { id: string }) => x.id);
    if (ids.length && !ids.includes(c.accountId)) return new Error(`Cloudflare: the Account ID does not belong to this token. Use one of: ${ids.join(", ")}.`);
    return new Error('Cloudflare: the token lacks permission. Edit the token and add "Account → Cloudflare Pages → Edit" for this account.');
  } catch {
    return original as Error;
  }
}
async function cf<T>(c: Creds, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw await cfDiagnose(c, e); }
}

// Cloudflare Pages Direct Upload — same protocol as `wrangler pages deploy`.
const pagesName = (slug: string) => slug.replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 58) || "site";
const pagesHash = (path: string, buf: Buffer) => {
  const ext = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  return Buffer.from(blake3(new TextEncoder().encode(buf.toString("base64") + ext))).toString("hex").slice(0, 32);
};

const cloudflare: Adapter = {
  test: (c) => cf(c, async () => {
    const r = await api(`${CF}/user/tokens/verify`, { headers: cfH(c) });
    if (r.result?.status !== "active") throw new Error("Cloudflare token is not active");
    if (!c.accountId) throw new Error("Account ID is required");
    const p = await api(`${CF}/accounts/${c.accountId}/pages/projects`, { headers: cfH(c) });
    return `Ready · Cloudflare Pages (${(p.result ?? []).length} projects)`;
  }),
  deploy: (c, i) => cf(c, async () => {
    const H = cfH(c);
    const A = `${CF}/accounts/${c.accountId}/pages/projects`;
    let name = i.siteId || pagesName(i.slug);
    let project = await api(`${A}/${name}`, { headers: H }, [404]);
    if (project.__status === 404) {
      for (let n = 0; n < 3; n++) {
        try {
          project = await api(A, { method: "POST", headers: H, json: { name, production_branch: "main" } });
          await i.log(`Cloudflare Pages project created: ${name}`);
          break;
        } catch (e) {
          if ((e as { status?: number }).status === 409 && n < 2) { name = `${pagesName(i.slug).slice(0, 52)}-${crypto.randomBytes(2).toString("hex")}`; continue; }
          throw e;
        }
      }
    }
    const subdomain: string = project.result?.subdomain ?? `${name}.pages.dev`;
    const { result: tok } = await api(`${A}/${name}/upload-token`, { headers: H });
    const J = { Authorization: `Bearer ${tok.jwt}` };
    const manifest: Record<string, string> = {};
    const byHash = new Map<string, { path: string; buf: Buffer }>();
    for (const [path, buf] of i.files) {
      if (path === "_worker.js" || path.startsWith("functions/") || ["_headers", "_redirects", "_routes.json"].includes(path)) continue;
      const h = pagesHash(path, buf);
      manifest["/" + path] = h;
      byHash.set(h, { path, buf });
    }
    const missing: string[] = (await api(`${CF}/pages/assets/check-missing`, { method: "POST", headers: J, json: { hashes: [...byHash.keys()] } })).result ?? [];
    await i.log(`Uploading ${missing.length} of ${byHash.size} files to Cloudflare`);
    let batch: { key: string; value: string; metadata: { contentType: string }; base64: true }[] = [];
    let size = 0;
    const flush = async () => { if (batch.length) { await api(`${CF}/pages/assets/upload`, { method: "POST", headers: J, json: batch }); batch = []; size = 0; } };
    for (const h of missing) {
      const f = byHash.get(h)!;
      const value = f.buf.toString("base64");
      if (size + value.length > 40 * 1024 * 1024 || batch.length >= 1000) await flush();
      batch.push({ key: h, value, metadata: { contentType: contentType(f.path) }, base64: true });
      size += value.length;
    }
    await flush();
    await api(`${CF}/pages/assets/upsert-hashes`, { method: "POST", headers: J, json: { hashes: [...byHash.keys()] } });
    const form = new FormData();
    form.append("manifest", JSON.stringify(manifest));
    form.append("branch", "main");
    for (const special of ["_headers", "_redirects", "_routes.json"]) {
      const b = i.files.get(special);
      if (b) form.append(special, new Blob([new Uint8Array(b)]), special);
    }
    const dep = await api(`${A}/${name}/deployments`, { method: "POST", headers: H, body: form });
    const depId = dep.result.id;
    await i.log(`Deployment ${String(depId).slice(0, 8)} created`);
    let stage = dep.result.latest_stage;
    for (let n = 0; n < 60 && !(stage?.name === "deploy" && stage?.status === "success"); n++) {
      if (stage?.status === "failure") throw new Error(`Cloudflare Pages ${stage.name} stage failed`);
      await sleep(2000);
      stage = (await api(`${A}/${name}/deployments/${depId}`, { headers: H })).result?.latest_stage;
      if (stage) await i.log(`Cloudflare: ${stage.name} · ${stage.status}`);
    }
    return { siteId: name, deploymentId: depId, url: `https://${subdomain}` };
  }),
  unpublish: (c, t) => cf(c, async () => { await api(`${CF}/accounts/${c.accountId}/pages/projects/${t.siteId || pagesName(t.slug)}`, { method: "DELETE", headers: cfH(c) }, [404]); }),
  remove: (c, t) => cf(c, async () => { await api(`${CF}/accounts/${c.accountId}/pages/projects/${t.siteId || pagesName(t.slug)}`, { method: "DELETE", headers: cfH(c) }, [404]); }),
  addDomain: (c, t, domain) => cf(c, async () => {
    await api(`${CF}/accounts/${c.accountId}/pages/projects/${t.siteId}/domains`, { method: "POST", headers: cfH(c), json: { name: domain } });
    return `${domain} added to Cloudflare Pages project ${t.siteId}. Point a CNAME to ${t.siteId}.pages.dev (automatic if the zone is on Cloudflare).`;
  }),
  list: (c) => cf(c, async () => { const r = await api(`${CF}/accounts/${c.accountId}/pages/projects`, { headers: cfH(c) }); return (r.result ?? []).map((p: { name: string; subdomain: string }) => p.subdomain || p.name); }),
};

// ---------------- GitHub ----------------
const GH = process.env.GITHUB_API_BASE || "https://api.github.com";
const ghH = (c: Creds) => ({ Authorization: `Bearer ${c.apiKey}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });

export async function githubPush(c: Creds, repoName: string, files: Map<string, Buffer>, log: Log, message = "Deploy from SUMNEXORA") {
  try {
    return await githubPushImpl(c, repoName, files, log, message);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/403/.test(msg) && /resource not accessible/i.test(msg)) {
      throw new Error(
        `${msg} — this almost always means the GitHub token in API Vault is a fine-grained personal access token. ` +
          `The Git Data API used to push files needs a CLASSIC token (github.com/settings/tokens → Generate new token (classic)) with the "repo" scope ` +
          `(and "delete_repo" if you also want project deletion to work). Create a classic token and update the GitHub account in API Vault, then try again.`,
      );
    }
    throw e;
  }
}

async function githubPushImpl(c: Creds, repoName: string, files: Map<string, Buffer>, log: Log, message = "Deploy from SUMNEXORA") {
  const H = ghH(c);
  const me = await api(`${GH}/user`, { headers: H });
  let repo = await api(`${GH}/repos/${me.login}/${repoName}`, { headers: H }, [404]);
  if (repo.__status === 404) {
    repo = await api(`${GH}/user/repos`, { method: "POST", headers: H, json: { name: repoName, auto_init: true, description: "Deployed with SUMNEXORA" } });
    await log(`Repository created: ${repo.full_name}`);
    await sleep(2000);
  }
  const branch = repo.default_branch || "main";
  let head: string | null = null;
  for (let n = 0; n < 5 && !head; n++) {
    const ref = await api(`${GH}/repos/${repo.full_name}/git/ref/heads/${branch}`, { headers: H }, [404, 409]);
    head = ref.object?.sha ?? null;
    if (!head) await sleep(1500);
  }
  const tree: { path: string; mode: string; type: string; sha: string }[] = [];
  const all = new Map(files);
  if (!all.has(".nojekyll")) all.set(".nojekyll", Buffer.from("\n"));
  await log(`Committing ${all.size} files to ${repo.full_name}@${branch}`);
  await pool([...all.entries()], 5, async ([p, b]) => {
    const blob = await api(`${GH}/repos/${repo.full_name}/git/blobs`, { method: "POST", headers: H, json: { content: b.toString("base64"), encoding: "base64" } });
    tree.push({ path: p, mode: "100644", type: "blob", sha: blob.sha });
  });
  const t = await api(`${GH}/repos/${repo.full_name}/git/trees`, { method: "POST", headers: H, json: { tree } });
  const commit = await api(`${GH}/repos/${repo.full_name}/git/commits`, { method: "POST", headers: H, json: { message, tree: t.sha, parents: head ? [head] : [] } });
  if (head) await api(`${GH}/repos/${repo.full_name}/git/refs/heads/${branch}`, { method: "PATCH", headers: H, json: { sha: commit.sha, force: true } });
  else await api(`${GH}/repos/${repo.full_name}/git/refs`, { method: "POST", headers: H, json: { ref: `refs/heads/${branch}`, sha: commit.sha } });
  await log(`Commit ${commit.sha.slice(0, 7)} pushed`);
  return { fullName: repo.full_name as string, htmlUrl: repo.html_url as string, branch, commitSha: commit.sha as string };
}

const github: Adapter = {
  async test(c) { const u = await api(`${GH}/user`, { headers: ghH(c) }); return u.login; },
  async deploy(c, i) {
    const H = ghH(c);
    const pushed = await githubPush(c, i.siteId?.split("/")[1] || i.slug, i.files, i.log);
    const created = await api(`${GH}/repos/${pushed.fullName}/pages`, { method: "POST", headers: H, json: { source: { branch: pushed.branch, path: "/" } } }, [409, 422]);
    if (created.__status === 201) await i.log("GitHub Pages enabled");
    else await api(`${GH}/repos/${pushed.fullName}/pages/builds`, { method: "POST", headers: H }, [403, 404, 409]);
    let pages = await api(`${GH}/repos/${pushed.fullName}/pages`, { headers: H });
    for (let n = 0; n < 40; n++) {
      const b = await api(`${GH}/repos/${pushed.fullName}/pages/builds/latest`, { headers: H }, [404]);
      if (b.status === "built" && b.commit === pushed.commitSha) { await i.log("Pages build completed"); break; }
      if (b.status === "errored") throw new Error(`GitHub Pages build failed: ${b.error?.message || "unknown"}`);
      await sleep(3000);
      if (n === 39) await i.log("Pages build still running; site will be live shortly", "warn");
    }
    pages = await api(`${GH}/repos/${pushed.fullName}/pages`, { headers: H });
    return { siteId: pushed.fullName, deploymentId: pushed.commitSha, url: pages.html_url };
  },
  async unpublish(c, t) { if (t.siteId) await api(`${GH}/repos/${t.siteId}/pages`, { method: "DELETE", headers: ghH(c) }, [404]); },
  async remove(c, t) { if (t.siteId) await api(`${GH}/repos/${t.siteId}`, { method: "DELETE", headers: ghH(c) }, [404]); },
  async list(c) { const r = await api<any[]>(`${GH}/user/repos?per_page=50&sort=updated`, { headers: ghH(c) }); return r.map((x) => x.full_name); }, // eslint-disable-line @typescript-eslint/no-explicit-any
};

// ---------------- Render (via GitHub bridge) ----------------
const RD = "https://api.render.com/v1";
const render: Adapter = {
  async test(c) { const r = await api<any[]>(`${RD}/owners?limit=5`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return r[0]?.owner?.name || "Render workspace"; }, // eslint-disable-line @typescript-eslint/no-explicit-any
  async deploy(c, i) {
    const H = { Authorization: `Bearer ${c.apiKey}`, Accept: "application/json" };
    const gh = await getDefaultAccount("github");
    if (!gh) throw new Error("Render deploys from Git. Add a GitHub account in API Vault first.");
    await i.log(`Using GitHub bridge account: ${gh.name}`);
    const pushed = await githubPush(gh.creds, i.slug, i.files, i.log);
    let serviceId = i.siteId;
    let deployId = "";
    let url = "";
    if (!serviceId) {
      const ownerId = c.ownerId || (await api<any[]>(`${RD}/owners?limit=1`, { headers: H }))[0]?.owner?.id; // eslint-disable-line @typescript-eslint/no-explicit-any
      const server = ["nextjs", "nuxtjs", "sveltekit"].includes(i.framework ?? "");
      const body = server
        ? { type: "web_service", name: i.slug, ownerId, repo: pushed.htmlUrl, branch: pushed.branch, autoDeploy: "yes", serviceDetails: { runtime: "node", plan: "free", envSpecificDetails: { buildCommand: "npm install && npm run build", startCommand: "npm start" } } }
        : { type: "static_site", name: i.slug, ownerId, repo: pushed.htmlUrl, branch: pushed.branch, autoDeploy: "yes", serviceDetails: { buildCommand: i.buildCommand ? `npm install && ${i.buildCommand}` : "", publishPath: i.buildCommand ? i.outputDir || "dist" : "./" } };
      const r = await api(`${RD}/services`, { method: "POST", headers: H, json: body });
      serviceId = r.service.id;
      deployId = r.deployId;
      url = r.service.serviceDetails?.url;
      await i.log(`Render ${body.type} created: ${serviceId}`);
    } else {
      const d = await api(`${RD}/services/${serviceId}/deploys`, { method: "POST", headers: H, json: {} });
      deployId = d.id;
    }
    if (deployId) {
      let status = "";
      for (let n = 0; n < 200; n++) {
        const d = await api(`${RD}/services/${serviceId}/deploys/${deployId}`, { headers: H });
        if (d.status !== status) await i.log(`Render status: ${d.status}`);
        status = d.status;
        if (status === "live") break;
        if (/failed|canceled|deactivated/.test(status)) throw new Error(`Render deploy ${status}`);
        await sleep(5000);
      }
    }
    if (!url) url = (await api(`${RD}/services/${serviceId}`, { headers: H })).serviceDetails?.url;
    return { siteId: serviceId!, deploymentId: deployId || serviceId!, url };
  },
  async unpublish(c, t) { if (t.siteId) await api(`${RD}/services/${t.siteId}/suspend`, { method: "POST", headers: { Authorization: `Bearer ${c.apiKey}` } }); },
  async remove(c, t) { if (t.siteId) await api(`${RD}/services/${t.siteId}`, { method: "DELETE", headers: { Authorization: `Bearer ${c.apiKey}` } }, [404]); },
  async list(c) { const r = await api<any[]>(`${RD}/services?limit=50`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return r.map((x) => x.service?.name); }, // eslint-disable-line @typescript-eslint/no-explicit-any
};

// ---------------- AWS S3 ----------------
const s3c = (c: Creds) => new S3Client({ region: c.region || "us-east-1", credentials: { accessKeyId: c.apiKey, secretAccessKey: c.secretKey } });
const LEGACY_DASH = ["us-east-1", "us-west-1", "us-west-2", "eu-west-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "sa-east-1"];
async function emptyBucket(s3: S3Client, Bucket: string) {
  for (;;) {
    const l = await s3.send(new ListObjectsV2Command({ Bucket }));
    if (!l.Contents?.length) return;
    await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: l.Contents.map((o) => ({ Key: o.Key! })) } }));
  }
}
const aws: Adapter = {
  async test(c) { const r = await s3c(c).send(new ListBucketsCommand({})); return `${r.Buckets?.length ?? 0} buckets accessible`; },
  async deploy(c, i) {
    const s3 = s3c(c);
    const region = c.region || "us-east-1";
    const Bucket = i.siteId || `snx-${i.slug}-${crypto.randomBytes(3).toString("hex")}`.slice(0, 63);
    if (!i.siteId) {
      await s3.send(new CreateBucketCommand({ Bucket, ...(region !== "us-east-1" ? { CreateBucketConfiguration: { LocationConstraint: region as BucketLocationConstraint } } : {}) }));
      await i.log(`Bucket created: ${Bucket}`);
    } else {
      await emptyBucket(s3, Bucket);
    }
    await s3.send(new PutPublicAccessBlockCommand({ Bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: false, IgnorePublicAcls: false, BlockPublicPolicy: false, RestrictPublicBuckets: false } }));
    await s3.send(new PutBucketPolicyCommand({ Bucket, Policy: JSON.stringify({ Version: "2012-10-17", Statement: [{ Sid: "PublicRead", Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: `arn:aws:s3:::${Bucket}/*` }] }) }));
    await s3.send(new PutBucketWebsiteCommand({ Bucket, WebsiteConfiguration: { IndexDocument: { Suffix: "index.html" }, ErrorDocument: { Key: i.files.has("404.html") ? "404.html" : "index.html" } } }));
    await i.log(`Uploading ${i.files.size} objects`);
    await pool([...i.files.entries()], 8, async ([Key, Body]) => { await s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType: contentType(Key) })); });
    const host = LEGACY_DASH.includes(region) ? `s3-website-${region}` : `s3-website.${region}`;
    return { siteId: Bucket, deploymentId: `${Bucket}@${Date.now()}`, url: `http://${Bucket}.${host}.amazonaws.com` };
  },
  async unpublish(c, t) {
    if (!t.siteId) return;
    const s3 = s3c(c);
    await s3.send(new DeleteBucketPolicyCommand({ Bucket: t.siteId }));
    await s3.send(new PutPublicAccessBlockCommand({ Bucket: t.siteId, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }));
  },
  async remove(c, t) { if (!t.siteId) return; const s3 = s3c(c); await emptyBucket(s3, t.siteId); await s3.send(new DeleteBucketCommand({ Bucket: t.siteId })); },
  async list(c) { const r = await s3c(c).send(new ListBucketsCommand({})); return (r.Buckets ?? []).map((b) => b.Name!); },
};

// ---------------- Firebase Hosting ----------------
async function googleToken(c: Creds) {
  const sa = JSON.parse(c.secretKey);
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const r = await api("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${sig}` });
  return r.access_token as string;
}
const FB = "https://firebasehosting.googleapis.com/v1beta1";
const firebase: Adapter = {
  async test(c) { const t = await googleToken(c); const r = await api(`${FB}/projects/${c.projectId}/sites`, { headers: { Authorization: `Bearer ${t}` } }); return `${r.sites?.length ?? 0} hosting sites in ${c.projectId}`; },
  async deploy(c, i) {
    const H = { Authorization: `Bearer ${await googleToken(c)}` };
    let site = i.siteId;
    if (!site) {
      let id = i.slug;
      for (let n = 0; n < 3 && !site; n++) {
        try { await api(`${FB}/projects/${c.projectId}/sites?siteId=${id}`, { method: "POST", headers: H, json: {} }); site = id; await i.log(`Firebase site created: ${id}`); }
        catch (e) { if ((e as { status?: number }).status === 409 || (e as { status?: number }).status === 400) id = `${i.slug}-${crypto.randomBytes(2).toString("hex")}`; else throw e; }
      }
      if (!site) throw new Error("Could not create Firebase Hosting site");
    }
    const v = await api(`${FB}/sites/${site}/versions`, { method: "POST", headers: H, json: { config: {} } });
    const gz = new Map<string, Buffer>();
    const hashes: Record<string, string> = {};
    for (const [p, b] of i.files) { const z = zlib.gzipSync(b); const h = crypto.createHash("sha256").update(z).digest("hex"); gz.set(h, z); hashes["/" + p] = h; }
    const pop = await api(`${FB}/${v.name}:populateFiles`, { method: "POST", headers: H, json: { files: hashes } });
    const need: string[] = pop.uploadRequiredHashes ?? [];
    await i.log(`Uploading ${need.length} of ${i.files.size} files`);
    await pool(need, 6, async (h) => { await api(`${pop.uploadUrl}/${h}`, { method: "POST", headers: { ...H, "Content-Type": "application/octet-stream" }, body: new Uint8Array(gz.get(h)!) }); });
    await api(`${FB}/${v.name}?update_mask=status`, { method: "PATCH", headers: H, json: { status: "FINALIZED" } });
    await api(`${FB}/sites/${site}/releases?versionName=${encodeURIComponent(v.name)}`, { method: "POST", headers: H, json: {} });
    await i.log("Release created");
    return { siteId: site, deploymentId: v.name, url: `https://${site}.web.app` };
  },
  async unpublish(c, t) { const H = { Authorization: `Bearer ${await googleToken(c)}` }; await api(`${FB}/sites/${t.siteId}/releases`, { method: "POST", headers: H, json: { type: "SITE_DISABLE" } }); },
  async remove(c, t) { const H = { Authorization: `Bearer ${await googleToken(c)}` }; await api(`${FB}/projects/${c.projectId}/sites/${t.siteId}`, { method: "DELETE", headers: H }, [404]); },
};

// ---------------- Container platforms (test/list only) ----------------
const railway: Adapter = {
  async test(c) {
    const r = await api("https://backboard.railway.com/graphql/v2", { method: "POST", headers: { Authorization: `Bearer ${c.apiKey}` }, json: { query: "query { me { email name } }" } });
    if (r.errors?.length) throw new Error(r.errors[0].message);
    return r.data?.me?.email || "Railway account";
  },
};
const fly: Adapter = {
  async test(c) { const r = await api(`https://api.machines.dev/v1/apps?org_slug=${encodeURIComponent(c.orgSlug || "personal")}`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return `${r.total_apps ?? r.apps?.length ?? 0} apps`; },
  async list(c) { const r = await api(`https://api.machines.dev/v1/apps?org_slug=${encodeURIComponent(c.orgSlug || "personal")}`, { headers: { Authorization: `Bearer ${c.apiKey}` } }); return (r.apps ?? []).map((a: { name: string }) => a.name); },
};
const digitalocean: Adapter = {
  async test(c) { const r = await api("https://api.digitalocean.com/v2/account", { headers: { Authorization: `Bearer ${c.apiKey}` } }); return r.account?.email || "DigitalOcean account"; },
  async list(c) { const r = await api("https://api.digitalocean.com/v2/apps", { headers: { Authorization: `Bearer ${c.apiKey}` } }); return (r.apps ?? []).map((a: { spec: { name: string } }) => a.spec.name); },
};
const azure: Adapter = { async test() { throw new UnsupportedError("Azure SWA deployment tokens cannot be validated through a public API. Stored only."); } };

// ---------------- AI / notification / generic ----------------
const openai: Adapter = { async test(c) { const r = await api("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${c.apiKey}` } }); return `${r.data?.length ?? 0} models available`; } };
const gemini: Adapter = { async test(c) { const r = await api(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(c.apiKey)}`); return `${r.models?.length ?? 0} models available`; } };
const anthropic: Adapter = { async test(c) { const r = await api("https://api.anthropic.com/v1/models", { headers: { "x-api-key": c.apiKey, "anthropic-version": "2023-06-01" } }); return `${r.data?.length ?? 0} models available`; } };
const resend: Adapter = { async test(c) { const r = await api("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${c.apiKey}` } }); return `${r.data?.length ?? 0} sending domains`; } };
const twilio: Adapter = { async test(c) { const r = await api(`https://api.twilio.com/2010-04-01/Accounts/${c.apiKey}.json`, { headers: { Authorization: `Basic ${Buffer.from(`${c.apiKey}:${c.secretKey}`).toString("base64")}` } }); return r.friendly_name || "Twilio account"; } };
const webhook: Adapter = {
  async test(c) {
    const r = await fetch(c.baseUrl, { method: "POST", headers: { "Content-Type": "application/json", ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) }, body: JSON.stringify({ type: "sumnexora.test", at: new Date().toISOString() }) });
    if (r.status >= 400) throw new Error(`Webhook responded ${r.status}`);
    return `Webhook responded ${r.status}`;
  },
};
const custom: Adapter = {
  async test(c) {
    if (!c.baseUrl) throw new Error("Base URL required");
    const r = await fetch(c.baseUrl, { headers: c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {} });
    if (r.status >= 400) throw new Error(`Endpoint responded ${r.status}`);
    return `Endpoint responded ${r.status}`;
  },
};

export const ADAPTERS: Record<string, Adapter> = { netlify, vercel, cloudflare, github, render, aws, firebase, railway, fly, digitalocean, azure, openai, gemini, anthropic, resend, twilio, webhook, custom };
export const adapterFor = (provider: string) => ADAPTERS[provider] ?? custom;

export type LoadedAccount = { id: string; name: string; provider: string; category: string; creds: Creds; fallbackAccountId: string | null };

export async function loadAccount(id: string): Promise<LoadedAccount> {
  const [a] = await db.select().from(providerAccounts).where(eq(providerAccounts.id, id));
  if (!a) throw new Error("Provider account not found");
  if (!a.enabled) throw new Error(`Provider account "${a.name}" is disabled`);
  const raw = { ...a.config, ...decryptJson<Creds>(a.secretEnc), ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}) };
  const creds = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "string" && k !== "secretKey" ? v.trim() : v])) as Creds;
  await db.update(providerAccounts).set({ usageCount: a.usageCount + 1, lastUsedAt: new Date() }).where(eq(providerAccounts.id, id));
  return { id: a.id, name: a.name, provider: a.provider, category: a.category, creds, fallbackAccountId: a.fallbackAccountId };
}

export async function getDefaultAccount(provider: string): Promise<LoadedAccount | null> {
  const rows = await db.select().from(providerAccounts)
    .where(and(eq(providerAccounts.provider, provider), eq(providerAccounts.enabled, true)))
    .orderBy(desc(providerAccounts.isDefault), desc(providerAccounts.createdAt)).limit(1);
  return rows[0] ? loadAccount(rows[0].id) : null;
}

/** Recognizes a provider rate-limit / plan-quota rejection (vs. a real deploy failure) so callers can fail over to a fallback account instead of surfacing it as a broken deploy. */
export function isQuotaError(e: unknown): boolean {
  const status = (e as { status?: number })?.status;
  if (status === 429) return true;
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return /rate.?limit|too many (requests|deployments)|quota|plan limit|exceeded the (free|hobby|team)|usage limit|resource is limited|limit reached/.test(msg);
}
