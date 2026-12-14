"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { UploadCloud, FileArchive, FileCode2, X, RotateCw, Rocket, Check, CheckCircle2, XCircle, ExternalLink, Clock, Globe, Link2, ChevronDown, KeyRound, Loader2 } from "lucide-react";
import { getHostingInit, getDeploymentStatus } from "@/lib/client/projects";
import { PageHeader, useLoad, useUI, cx, formatBytes, Spinner, CopyButton, Modal, Loading, Toggle } from "@/components/ui";
import { BrandLogo } from "@/components/brand-logo";
import { authFetch, withToken } from "@/lib/rpc-client";
import { providerMeta, EXPIRATION_PRESETS } from "@/lib/catalog";

type Candidate = { path: string; type: "static" | "framework"; framework: string; fileCount: number };
type Analysis = { fileCount: number; totalBytes: number; candidates: Candidate[] };
type Up = { id: string | null; file: File; sent: number; state: "uploading" | "paused" | "error" | "analyzing" | "ready"; error?: string; analysis?: Analysis };
type Dep = { status: string; url: string | null; error: string | null; logs: { t: string; level: string; msg: string }[] };

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
const domainFor = (provider: string, slug: string) => provider === "builtin" ? `${typeof window !== "undefined" ? window.location.host : "panel"}/sites/${slug || "your-site"}` : (providerMeta(provider)?.urlPattern ?? "{slug}").replace("{slug}", slug || "your-site").replace(/<[^>]+>\./g, "").replace(/<[^>]+>/g, "you");
const ACTIONS = [{ id: "unpublish", label: "Unpublish" }, { id: "archive", label: "Archive" }, { id: "delete", label: "Delete" }] as const;

function Section({ n, title, icon, children, delay = 0 }: { n: number; title: string; icon: React.ReactNode; children: React.ReactNode; delay?: number }) {
  return (
    <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.5, ease: [0.22, 1, 0.36, 1] }} className="glass hoverable p-5 sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        <span className="grid size-8 place-items-center rounded-xl text-xs font-black text-white" style={{ background: "linear-gradient(135deg, var(--pc), var(--pc2))", boxShadow: "0 0 18px -4px var(--pc)" }}>{n}</span>
        <h2 className="flex items-center gap-2 text-base font-bold">{icon}{title}</h2>
      </div>
      {children}
    </motion.section>
  );
}

export default function Hosting() {
  const { toast } = useUI();
  const { data, loading, reload } = useLoad(getHostingInit);
  const [accountId, setAccountId] = useState("");
  const [pickDomain, setPickDomain] = useState(false);
  const [up, setUp] = useState<Up | null>(null);
  const [drag, setDrag] = useState(false);
  const [root, setRoot] = useState("");
  const [name, setName] = useState("");
  const [preset, setPreset] = useState("none");
  const [custom, setCustom] = useState({ days: 0, hours: 1, minutes: 0 });
  const [action, setAction] = useState<"unpublish" | "archive" | "delete">("unpublish");
  const [connect, setConnect] = useState(false);
  const [connId, setConnId] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [depId, setDepId] = useState<string | null>(null);
  const [dep, setDep] = useState<Dep | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, string> | null>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const accounts = (data?.accounts ?? []).filter((a) => a.enabled && providerMeta(a.provider)?.capabilities.includes("deploy"));
  useEffect(() => {
    if (!data) return;
    setAccountId((cur) => cur || (accounts.find((a) => a.id === data.defaults.providerAccountId) ?? accounts.find((a) => a.status === "connected") ?? accounts[0])?.id || "");
    setPreset(data.defaults.expiration || "none");
    setAction(data.defaults.action);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!depId) return;
    let stop = false;
    const tick = async () => {
      const r = await getDeploymentStatus(depId);
      if (stop || !r.ok) return;
      setDep(r.data as Dep);
      if (!["ready", "failed"].includes(r.data.status)) setTimeout(tick, 2000);
      else { setPublishing(false); if (r.data.status === "failed") setShowLogs(true); toast(r.data.status === "ready" ? "success" : "error", r.data.status === "ready" ? "Your site is live!" : "Deployment failed"); }
    };
    tick();
    return () => { stop = true; };
  }, [depId, toast]);

  const account = accounts.find((a) => a.id === accountId);
  const slug = slugify(name);
  const mins = preset === "custom" ? custom.days * 1440 + custom.hours * 60 + custom.minutes : EXPIRATION_PRESETS.find((p) => p.id === preset)?.minutes ?? 0;
  const expiresAt = mins > 0 ? new Date(Date.now() + mins * 60_000) : null;

  const putChunk = (id: string, blob: Blob, offset: number, onProg: (n: number) => void) => new Promise<{ status: number; body: { receivedBytes?: number; error?: string } }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    xhr.current = x;
    x.open("PUT", withToken(`/api/uploads/${id}?offset=${offset}`));
    x.upload.onprogress = (e) => onProg(e.loaded);
    x.onload = () => { let body = {}; try { body = JSON.parse(x.responseText); } catch { /* */ } resolve({ status: x.status, body }); };
    x.onerror = () => reject(new Error("Network error"));
    x.onabort = () => reject(new Error("aborted"));
    x.send(blob);
  });
  const sendFrom = async (u: Up, id: string, start: number) => {
    let offset = start;
    try {
      while (offset < u.file.size) {
        const r = await putChunk(id, u.file.slice(offset, offset + 2 * 1024 * 1024), offset, (n) => setUp((s) => s && { ...s, sent: offset + n }));
        if (r.status === 409 && typeof r.body.receivedBytes === "number") { offset = r.body.receivedBytes; continue; }
        if (r.status >= 400) throw new Error(r.body.error || `Upload failed (${r.status})`);
        offset = r.body.receivedBytes ?? offset;
        setUp((s) => s && { ...s, sent: offset });
      }
      setUp((s) => s && { ...s, state: "analyzing" });
      const res = await authFetch(`/api/uploads/${id}`, { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Invalid project");
      setUp((s) => s && { ...s, state: "ready", analysis: j.analysis });
      setRoot(j.analysis.candidates[0]?.path ?? "");
    } catch (e) {
      const msg = (e as Error).message;
      setUp((s) => s && { ...s, state: msg === "aborted" ? "paused" : "error", error: msg === "aborted" ? undefined : msg });
    }
  };
  const start = async (file: File) => {
    if (!/\.(zip|html?)$/i.test(file.name)) return toast("error", "Only .zip or .html files");
    setDep(null); setDepId(null);
    if (!name) setName(file.name.replace(/\.(zip|html?)$/i, ""));
    const u: Up = { id: null, file, sent: 0, state: "uploading" };
    setUp(u);
    const r = await authFetch("/api/uploads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: file.name, size: file.size }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setUp({ ...u, state: "error", error: j.error ?? "Upload failed" }); return; }
    setUp({ ...u, id: j.id });
    await sendFrom({ ...u, id: j.id }, j.id, 0);
  };
  const resume = async () => {
    if (!up) return;
    if (!up.id) return start(up.file);
    const r = await authFetch(`/api/uploads/${up.id}`);
    if (!r.ok) return start(up.file);
    const j = await r.json();
    setUp({ ...up, state: "uploading", error: undefined, sent: j.receivedBytes });
    await sendFrom(up, up.id, j.receivedBytes);
  };
  const cancel = async () => { xhr.current?.abort(); if (up?.id) await authFetch(`/api/uploads/${up.id}`, { method: "DELETE" }); setUp(null); };

  const publish = async () => {
    if (!up?.id || up.state !== "ready") return toast("error", "Upload a ZIP or HTML file first");
    if (!name.trim()) return toast("error", "Enter a project name");
    if (!accountId) return toast("error", "Choose a domain");
    setPublishing(true); setDep(null); setShowLogs(false);
    const r = await authFetch("/api/hosting/publish", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId: up.id, root, name, slug, providerAccountId: accountId, expiration: { preset, ...custom }, expirationAction: action, connection: { mode: !connect ? "none" : connId ? "existing" : "new", connectionId: connId } }),
    });
    const j = await r.json().catch(() => ({ error: "Server error" }));
    if (!r.ok) { setPublishing(false); return toast("error", j.error); }
    if (j.secrets) setSecrets(j.secrets);
    setDepId(j.deploymentId);
    reload();
  };
  const reset = () => { setUp(null); setDep(null); setDepId(null); setName(""); setRoot(""); setPublishing(false); };

  if (loading || !data) return <Loading rows={5} />;
  const pct = up ? Math.round((up.sent / Math.max(up.file.size, 1)) * 100) : 0;
  const stage = !dep ? 0 : dep.status === "queued" ? 1 : dep.status === "building" ? 2 : dep.status === "ready" ? 3 : -1;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Hosting Center" />

      {/* 1. Upload */}
      <Section n={1} title="Upload" icon={<UploadCloud className="size-4 text-accent" />}>
        <input ref={inputRef} type="file" accept=".zip,.html,.htm" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) start(f); e.target.value = ""; }} />
        <AnimatePresence mode="wait">
          {!up ? (
            <motion.button key="drop" type="button" initial={{ opacity: 0 }} animate={{ opacity: 1, scale: drag ? 1.02 : 1 }} exit={{ opacity: 0, scale: 0.98 }}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) start(f); }}
              onClick={() => inputRef.current?.click()}
              className={cx("group relative flex w-full flex-col items-center justify-center gap-4 overflow-hidden rounded-2xl border-2 border-dashed px-6 py-12 transition", drag ? "border-accent bg-accent/10" : "border-line hover:border-[var(--line-hi)]")}>
              <div className="pointer-events-none absolute inset-0 opacity-0 transition group-hover:opacity-100" style={{ background: "radial-gradient(400px 160px at 50% 40%, color-mix(in srgb, var(--accent) 18%, transparent), transparent)" }} />
              <motion.div animate={{ y: [0, -8, 0] }} transition={{ repeat: Infinity, duration: 2.6, ease: "easeInOut" }} className="icon-tile relative size-20" style={{ ["--c" as string]: "var(--pc)" }}><UploadCloud className="size-10" /></motion.div>
              <div className="relative text-lg font-bold">Drop ZIP or HTML</div>
              <div className="relative flex gap-2"><span className="chip">.zip</span><span className="chip">.html</span><span className="chip">≤ 50 MB</span></div>
            </motion.button>
          ) : (
            <motion.div key="file" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-line p-4" style={{ background: "color-mix(in srgb, var(--bg) 45%, transparent)" }}>
              <div className="flex items-center gap-3">
                <span className="icon-tile size-11" style={{ ["--c" as string]: up.state === "error" ? "#f43f5e" : "#8b5cf6" }}>{/\.zip$/i.test(up.file.name) ? <FileArchive className="size-5" /> : <FileCode2 className="size-5" />}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{up.file.name}</div>
                  <div className="text-xs text-muted">
                    {up.state === "uploading" && `${pct}% · ${formatBytes(up.sent)} / ${formatBytes(up.file.size)}`}
                    {up.state === "paused" && `Paused at ${pct}%`}
                    {up.state === "analyzing" && "Checking project…"}
                    {up.state === "ready" && <span className="text-ok">{up.analysis?.fileCount} files ready</span>}
                    {up.state === "error" && <span className="text-bad">{up.error}</span>}
                  </div>
                </div>
                {up.state === "uploading" && <button className="btn btn-sm" onClick={() => xhr.current?.abort()}>Pause</button>}
                {(up.state === "error" || up.state === "paused") && <button className="btn btn-sm" onClick={resume}><RotateCw className="size-3.5" />{up.state === "paused" ? "Resume" : "Retry"}</button>}
                {up.state === "ready" && <CheckCircle2 className="size-6 text-ok" />}
                {!publishing && <button className="btn btn-ghost btn-icon btn-sm" onClick={cancel} aria-label="Remove"><X className="size-4" /></button>}
              </div>
              {up.state !== "ready" && (
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--panel-hi)]">
                  <motion.div className="h-full rounded-full" animate={{ width: up.state === "analyzing" ? "100%" : `${pct}%` }} style={{ background: up.state === "error" ? "var(--bad)" : "linear-gradient(90deg, var(--accent), var(--accent-2))", boxShadow: "0 0 12px var(--accent)" }} />
                </div>
              )}
              {up.state === "ready" && (up.analysis?.candidates.length ?? 0) > 1 && (
                <select className="input mt-3" value={root} onChange={(e) => setRoot(e.target.value)}>
                  {up.analysis!.candidates.map((c) => <option key={c.path || "/"} value={c.path}>/{c.path} · {c.framework}</option>)}
                </select>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </Section>

      {/* 2. Name & Domain */}
      <Section n={2} title="Name & Domain" icon={<Globe className="size-4 text-accent2" />} delay={0.05}>
        <label className="label">Project name</label>
        <input className="input !h-12 text-base" value={name} onChange={(e) => setName(e.target.value)} placeholder="My Website" />
        <label className="label mt-4">Domain</label>
        {accounts.length === 0 ? (
          <Link href="/api-vault" className="flex items-center gap-3 rounded-2xl border border-dashed border-line p-4 text-sm text-muted transition hover:border-accent hover:text-fg"><KeyRound className="size-5 text-accent" />Connect a hosting API in API Vault</Link>
        ) : (
          <div className="relative">
            <button type="button" onClick={() => setPickDomain(!pickDomain)} className="flex w-full items-center gap-3 rounded-2xl border border-line p-3 text-left transition hover:border-[var(--line-hi)]" style={{ background: "color-mix(in srgb, var(--bg) 55%, transparent)" }}>
              {account && <BrandLogo id={account.provider} size={40} />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-sm font-bold text-accent2">{account ? domainFor(account.provider, slug) : "Choose a domain"}</div>
                <div className="truncate text-xs text-muted">{account ? `${providerMeta(account.provider)?.name} · ${account.name}` : ""}</div>
              </div>
              {account && account.status !== "connected" && <span className="chip text-warn">{account.status === "failed" ? "Key failed" : "Not tested"}</span>}
              <ChevronDown className={cx("size-4 text-muted transition", pickDomain && "rotate-180")} />
            </button>
            <AnimatePresence>
              {pickDomain && (
                <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} className="glass absolute inset-x-0 top-full z-20 mt-2 max-h-80 overflow-y-auto p-1.5">
                  {accounts.map((a) => (
                    <button key={a.id} type="button" onClick={() => { setAccountId(a.id); setPickDomain(false); }} className={cx("list-row w-full text-left", a.id === accountId && "!border-accent bg-accent/10")}>
                      <BrandLogo id={a.provider} size={34} />
                      <div className="min-w-0 flex-1"><div className="truncate font-mono text-sm">{domainFor(a.provider, slug)}</div><div className="truncate text-xs text-dim">{providerMeta(a.provider)?.name} · {a.name}</div></div>
                      <span className={cx("size-2 rounded-full", a.status === "connected" ? "bg-ok" : a.status === "failed" ? "bg-bad" : "bg-warn")} />
                      {a.id === accountId && <Check className="size-4 text-accent" />}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </Section>

      {/* 3. Expiration */}
      <Section n={3} title="Expiration" icon={<Clock className="size-4 text-warn" />} delay={0.1}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {EXPIRATION_PRESETS.map((p, i) => {
            const on = preset === p.id;
            return (
              <motion.button key={p.id} type="button" onClick={() => setPreset(p.id)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.03 }}
                whileHover={{ y: -2, scale: 1.03 }} whileTap={{ scale: 0.95 }}
                className={cx("relative overflow-hidden rounded-xl border px-2 py-3 text-sm font-bold transition-colors", on ? "border-transparent text-white" : "border-line text-muted hover:border-[var(--line-hi)] hover:text-fg")}
                style={on ? undefined : { background: "color-mix(in srgb, var(--panel-hi) 50%, transparent)" }}>
                {on && <motion.span layoutId="exp-pill" className="absolute inset-0 rounded-xl" transition={{ type: "spring", damping: 24, stiffness: 320 }}
                  style={{ background: "linear-gradient(130deg, var(--pc), var(--pc2))", boxShadow: "0 8px 24px -6px var(--pc), inset 0 1px 0 rgba(255,255,255,.3)" }} />}
                <span className="relative">{p.label}</span>
              </motion.button>
            );
          })}
        </div>
        <AnimatePresence>
          {preset === "custom" && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="grid grid-cols-3 gap-2 pt-3">
                {(["days", "hours", "minutes"] as const).map((k) => (
                  <div key={k} className="rounded-xl border border-line p-2 text-center" style={{ background: "color-mix(in srgb, var(--bg) 50%, transparent)" }}>
                    <input type="number" min={0} value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: Math.max(0, Number(e.target.value)) })} className="w-full bg-transparent text-center text-2xl font-black outline-none" />
                    <div className="text-[0.65rem] font-bold uppercase tracking-wider text-dim">{k}</div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm"><Clock className="size-4 text-dim" />{expiresAt ? <span>Expires <b>{expiresAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</b></span> : <span className="text-muted">Never expires</span>}</div>
          {expiresAt && (
            <div className="flex rounded-xl border border-line p-1">
              {ACTIONS.map((a) => (
                <button key={a.id} type="button" onClick={() => setAction(a.id)} className={cx("relative rounded-lg px-3 py-1.5 text-xs font-bold", action === a.id ? "text-white" : "text-muted")}>
                  {action === a.id && <motion.span layoutId="exp-act" className="absolute inset-0 rounded-lg" style={{ background: a.id === "delete" ? "linear-gradient(135deg,#f43f5e,#be185d)" : "linear-gradient(135deg, var(--pc), var(--pc2))" }} />}
                  <span className="relative">{a.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </Section>

      {/* Publish */}
      <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <Toggle checked={connect} onChange={setConnect} label={<span className="flex items-center gap-1.5 text-sm text-muted"><Link2 className="size-4" />Connect to SUMNEXORA</span>} />
          {connect && data.connections.length > 0 && (
            <select className="input !h-9 w-auto text-xs" value={connId} onChange={(e) => setConnId(e.target.value)}>
              <option value="">New connection</option>
              {data.connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
        <motion.button whileHover={{ scale: publishing ? 1 : 1.01 }} whileTap={{ scale: 0.98 }} className="btn btn-primary h-16 w-full !rounded-2xl text-lg"
          disabled={publishing || up?.state !== "ready" || !accountId || !name.trim()} onClick={publish}>
          {publishing ? <Loader2 className="size-6 animate-spin" /> : <Rocket className="size-6" />}{publishing ? "Publishing…" : "Publish / Deploy"}
        </motion.button>
      </motion.div>

      {/* Result */}
      <AnimatePresence>
        {dep && (
          <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={cx("glass p-5 sm:p-6", stage === 3 && "neon-ring")}>
            <div className="flex items-center justify-between gap-2">
              {["Queued", "Building", "Live"].map((l, i) => {
                const done = stage > i + 1 || stage === 3;
                const active = stage === i + 1 && stage !== 3;
                const failed = stage === -1 && i === 1;
                return (
                  <div key={l} className="flex flex-1 items-center gap-2">
                    <span className={cx("grid size-9 shrink-0 place-items-center rounded-full border-2 transition", done ? "border-ok bg-ok/15 text-ok" : failed ? "border-bad bg-bad/15 text-bad" : active ? "border-accent text-accent" : "border-line text-dim")}>
                      {done ? <Check className="size-4" /> : failed ? <XCircle className="size-4" /> : active ? <Spinner /> : i + 1}
                    </span>
                    <span className={cx("text-sm font-bold", done ? "text-ok" : failed ? "text-bad" : active ? "text-fg" : "text-dim")}>{failed ? "Failed" : l}</span>
                    {i < 2 && <span className={cx("h-0.5 flex-1 rounded-full", done ? "bg-ok" : "bg-[var(--panel-hi)]")} />}
                  </div>
                );
              })}
            </div>
            {dep.status === "ready" && dep.url && (
              <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="mt-5 rounded-2xl border border-ok/30 bg-ok/10 p-4">
                <a href={dep.url} target="_blank" rel="noreferrer" className="block truncate font-mono text-base font-bold text-ok underline-offset-4 hover:underline">{dep.url}</a>
                <div className="mt-3 flex flex-wrap gap-2"><CopyButton value={dep.url} label="Copy" /><a href={dep.url} target="_blank" rel="noreferrer" className="btn btn-sm"><ExternalLink className="size-3.5" />Open</a><button className="btn btn-sm btn-primary ml-auto" onClick={reset}>New upload</button></div>
              </motion.div>
            )}
            {dep.status === "failed" && <div className="mt-5 rounded-2xl border border-bad/30 bg-bad/10 p-4 text-sm leading-relaxed text-bad">{dep.error}</div>}
            <button className="mt-4 flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg" onClick={() => setShowLogs(!showLogs)}><ChevronDown className={cx("size-3.5 transition", showLogs && "rotate-180")} />Logs</button>
            <AnimatePresence>
              {showLogs && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="code mt-2 max-h-60 overflow-y-auto rounded-xl border border-line bg-black/40 p-3">
                    {dep.logs.map((l, i) => <div key={i} className={l.level === "error" ? "text-bad" : l.level === "warn" ? "text-warn" : "text-muted"}><span className="text-dim">{new Date(l.t).toLocaleTimeString()}</span> {l.msg}</div>)}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        )}
      </AnimatePresence>

      <Modal open={!!secrets} onClose={() => setSecrets(null)} title="Connection keys — save them now" size="md">
        {secrets && (
          <div className="space-y-3">
            {Object.entries({ "Project ID": secrets.projectId, "Public Key": secrets.publicKey, "Access Token": secrets.accessToken, "Private Key": secrets.privateKey }).map(([k, v]) => (
              <div key={k}><label className="label">{k}</label><div className="flex gap-2"><input readOnly className="input font-mono text-xs" value={v} /><CopyButton value={v} /></div></div>
            ))}
            <Link href="/connect" className="btn btn-primary w-full">Integration code</Link>
          </div>
        )}
      </Modal>
    </div>
  );
}
