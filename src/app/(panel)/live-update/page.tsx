"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { diffLines } from "diff";
import { Sparkles, Send, Check, X, Undo2, Redo2, History, CheckCircle2, XCircle, Bot, ChevronDown, Rocket, Layers, KeyRound, Wand2 } from "lucide-react";
import { projectOptions, getDeploymentStatus } from "@/lib/client/projects";
import { getAiContext, submitAiCommand, applyAiCommand, rejectAiCommand, restoreVersion } from "@/lib/client/ai";
import { useLoad, useUI, StatusBadge, Empty, Loading, Spinner, timeAgo, cx } from "@/components/ui";
import { BrandLogo } from "@/components/brand-logo";
import { providerMeta } from "@/lib/catalog";
import type { AiChange } from "@/db/schema";

const CHIPS = ["Improve Design", "Add New Page", "Fix Bug", "Update Logo", "Make Responsive"];
const THINK = ["Reading project", "Analyzing code", "Writing changes", "Validating"];

function Diff({ c }: { c: AiChange }) {
  const parts = useMemo(() => diffLines(c.before ?? "", c.after ?? ""), [c]);
  return (
    <div className="code max-h-80 overflow-auto rounded-2xl border border-line bg-black/50 p-3 text-[0.72rem]">
      {parts.map((p, i) => {
        const lines = p.value.replace(/\n$/, "").split("\n");
        if (!p.added && !p.removed && lines.length > 6) return <div key={i} className="py-1 text-center text-dim">· · · {lines.length} lines · · ·</div>;
        return lines.map((l, j) => <div key={`${i}-${j}`} className={cx("whitespace-pre-wrap break-all px-1", p.added && "bg-ok/10 text-ok", p.removed && "bg-bad/10 text-bad line-through decoration-bad/40", !p.added && !p.removed && "text-muted")}>{p.added ? "+ " : p.removed ? "− " : "  "}{l}</div>);
      })}
    </div>
  );
}

function ThinkingOrb() {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((x) => Math.min(x + 1, THINK.length - 1)), 2600); return () => clearInterval(t); }, []);
  return (
    <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="glass neon-ring flex flex-col items-center gap-5 p-8">
      <div className="relative grid size-28 place-items-center">
        <motion.div className="absolute inset-0 rounded-full" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 3, ease: "linear" }} style={{ background: "conic-gradient(from 0deg, var(--accent), var(--accent-2), #ec4899, var(--accent))", filter: "blur(2px)" }} />
        <div className="absolute inset-[5px] rounded-full" style={{ background: "var(--panel-solid)" }} />
        <motion.div animate={{ scale: [1, 1.15, 1] }} transition={{ repeat: Infinity, duration: 1.6 }}><Sparkles className="size-10 text-accent" /></motion.div>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {THINK.map((t, k) => (
          <span key={t} className={cx("chip transition", k < i ? "text-ok" : k === i ? "border-accent text-fg" : "text-dim")}>
            {k < i ? <Check className="size-3" /> : k === i ? <Spinner className="size-3" /> : null}{t}
          </span>
        ))}
      </div>
    </motion.div>
  );
}

export default function LiveUpdate() {
  const { act, toast } = useUI();
  const { data: opts } = useLoad(projectOptions);
  const [pid, setPid] = useState("");
  const { data, reload } = useLoad(() => (pid ? getAiContext(pid) : Promise.resolve({ ok: true as const, data: null })), [pid]);
  const [prompt, setPrompt] = useState("");
  const [aiId, setAiId] = useState("");
  const [busy, setBusy] = useState<"think" | "apply" | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [pick, setPick] = useState(false);
  const [panel, setPanel] = useState<"history" | "versions">("history");
  const [depId, setDepId] = useState<string | null>(null);
  const [depStatus, setDepStatus] = useState<string | null>(null);

  useEffect(() => { if (!pid && opts?.length) setPid(opts[0].id); }, [opts, pid]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("prompt");
    if (p) { setPrompt(p); history.replaceState(null, "", window.location.pathname); }
  }, []);
  useEffect(() => {
    if (!depId) return;
    let stop = false;
    const t = async () => { const r = await getDeploymentStatus(depId); if (stop || !r.ok) return; setDepStatus(r.data.status); if (["ready", "failed"].includes(r.data.status)) { toast(r.data.status === "ready" ? "success" : "error", r.data.status === "ready" ? "New version is live" : "Deployment failed"); reload(); } else setTimeout(t, 2500); };
    t();
    return () => { stop = true; };
  }, [depId, toast, reload]);

  const project = opts?.find((o) => o.id === pid);
  const proposal = data?.commands.find((c) => c.status === "proposed");
  const versions = data?.versions ?? [];
  const activeIdx = versions.findIndex((v) => v.id === data?.project.activeVersionId);
  const ai = data?.aiAccounts.find((a) => a.id === aiId) ?? data?.aiAccounts[0];
  const hasAi = !!data && (data.aiAccounts.length > 0 || data.envAi);

  const submit = async (text = prompt) => {
    if (!text.trim() || !pid) return;
    setBusy("think"); setFile(null);
    const r = await act(submitAiCommand(pid, text, aiId || undefined));
    setBusy(null);
    if (r) { setPrompt(""); reload(); }
  };
  const apply = async (deploy: boolean) => {
    if (!proposal) return;
    setBusy("apply");
    const r = await act(applyAiCommand(proposal.id, deploy), deploy ? "Applied — deploying" : "Saved as new version");
    setBusy(null);
    if (r) { if (r.deploymentId) setDepId(r.deploymentId); reload(); }
  };
  const restore = async (versionId: string, label: string) => {
    setBusy("apply");
    const r = await act(restoreVersion(pid, versionId, true), label);
    setBusy(null);
    if (r) { if (r.deploymentId) setDepId(r.deploymentId); reload(); }
  };

  if (!opts) return <Loading rows={4} />;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* COMMAND CENTER */}
      <motion.section initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} className="glass neon-ring relative overflow-hidden">
        <div className="absolute inset-0" style={{ background: "radial-gradient(700px 320px at 85% 0%, color-mix(in srgb, var(--accent) 32%, transparent), transparent), radial-gradient(500px 260px at 100% 100%, color-mix(in srgb, var(--accent-3) 26%, transparent), transparent)" }} />
        <div className="relative grid md:grid-cols-[280px_1fr]">
          <div className="relative h-44 md:h-full md:min-h-[360px]">
            <motion.img src="/ai-assistant.png" alt="" initial={{ scale: 1.1, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 1.2 }} className="absolute inset-0 size-full object-cover object-top"
              style={{ maskImage: "linear-gradient(180deg, #000 55%, transparent), linear-gradient(90deg, #000 70%, transparent)", WebkitMaskImage: "linear-gradient(90deg, #000 65%, transparent)" }} />
            <div className="absolute inset-0 md:hidden" style={{ background: "linear-gradient(0deg, var(--panel-solid), transparent 70%)" }} />
          </div>
          <div className="relative p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-3">
              <motion.span whileHover={{ rotate: -10, scale: 1.1 }} className="icon-tile size-12" style={{ ["--c" as string]: "#a855f7" }}><Sparkles className="size-6" /></motion.span>
              <h1 className="text-2xl font-black tracking-tight sm:text-3xl">AI Command Center</h1>
              {hasAi ? (
                data!.aiAccounts.length > 1 ? (
                  <select className="input !h-9 ml-auto w-auto !rounded-full text-xs" value={aiId} onChange={(e) => setAiId(e.target.value)}>{data!.aiAccounts.map((a) => <option key={a.id} value={a.id}>{providerMeta(a.provider)?.name ?? a.name}</option>)}</select>
                ) : (
                  <span className="chip ml-auto !py-1.5">{ai && <BrandLogo id={ai.provider} size={18} className="!rounded-md" />}<span>Powered by {ai ? providerMeta(ai.provider)?.name : "OpenAI"}</span></span>
                )
              ) : (
                <Link href="/api-vault" className="btn btn-sm btn-pill ml-auto"><KeyRound className="size-3.5" />Connect AI</Link>
              )}
            </div>

            {opts.length === 0 ? (
              <div className="mt-8"><Link href="/hosting" className="btn btn-primary btn-pill"><Rocket className="size-4" />Publish a project</Link></div>
            ) : (
              <>
                {/* Project picker */}
                <div className="relative mt-5">
                  <button onClick={() => setPick(!pick)} className="flex w-full items-center gap-3 rounded-2xl border border-line p-2.5 pr-4 text-left transition hover:border-[var(--line-hi)] sm:w-auto sm:min-w-[320px]" style={{ background: "color-mix(in srgb, var(--bg) 55%, transparent)" }}>
                    {project?.provider ? <BrandLogo id={project.provider} size={36} /> : <span className="icon-tile size-9" style={{ ["--c" as string]: "#8b5cf6" }}><Layers className="size-4" /></span>}
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{project?.name}</span>{depStatus && <span className="block text-[0.7rem] text-muted">Deploy: {depStatus}</span>}</span>
                    <ChevronDown className={cx("size-4 text-muted transition", pick && "rotate-180")} />
                  </button>
                  <AnimatePresence>
                    {pick && (
                      <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} className="glass absolute z-30 mt-2 max-h-72 w-full overflow-y-auto p-1.5 sm:w-[360px]">
                        {opts.map((o) => (
                          <button key={o.id} onClick={() => { setPid(o.id); setPick(false); setDepId(null); setDepStatus(null); }} className={cx("list-row w-full text-left", o.id === pid && "!border-accent bg-accent/10")}>
                            {o.provider ? <BrandLogo id={o.provider} size={30} /> : <Layers className="size-5 text-accent" />}
                            <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
                            <StatusBadge status={o.status} />
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Command bar */}
                <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="mt-4 flex items-center gap-2 rounded-full border p-1.5 pl-5 transition focus-within:shadow-[0_0_34px_-8px_var(--accent)]"
                  style={{ borderColor: "color-mix(in srgb, var(--accent) 55%, transparent)", background: "color-mix(in srgb, var(--bg) 72%, transparent)" }}>
                  <Wand2 className="size-5 shrink-0 text-accent" />
                  <input value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={!!busy || !!proposal} placeholder="Tell AI what to change…" className="h-12 min-w-0 flex-1 bg-transparent text-[0.95rem] outline-none placeholder:text-dim" />
                  <motion.button whileHover={{ scale: 1.1, rotate: -10 }} whileTap={{ scale: 0.9 }} disabled={!prompt.trim() || !!busy || !!proposal || !hasAi}
                    className="grid size-12 shrink-0 place-items-center rounded-full text-white disabled:opacity-40" style={{ background: "linear-gradient(135deg, var(--pc), var(--pc2))", boxShadow: "0 0 26px -4px var(--accent)" }}>
                    {busy === "think" ? <Spinner className="size-5" /> : <Send className="size-5" />}
                  </motion.button>
                </form>
                <div className="mt-4 flex flex-wrap gap-2">
                  {CHIPS.map((c, i) => (
                    <motion.button key={c} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 + i * 0.05 }} disabled={!!busy || !!proposal || !hasAi} onClick={() => setPrompt(c)}
                      className="chip-3d rounded-full border border-line px-4 py-2 text-xs font-bold hover:border-accent disabled:opacity-40" style={{ background: "color-mix(in srgb, var(--panel-hi) 70%, transparent)" }}>{c}</motion.button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </motion.section>

      <AnimatePresence mode="wait">{busy === "think" && <ThinkingOrb key="orb" />}</AnimatePresence>

      {/* PROPOSAL */}
      <AnimatePresence>
        {proposal && busy !== "think" && (
          <motion.section key={proposal.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="glass p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="icon-tile size-10 shrink-0" style={{ ["--c" as string]: "#22d3ee" }}><Bot className="size-5" /></span>
              <p className="flex-1 pt-1 text-sm leading-relaxed">{proposal.summary || proposal.prompt}</p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {proposal.changes.map((c) => {
                const v = proposal.validation.find((x) => x.path === c.path);
                return (
                  <button key={c.path} onClick={() => setFile(file === c.path ? null : c.path)} className={cx("chip-3d chip !py-1.5", (file ?? proposal.changes[0]?.path) === c.path && "border-accent text-fg")}>
                    {v?.ok === false ? <XCircle className="size-3.5 text-bad" /> : <CheckCircle2 className="size-3.5 text-ok" />}{c.path}
                  </button>
                );
              })}
            </div>
            <div className="mt-4">{(() => { const c = proposal.changes.find((x) => x.path === (file ?? proposal.changes[0]?.path)); return c ? <Diff c={c} /> : null; })()}</div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button className="btn" disabled={!!busy} onClick={async () => { if ((await act(rejectAiCommand(proposal.id))) !== null) reload(); }}><X className="size-4" />Discard</button>
              <button className="btn" disabled={!!busy} onClick={() => apply(false)}><Check className="size-4" />Apply</button>
              <button className="btn btn-primary" disabled={!!busy || proposal.validation.some((v) => !v.ok)} onClick={() => apply(true)}>{busy === "apply" ? <Spinner /> : <Rocket className="size-4" />}Apply & Deploy</button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* HISTORY / VERSIONS */}
      {data && opts.length > 0 && (
        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass p-5">
          <div className="mb-4 flex items-center gap-2">
            {(["history", "versions"] as const).map((t) => (
              <button key={t} onClick={() => setPanel(t)} className={cx("relative rounded-xl px-4 py-2 text-sm font-bold", panel === t ? "text-white" : "text-muted")}>
                {panel === t && <motion.span layoutId="lu-tab" className="absolute inset-0 rounded-xl" style={{ background: "linear-gradient(120deg, var(--pc), var(--pc2))" }} />}
                <span className="relative flex items-center gap-2">{t === "history" ? <History className="size-4" /> : <Layers className="size-4" />}{t === "history" ? "History" : "Versions"}</span>
              </button>
            ))}
            {panel === "versions" && (
              <div className="ml-auto flex gap-1.5">
                <button className="btn btn-sm btn-icon" title="Undo" disabled={!!busy || activeIdx < 0 || activeIdx >= versions.length - 1} onClick={() => restore(versions[activeIdx + 1].id, "Undone — redeploying")}><Undo2 className="size-4" /></button>
                <button className="btn btn-sm btn-icon" title="Redo" disabled={!!busy || activeIdx <= 0} onClick={() => restore(versions[activeIdx - 1].id, "Redone — redeploying")}><Redo2 className="size-4" /></button>
              </div>
            )}
          </div>
          <AnimatePresence mode="wait">
            {panel === "history" ? (
              <motion.ul key="h" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} className="space-y-2">
                {data.commands.length === 0 ? <Empty icon={<Sparkles className="size-6" />} title="No commands yet" /> : data.commands.map((c) => (
                  <li key={c.id} className="list-row !items-start">
                    <span className={cx("mt-1 size-2.5 shrink-0 rounded-full", ["applied", "deployed"].includes(c.status) ? "bg-ok" : c.status === "failed" ? "bg-bad" : c.status === "proposed" ? "bg-accent" : "bg-dim")} />
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{c.prompt}</div>{c.error && <div className="truncate text-xs text-bad">{c.error}</div>}</div>
                    <span className="shrink-0 text-xs text-dim">{timeAgo(c.createdAt)}</span>
                    <StatusBadge status={c.status} />
                  </li>
                ))}
              </motion.ul>
            ) : (
              <motion.ul key="v" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} className="space-y-2">
                {versions.map((v) => {
                  const active = v.id === data.project.activeVersionId;
                  return (
                    <li key={v.id} className={cx("list-row", active && "!border-accent bg-accent/10")}>
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl text-xs font-black" style={{ background: active ? "linear-gradient(135deg, var(--pc), var(--pc2))" : "var(--panel-hi)", color: active ? "#fff" : undefined }}>v{v.number}</span>
                      <div className="min-w-0 flex-1"><div className="truncate text-sm">{v.label}</div><div className="text-xs text-dim">{timeAgo(v.createdAt)}</div></div>
                      {active ? <span className="chip text-ok">Active</span> : <button className="btn btn-sm" disabled={!!busy} onClick={() => restore(v.id, `Restored v${v.number} — redeploying`)}>Restore</button>}
                    </li>
                  );
                })}
              </motion.ul>
            )}
          </AnimatePresence>
        </motion.section>
      )}
    </div>
  );
}
