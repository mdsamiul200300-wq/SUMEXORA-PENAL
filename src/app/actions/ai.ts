"use server";
import vm from "node:vm";
import { db } from "@/db";
import { aiCommands, aiExecutions, projects, projectVersions, providerAccounts, type AiChange } from "@/db/schema";
import { and, eq, desc, inArray } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { decryptJson } from "@/lib/crypto";
import { loadVersionFiles, createVersion, queueDeployment, backupVersion } from "@/lib/deploy";
import { safePath, TEXT_EXT } from "@/lib/zip";
import { can } from "@/lib/catalog";
import { logActivity, notify, errMsg } from "@/lib/core";

type Res<T> = { ok: true; data: T } | { ok: false; error: string };
async function run<T>(fn: (u: { id: string; name: string }) => Promise<T>): Promise<Res<T>> {
  try { const u = await requireUser("ai.execute"); return { ok: true, data: await fn({ id: u.id, name: u.username }) }; }
  catch (e) { return { ok: false, error: errMsg(e) }; }
}

type AiCfg = { provider: string; apiKey: string; model: string; accountId: string | null; label: string };

async function resolveAi(accountId?: string): Promise<AiCfg> {
  const rows = await db.select().from(providerAccounts).where(and(eq(providerAccounts.category, "ai"), eq(providerAccounts.enabled, true))).orderBy(desc(providerAccounts.isDefault));
  const a = accountId ? rows.find((r) => r.id === accountId) : rows[0];
  if (a) {
    const s = decryptJson<Record<string, string>>(a.secretEnc);
    const def: Record<string, string> = { openai: "gpt-4o-mini", gemini: "gemini-2.5-flash", anthropic: "claude-3-5-sonnet-latest", grok: "grok-4" };
    await db.update(providerAccounts).set({ usageCount: a.usageCount + 1, lastUsedAt: new Date() }).where(eq(providerAccounts.id, a.id));
    return { provider: a.provider, apiKey: s.apiKey, model: a.config.model || def[a.provider] || "", accountId: a.id, label: a.name };
  }
  if (process.env.OPENAI_API_KEY) return { provider: "openai", apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || "gpt-4o-mini", accountId: null, label: "OPENAI_API_KEY" };
  if (process.env.GEMINI_API_KEY) return { provider: "gemini", apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || "gemini-2.5-flash", accountId: null, label: "GEMINI_API_KEY" };
  if (process.env.ANTHROPIC_API_KEY) return { provider: "anthropic", apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-latest", accountId: null, label: "ANTHROPIC_API_KEY" };
  if (process.env.GROK_API_KEY) return { provider: "grok", apiKey: process.env.GROK_API_KEY, model: process.env.GROK_MODEL || "grok-4", accountId: null, label: "GROK_API_KEY" };
  throw new Error("No AI provider configured. Add an OpenAI, Gemini, Anthropic (Claude) or xAI (Grok) key in API Vault.");
}

const SYSTEM = `You are a senior web engineer editing a real project's source code.
Return ONLY JSON: {"summary": string, "changes": [{"path": string, "action": "create"|"update"|"delete", "content": string}]}.
Rules: "content" must be the COMPLETE new file content for create/update (omit for delete). Use the exact existing relative paths.
Keep unrelated code unchanged. Preserve any <script ... /api/connect/sdk.js ...> connector tags. Use valid, production-quality HTML/CSS/JS.
For images, use existing assets or stable https URLs. Make only the changes the instruction requires.`;

async function callAi(cfg: AiCfg, user: string): Promise<string> {
  if (cfg.provider === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(`OpenAI: ${d.error?.message ?? r.status}`);
    return d.choices[0].message.content;
  }
  if (cfg.provider === "gemini") {
    const callGemini = (model: string) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { responseMimeType: "application/json" } }),
      });
    let r = await callGemini(cfg.model);
    let d = await r.json();
    // A stale/renamed model id (e.g. an older "gemini-2.0-flash" style name saved before a model was
    // retired) comes back as a 404 "not found" — retry once against a current default before failing,
    // so a saved account doesn't start failing outright just because a model id aged out.
    if (!r.ok && r.status === 404 && cfg.model !== "gemini-2.5-flash") {
      r = await callGemini("gemini-2.5-flash");
      d = await r.json();
    }
    if (!r.ok) throw new Error(`Gemini: ${d.error?.message ?? r.status}`);
    return d.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  }
  if (cfg.provider === "anthropic") {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, max_tokens: 16000, system: SYSTEM, messages: [{ role: "user", content: user }] }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(`Anthropic: ${d.error?.message ?? r.status}`);
    return d.content?.map((c: { text?: string }) => c.text ?? "").join("") ?? "";
  }
  if (cfg.provider === "grok") {
    // xAI's API is OpenAI-compatible (same request/response shape, different host + model names).
    const r = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(`Grok: ${d.error?.message ?? r.status}`);
    return d.choices[0].message.content;
  }
  throw new Error(`Unsupported AI provider ${cfg.provider}`);
}

function validate(path: string, content: string | null): { path: string; ok: boolean; msg: string } {
  if (content === null) return { path, ok: true, msg: "deleted" };
  try {
    if (/\.json$/i.test(path)) { JSON.parse(content); return { path, ok: true, msg: "valid JSON" }; }
    if (/\.(js|cjs)$/i.test(path)) {
      if (/^\s*(import|export)\s/m.test(content)) return { path, ok: true, msg: "ES module (syntax checked by build)" };
      new vm.Script(content, { filename: path });
      return { path, ok: true, msg: "JavaScript syntax OK" };
    }
    if (/\.css$/i.test(path)) {
      const open = (content.match(/{/g) ?? []).length, close = (content.match(/}/g) ?? []).length;
      return { path, ok: open === close, msg: open === close ? "CSS braces balanced" : `Unbalanced braces (${open}/${close})` };
    }
    if (/\.html?$/i.test(path)) {
      const okBody = !/<body/i.test(content) || /<\/body>/i.test(content);
      const okHtml = !/<html/i.test(content) || /<\/html>/i.test(content);
      return { path, ok: okBody && okHtml && content.trim().length > 0, msg: okBody && okHtml ? "HTML structure OK" : "Unclosed <html>/<body>" };
    }
    return { path, ok: true, msg: "not validated" };
  } catch (e) {
    return { path, ok: false, msg: errMsg(e) };
  }
}

const step = (commandId: string, s: string, ok: boolean, detail?: string) => db.insert(aiExecutions).values({ commandId, step: s, ok, detail: detail?.slice(0, 2000) });

export async function getAiContext(projectId: string) {
  return run(async () => {
    const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!p) throw new Error("Project not found");
    const [cmds, versions, aiAccounts] = await Promise.all([
      db.select().from(aiCommands).where(eq(aiCommands.projectId, projectId)).orderBy(desc(aiCommands.createdAt)).limit(30),
      db.select().from(projectVersions).where(eq(projectVersions.projectId, projectId)).orderBy(desc(projectVersions.number)),
      db.select({ id: providerAccounts.id, name: providerAccounts.name, provider: providerAccounts.provider }).from(providerAccounts).where(and(eq(providerAccounts.category, "ai"), eq(providerAccounts.enabled, true))),
    ]);
    const steps = cmds.length ? await db.select().from(aiExecutions).where(inArray(aiExecutions.commandId, cmds.map((c) => c.id))).orderBy(aiExecutions.createdAt) : [];
    return {
      project: { id: p.id, name: p.name, status: p.status, provider: p.provider, publicUrl: p.publicUrl, activeVersionId: p.activeVersionId, framework: p.framework },
      commands: cmds, versions, steps, aiAccounts, envAi: !!(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.GROK_API_KEY),
    };
  });
}

export async function submitAiCommand(projectId: string, prompt: string, aiAccountId?: string) {
  return run(async (u) => {
    if (prompt.trim().length < 4) throw new Error("Describe the change you want");
    const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!p?.activeVersionId) throw new Error("Project has no source version to modify");
    const cfg = await resolveAi(aiAccountId);
    const [cmd] = await db.insert(aiCommands).values({ projectId, userId: u.id, prompt: prompt.trim(), baseVersionId: p.activeVersionId, aiAccountId: cfg.accountId, model: `${cfg.provider}:${cfg.model}` }).returning();
    try {
      await step(cmd.id, "Authenticated & identified project", true, `${p.name} · version ${p.activeVersionId.slice(0, 8)}`);
      const files = await loadVersionFiles(p.activeVersionId);
      const text = [...files.entries()].filter(([path, b]) => TEXT_EXT.test(path) && b.length < 200_000 && !/\.min\.(js|css)$/.test(path));
      text.sort(([a], [b]) => (/\.html?$/.test(a) ? 0 : /\.css$/.test(a) ? 1 : 2) - (/\.html?$/.test(b) ? 0 : /\.css$/.test(b) ? 1 : 2));
      let budget = 350_000;
      const ctx: string[] = [];
      for (const [path, b] of text) { const s = b.toString("utf8"); if (s.length > budget) continue; budget -= s.length; ctx.push(`=== FILE: ${path} ===\n${s}`); }
      const listing = [...files.keys()].join("\n");
      await step(cmd.id, "Retrieved project context", true, `${ctx.length} source files analyzed of ${files.size}`);
      const raw = await callAi(cfg, `PROJECT: ${p.name} (${p.framework ?? "static"})\nALL FILES:\n${listing}\n\nSOURCE:\n${ctx.join("\n\n")}\n\nINSTRUCTION: ${prompt.trim()}`);
      const json = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
      let parsed: { summary?: string; changes?: { path: string; action: string; content?: string }[] };
      try { parsed = JSON.parse(json); } catch { throw new Error("AI returned an invalid response (not JSON)"); }
      const changes: AiChange[] = [];
      for (const c of parsed.changes ?? []) {
        const path = safePath(String(c.path ?? "").replace(/^\/+/, ""));
        if (!path) continue;
        const action = c.action === "delete" ? "delete" : files.has(path) ? "update" : "create";
        const before = files.has(path) ? files.get(path)!.toString("utf8") : null;
        const after = action === "delete" ? null : String(c.content ?? "");
        if (before === after) continue;
        changes.push({ path, action, before, after });
      }
      if (!changes.length) throw new Error(parsed.summary ? `No file changes produced: ${parsed.summary}` : "AI produced no file changes");
      await step(cmd.id, "Generated modifications", true, changes.map((c) => `${c.action} ${c.path}`).join(", "));
      const validation = changes.map((c) => validate(c.path, c.after));
      await step(cmd.id, "Validated code", validation.every((v) => v.ok), validation.map((v) => `${v.path}: ${v.msg}`).join("; "));
      await db.update(aiCommands).set({ status: "proposed", summary: parsed.summary ?? "", changes, validation }).where(eq(aiCommands.id, cmd.id));
      return cmd.id;
    } catch (e) {
      await step(cmd.id, "Failed", false, errMsg(e));
      await db.update(aiCommands).set({ status: "failed", error: errMsg(e) }).where(eq(aiCommands.id, cmd.id));
      await notify({ type: "ai", level: "error", title: "AI command failed", message: `${p.name}: ${errMsg(e)}`, link: "/live-update" });
      throw e;
    }
  });
}

export async function applyAiCommand(commandId: string, deploy: boolean) {
  return run(async (u) => {
    const [cmd] = await db.select().from(aiCommands).where(eq(aiCommands.id, commandId));
    if (!cmd || cmd.status !== "proposed") throw new Error("Command is not awaiting approval");
    const [p] = await db.select().from(projects).where(eq(projects.id, cmd.projectId));
    if (p.activeVersionId !== cmd.baseVersionId) throw new Error("Project source changed since this proposal. Re-run the command.");
    const files = await loadVersionFiles(cmd.baseVersionId!);
    await backupVersion(p.id, cmd.baseVersionId!, "auto", `${p.name} · pre-AI backup`, u.name);
    await step(cmd.id, "Automatic backup created", true);
    for (const c of cmd.changes) {
      if (c.action === "delete") files.delete(c.path);
      else files.set(c.path, Buffer.from(c.after ?? "", "utf8"));
    }
    const v = await createVersion(p.id, files, "ai", `AI: ${cmd.prompt.slice(0, 60)}`, cmd.baseVersionId);
    await db.update(projects).set({ activeVersionId: v.id }).where(eq(projects.id, p.id));
    await step(cmd.id, "Applied changes", true, `Version ${v.number} created`);
    let deploymentId: string | null = null;
    if (deploy && p.provider && can(p.provider, "deploy")) {
      deploymentId = await queueDeployment(p.id, "ai", u, v.id);
      await step(cmd.id, "Build & deploy queued", true, deploymentId);
    }
    await db.update(aiCommands).set({ status: deploymentId ? "deployed" : "applied", resultVersionId: v.id, deploymentId }).where(eq(aiCommands.id, cmd.id));
    await notify({ type: "ai", level: "success", title: "AI modification applied", message: `${p.name}: ${cmd.summary ?? cmd.prompt}`, link: "/live-update" });
    await logActivity({ actorId: u.id, actorName: u.name, category: "ai", action: `AI modification ${p.name}`, projectId: p.id, projectName: p.name, details: cmd.prompt });
    return { versionId: v.id, deploymentId };
  });
}

export async function rejectAiCommand(commandId: string) {
  return run(async (u) => {
    await db.update(aiCommands).set({ status: "rejected" }).where(eq(aiCommands.id, commandId));
    await step(commandId, "Rejected by administrator", true, u.name);
    return true;
  });
}

/** Undo / redo / restore: activates an existing immutable version and optionally redeploys it. */
export async function restoreVersion(projectId: string, versionId: string, deploy: boolean) {
  return run(async (u) => {
    const [v] = await db.select().from(projectVersions).where(and(eq(projectVersions.id, versionId), eq(projectVersions.projectId, projectId)));
    if (!v) throw new Error("Version not found");
    const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
    await db.update(projects).set({ activeVersionId: v.id }).where(eq(projects.id, projectId));
    let deploymentId: string | null = null;
    if (deploy && p.provider && can(p.provider, "deploy")) deploymentId = await queueDeployment(projectId, "redeploy", u, v.id);
    await logActivity({ actorId: u.id, actorName: u.name, category: "ai", action: `Restore version ${v.number} of ${p.name}`, projectId, projectName: p.name });
    return { deploymentId };
  });
}

export async function getVersionFileList(versionId: string) {
  return run(async () => {
    const files = await loadVersionFiles(versionId);
    return [...files.entries()].map(([path, b]) => ({ path, size: b.length })).sort((a, b) => a.path.localeCompare(b.path));
  });
}
