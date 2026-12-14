"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { motion, animate } from "framer-motion";
import { ResponsiveContainer, AreaChart, Area, XAxis, Tooltip, YAxis, CartesianGrid } from "recharts";
import {
  FolderKanban, Rocket, CloudUpload, Link2, TimerOff, HardDrive, Server, Zap, UploadCloud, KeyRound, Sparkles, DatabaseBackup, BarChart3,
  ExternalLink, Gauge, ShieldCheck, ArrowRight, Send, CheckCircle2, XCircle, Globe2, Plug, MonitorPlay, Activity, Settings, ArrowUpRight, Bot, Crown,
} from "lucide-react";
import { getDashboard } from "@/lib/client/projects";
import { StatusBadge, useLoad, formatBytes, timeAgo, Empty, cx } from "@/components/ui";
import { providerMeta } from "@/lib/catalog";

type D = Extract<Awaited<ReturnType<typeof getDashboard>>, { ok: true }>["data"];
const tip = { contentStyle: { background: "var(--panel-solid)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--text)" } };
const AI_CHIPS = ["Improve Design", "Add New Page", "Fix Bug", "Update Logo", "Make Responsive"];

function Counter({ value }: { value: number }) {
  const [v, setV] = useState(0);
  useEffect(() => { const c = animate(0, value, { duration: 1.2, ease: [0.22, 1, 0.36, 1], onUpdate: (x) => setV(Math.round(x)) }); return () => c.stop(); }, [value]);
  return <>{v}</>;
}

const PAIR: Record<string, string> = { "#38bdf8": "#6366f1", "#f472b6": "#f43f5e", "#a855f7": "#3b82f6", "#c084fc": "#ec4899", "#60a5fa": "#22d3ee", "#818cf8": "#22d3ee", "#4ade80": "#14b8a6", "#34d399": "#06b6d4", "#fbbf24": "#f97316" };
function Panel({ title, icon, color = "#a855f7", action, children, className, delay = 0 }: { title: string; icon: ReactNode; color?: string; action?: ReactNode; children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.section initial={{ opacity: 0, y: 46, scale: 0.94, rotateX: 8 }} whileInView={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.7, delay: delay * 0.4, ease: [0.22, 1, 0.36, 1] }} style={{ transformPerspective: 1000, ["--pc" as string]: color, ["--pc2" as string]: PAIR[color] ?? "#6366f1" }} className={cx("glass hoverable flex flex-col p-5", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-3 text-[0.98rem] font-bold"><span className="card-icon">{icon}</span>{title}</h2>
        {action}
      </div>
      {children}
    </motion.section>
  );
}
const ViewAll = ({ href }: { href: string }) => <Link href={href} className="btn btn-sm btn-neo">View All <ArrowRight className="size-3.5" /></Link>;

function StatCard({ label, value, icon: Icon, c, data, k, delta, i }: { label: string; value: number; icon: typeof Rocket; c: string; data: D["series"]; k: keyof D["series"][number]; delta: number; i: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 40, scale: 0.9 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, amount: 0.3 }} transition={{ delay: 0.08 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] }} className="stat-card p-4 sm:p-5" style={{ ["--c" as string]: c }}>
      <div className="relative z-10 flex flex-col items-start gap-3 sm:flex-row sm:gap-4">
        <motion.div whileHover={{ rotate: -8, scale: 1.08 }} className="icon-tile size-11 sm:size-14"><Icon className="size-5 sm:size-7" /></motion.div>
        <div>
          <div className="text-xs font-semibold sm:text-sm" style={{ color: `color-mix(in srgb, ${c} 55%, white)` }}>{label}</div>
          <div className="mt-0.5 text-3xl font-black tracking-tight sm:text-4xl"><Counter value={value} /></div>
        </div>
      </div>
      <div className="relative z-10 mt-2 flex items-center gap-1 text-xs font-bold" style={{ color: delta > 0 ? "#4ade80" : "var(--dim)" }}>
        <ArrowUpRight className={cx("size-3.5", delta === 0 && "opacity-50")} />+{delta} <span className="font-medium text-dim">/ 14d</span>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 opacity-90">
        <ResponsiveContainer>
          <AreaChart data={data} margin={{ top: 0, bottom: 0, left: 0, right: 0 }}>
            <defs><linearGradient id={`w${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c} stopOpacity={0.6} /><stop offset="1" stopColor={c} stopOpacity={0} /></linearGradient></defs>
            <YAxis hide domain={[0, (max: number) => Math.max(max * 1.2, 1)]} />
            <Area type="monotone" dataKey={k as string} stroke={c} strokeWidth={2.5} fill={`url(#w${i})`} animationDuration={1400} style={{ filter: `drop-shadow(0 0 6px ${c})` }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </motion.div>
  );
}

function Ring({ pct, size = 170, stroke = 14, children, colors = ["#22d3ee", "#34d399"] }: { pct: number; size?: number; stroke?: number; children: ReactNode; colors?: [string, string] }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const id = `rg${colors.join("").replace(/#/g, "")}`;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs><linearGradient id={id}><stop offset="0" stopColor={colors[0]} /><stop offset="1" stopColor={colors[1]} /></linearGradient></defs>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--panel-hi)" strokeWidth={stroke} fill="none" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} stroke={`url(#${id})`} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={c}
          initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - pct / 100) }} transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }} style={{ filter: `drop-shadow(0 0 8px ${colors[1]})` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}


export default function Dashboard() {
  const router = useRouter();
  const { data, loading } = useLoad(getDashboard);
  const [prompt, setPrompt] = useState("");

  if (loading || !data) {
    return (
      <div className="space-y-5">
        <div className="skeleton h-56" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-40" />)}</div>
        <div className="grid gap-5 lg:grid-cols-3"><div className="skeleton h-72 lg:col-span-2" /><div className="skeleton h-72" /></div>
      </div>
    );
  }

  const s = data.stats;
  const hosting = data.accounts.filter((a) => a.category === "hosting");
  const apiOk = data.accounts.filter((a) => a.status === "connected" && a.enabled).length;
  const health = data.accounts.length ? Math.round((apiOk / data.accounts.length) * 100) : 0;
  const ready = data.deploymentStatus.find((d) => d.status === "ready")?.n ?? 0;
  const failed = data.deploymentStatus.find((d) => d.status === "failed")?.n ?? 0;
  const successRate = ready + failed ? Math.round((ready / (ready + failed)) * 100) : 0;
  const connTotal = data.connectionStatus.reduce((a, b) => a + b.n, 0);
  const sec = data.security;
  const secScore = Math.round(((sec.failed24 < 10 ? 1 : 0) + (sec.admins ? sec.admins2fa / sec.admins : 0) + 1) / 3 * 100);
  const healthLabel = !data.accounts.length ? "No APIs yet" : health >= 90 ? "Excellent" : health >= 60 ? "Good" : "Needs attention";
  const ai = data.accounts.find((a) => a.category === "ai" && a.enabled);
  const livePreview = data.recent.find((p) => p.status === "live" && p.publicUrl);
  const activityTotal = data.series.reduce((a, r) => a + r.activity, 0);
  const bars = [
    { label: "Hosting", v: hosting.length ? Math.round((hosting.filter((h) => h.status === "connected").length / hosting.length) * 100) : 0, c: "#22d3ee", icon: Server },
    { label: "Deployments", v: successRate, c: "#e879f9", icon: Rocket },
    { label: "Projects live", v: s.total ? Math.round((s.active / s.total) * 100) : 0, c: "#38bdf8", icon: FolderKanban },
    { label: "Security", v: secScore, c: "#4ade80", icon: ShieldCheck },
    { label: "Connections", v: connTotal ? Math.round((s.connected / connTotal) * 100) : 0, c: "#2dd4bf", icon: Link2 },
  ];
  const quick = [
    { href: "/hosting", label: "Upload Project", icon: UploadCloud, c: "#22d3ee" }, { href: "/deployment", label: "Deploy", icon: Rocket, c: "#a855f7" },
    { href: "/connect", label: "Connect", icon: Link2, c: "#38bdf8" }, { href: "/backup", label: "Backup", icon: DatabaseBackup, c: "#60a5fa" },
    { href: "/analytics", label: "Analytics", icon: BarChart3, c: "#818cf8" }, { href: "/settings", label: "Settings", icon: Settings, c: "#c084fc" },
  ];
  const sendAi = (p: string) => router.push(`/live-update?prompt=${encodeURIComponent(p)}`);

  return (
    <div className="space-y-5">
      {/* HERO */}
      <motion.section initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className="glass neon-ring relative overflow-hidden">
        <motion.img src="/hero.jpg" alt="" initial={{ scale: 1.15 }} animate={{ scale: 1 }} transition={{ duration: 2.2, ease: "easeOut" }}
          className="absolute inset-y-0 right-0 h-full w-full object-cover sm:w-[68%]" style={{ maskImage: "linear-gradient(90deg, transparent, #000 38%)", WebkitMaskImage: "linear-gradient(90deg, transparent, #000 38%)" }} />
        <div className="absolute inset-0 sm:hidden" style={{ background: "linear-gradient(0deg, var(--panel-solid), transparent)" }} />
        <div className="grid-lines absolute inset-0 opacity-30" style={{ maskImage: "linear-gradient(90deg, #000, transparent 55%)", WebkitMaskImage: "linear-gradient(90deg, #000, transparent 55%)" }} />
        <div className="relative px-6 py-9 sm:px-10 sm:py-12">
          <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="inline-flex items-center gap-2 rounded-xl border px-3.5 py-1.5 text-sm font-semibold"
            style={{ borderColor: "#fbbf2466", background: "linear-gradient(90deg, #fbbf2422, transparent)", color: "#fde68a" }}>
            <motion.span animate={{ rotate: [0, 18, -8, 18, 0] }} transition={{ repeat: Infinity, duration: 2.4, repeatDelay: 2 }}>👋</motion.span> Welcome Back, {data.me.name}!
          </motion.div>
          <motion.h1 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4, duration: 0.7 }} className="mt-5 text-4xl font-black leading-[1.02] tracking-tight sm:text-6xl">
            <span className="text-white drop-shadow-[0_0_24px_rgba(168,85,247,.45)] light:text-fg">SUMNEXORA</span> <span className="accent-text">ADMIN PANEL</span>
          </motion.h1>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 }} className="mt-3 flex items-center gap-2 text-lg font-medium text-[#ddd6fe] sm:text-xl light:text-muted">
            <Crown className="size-5 text-warn" /> Ultimate Enterprise SaaS Platform
          </motion.p>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.75 }} className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold">
            {[["Create", "#e9d5ff"], ["Manage", "#e9d5ff"], ["Deploy", "#c084fc"], ["Control", "#a78bfa"]].map(([w, c]) => (
              <span key={w} className="flex items-center gap-2" style={{ color: c }}><span className="text-accent">✦</span>{w}</span>
            ))}
          </motion.div>
        </div>
      </motion.section>

      {/* STAT CARDS */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard i={0} label="Total Projects" value={s.total} icon={FolderKanban} c="#c026d3" data={data.series} k="projects" delta={data.deltas.projects} />
        <StatCard i={1} label="Active Projects" value={s.active} icon={Rocket} c="#2563eb" data={data.series} k="deployments" delta={data.deltas.deployments} />
        <StatCard i={2} label="Live Deployments" value={s.live} icon={CloudUpload} c="#16a34a" data={data.series} k="live" delta={data.deltas.live} />
        <StatCard i={3} label="Connected Projects" value={s.connected} icon={Link2} c="#ea580c" data={data.series} k="connections" delta={data.deltas.connections} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[{ l: "Expired Projects", v: String(s.expired), i: TimerOff, c: "#fb7185" }, { l: "Total Storage", v: formatBytes(s.storage), i: HardDrive, c: "#818cf8" }, { l: "Hosting Providers", v: String(s.providers), i: Server, c: "#22d3ee" }].map((m, i) => (
          <motion.div key={m.l} initial={{ opacity: 0, y: 24, scale: 0.92 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, amount: 0.4 }} transition={{ delay: i * 0.07 }} className="glass hoverable flex flex-col items-center gap-2 px-2 py-3 text-center sm:flex-row sm:gap-3 sm:px-4 sm:text-left" style={{ ["--pc" as string]: m.c, ["--pc2" as string]: "#6366f1" }}>
            <span className="icon-tile size-9 shrink-0" style={{ ["--c" as string]: m.c }}><m.i className="size-4" /></span>
            <div className="min-w-0"><div className="text-base font-extrabold leading-tight sm:text-lg">{m.v}</div><div className="text-[0.66rem] leading-tight text-muted sm:text-[0.7rem]">{m.l}</div></div>
          </motion.div>
        ))}
      </div>

      {/* SYSTEM OVERVIEW */}
      <div>
        <Panel title="System Overview" icon={<Gauge className="size-5" />} color="#38bdf8" delay={0.15}>
          <div className="grid items-center gap-6 md:grid-cols-[190px_1fr] lg:grid-cols-[210px_1fr_240px]">
            <div className="flex flex-col items-center gap-2">
              <Ring pct={health}><div><div className="text-4xl font-black">{data.accounts.length ? health : "—"}<span className="text-xl">%</span></div><div className="text-xs text-muted">API Health</div></div></Ring>
              <div className="flex items-center gap-1.5 text-sm font-bold" style={{ color: health >= 90 ? "#4ade80" : health >= 60 ? "#fbbf24" : "var(--muted)" }}><span className="size-2 rounded-full bg-current live-dot" />{healthLabel}</div>
            </div>
            <div className="space-y-3.5 rounded-2xl border border-line p-4" style={{ background: "color-mix(in srgb, var(--bg) 40%, transparent)" }}>
              {bars.map((b, i) => (
                <div key={b.label} className="flex items-center gap-3">
                  <b.icon className="size-4 shrink-0" style={{ color: b.c, filter: `drop-shadow(0 0 5px ${b.c})` }} />
                  <div className="flex-1">
                    <div className="mb-1 flex justify-between text-[0.8rem]"><span style={{ color: b.c }} className="font-semibold">{b.label}</span><span className="font-bold">{b.v}%</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--panel-hi)]"><motion.div initial={{ width: 0 }} animate={{ width: `${b.v}%` }} transition={{ duration: 1.2, delay: 0.3 + i * 0.1, ease: [0.22, 1, 0.36, 1] }} className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${b.c}, color-mix(in srgb, ${b.c} 60%, white))`, boxShadow: `0 0 10px ${b.c}` }} /></div>
                  </div>
                </div>
              ))}
            </div>
            <div className="relative mx-auto hidden w-full max-w-[240px] lg:block"><div className="absolute inset-6 rounded-full bg-accent opacity-30 blur-3xl" /><img src="/globe.png" alt="" className="float relative w-full rounded-full" style={{ maskImage: "radial-gradient(circle, #000 55%, transparent 72%)", WebkitMaskImage: "radial-gradient(circle, #000 55%, transparent 72%)" }} /></div>
          </div>
        </Panel>

      </div>

      {/* AI COMMAND CENTER + LIVE PREVIEW */}
      <div className="grid gap-5 xl:grid-cols-3">
        <motion.section initial={{ opacity: 0, y: 50, scale: 0.95 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} style={{ ["--pc" as string]: "#c084fc", ["--pc2" as string]: "#ec4899" }} className="glass neon-ring relative overflow-hidden xl:col-span-2">
          <div className="absolute inset-0" style={{ background: "radial-gradient(600px 300px at 80% 0%, color-mix(in srgb, var(--accent) 30%, transparent), transparent), radial-gradient(500px 260px at 100% 100%, color-mix(in srgb, var(--accent-3) 25%, transparent), transparent)" }} />
          <div className="relative grid md:grid-cols-[250px_1fr]">
            <div className="relative hidden h-full min-h-[240px] md:block">
              <img src="/ai-assistant.png" alt="" className="absolute inset-0 size-full object-cover" style={{ maskImage: "linear-gradient(90deg, #000 60%, transparent)", WebkitMaskImage: "linear-gradient(90deg, #000 60%, transparent)" }} />
            </div>
            <div className="p-6">
              <div className="flex flex-wrap items-center gap-3">
                <span className="icon-tile size-11" style={{ ["--c" as string]: "#a855f7" }}><Sparkles className="size-5" /></span>
                <h2 className="text-2xl font-extrabold">AI Command Center</h2>
                <span className="chip ml-auto !py-1"><Bot className="size-3.5 text-accent2" />{ai ? `Powered by ${providerMeta(ai.provider)?.name ?? ai.name}` : "No AI provider"}</span>
              </div>
              <p className="mt-2 text-sm text-muted">Control and edit your projects with simple commands</p>
              <form onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) sendAi(prompt); }} className="mt-5 flex items-center gap-2 rounded-full border p-1.5 pl-5 transition focus-within:shadow-[0_0_30px_-8px_var(--accent)]" style={{ borderColor: "color-mix(in srgb, var(--accent) 50%, transparent)", background: "color-mix(in srgb, var(--bg) 70%, transparent)" }}>
                <Sparkles className="size-4 shrink-0 text-accent" />
                <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder='Try: "Change my homepage design to dark theme…"' className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" />
                <motion.button whileHover={{ scale: 1.08, rotate: -8 }} whileTap={{ scale: 0.92 }} className="grid size-11 shrink-0 place-items-center rounded-full text-white" style={{ background: "linear-gradient(135deg, var(--pc), var(--pc2))", boxShadow: "0 0 24px -4px var(--accent)" }}><Send className="size-[18px]" /></motion.button>
              </form>
              <div className="mt-4 flex flex-wrap gap-2">
                {AI_CHIPS.map((c, i) => <motion.button key={c} initial={{ opacity: 0, y: 14, scale: 0.9 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true }} transition={{ delay: 0.1 + i * 0.06 }} onClick={() => sendAi(c)} className="btn btn-sm btn-neo">{c}</motion.button>)}
              </div>
            </div>
          </div>
        </motion.section>

        <Panel title="Live Preview" icon={<MonitorPlay className="size-5" />} color="#34d399" delay={0.3} action={livePreview ? <span className="chip text-ok"><span className="size-1.5 rounded-full bg-ok live-dot" />Online</span> : <span className="chip text-dim">Offline</span>}>
          {livePreview ? (
            <div className="flex flex-1 flex-col">
              <div className="overflow-hidden rounded-2xl border border-line">
                <div className="flex items-center gap-1.5 border-b border-line px-3 py-2" style={{ background: "var(--panel-hi)" }}><span className="size-2 rounded-full bg-[#fb7185]" /><span className="size-2 rounded-full bg-[#fbbf24]" /><span className="size-2 rounded-full bg-[#34d399]" /><span className="ml-2 truncate font-mono text-[0.65rem] text-dim">{livePreview.publicUrl}</span></div>
                <div className="relative h-40 overflow-hidden bg-white">
                  <iframe src={livePreview.publicUrl!} title="preview" className="pointer-events-none absolute left-0 top-0 origin-top-left" style={{ width: "400%", height: "400%", transform: "scale(.25)" }} sandbox="allow-scripts allow-same-origin" />
                </div>
              </div>
              <div className="mt-3 text-center text-sm font-semibold">{livePreview.name}</div>
              <Link href="/preview" className="btn btn-neo mx-auto mt-3">Open Preview <ArrowRight className="size-4" /></Link>
            </div>
          ) : <Empty icon={<MonitorPlay className="size-6" />} title="No live project yet" action={<Link href="/hosting" className="btn btn-sm btn-neo">Deploy a project</Link>} />}
        </Panel>
      </div>

      {/* PROJECTS / DEPLOYMENTS / HOSTING / QUICK ACTIONS */}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <Panel title="Projects Overview" icon={<FolderKanban className="size-5" />} color="#f472b6" action={<ViewAll href="/projects" />} delay={0.35}>
          {data.recent.length === 0 ? <Empty icon={<FolderKanban className="size-6" />} title="No projects yet" /> : (
            <ul className="-mx-2 space-y-0.5">{data.recent.slice(0, 5).map((p) => {
              const m = providerMeta(p.provider ?? "");
              return (
                <li key={p.id} className="list-row">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg text-[0.65rem] font-black text-white" style={{ background: `linear-gradient(135deg, ${m?.color ?? "#8b5cf6"}, color-mix(in srgb, ${m?.color ?? "#8b5cf6"} 40%, black))` }}>{p.name.slice(0, 2).toUpperCase()}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                  <StatusBadge status={p.status} />
                  {p.publicUrl && <a href={p.publicUrl} target="_blank" rel="noreferrer" className="text-dim hover:text-accent"><ExternalLink className="size-4" /></a>}
                </li>
              );
            })}</ul>
          )}
        </Panel>

        <Panel title="Deployment Activity" icon={<Rocket className="size-5" />} color="#a855f7" action={<ViewAll href="/deployment" />} delay={0.4}>
          {data.recentDeps.length === 0 ? <Empty icon={<Rocket className="size-6" />} title="No deployments yet" /> : (
            <ol className="relative ml-2 space-y-4 border-l border-dashed border-line pl-5">
              {data.recentDeps.map((d, i) => {
                const c = d.status === "ready" ? "#34d399" : d.status === "failed" ? "#fb7185" : "#a855f7";
                return (
                  <motion.li key={d.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.45 + i * 0.07 }} className="relative">
                    <span className="absolute -left-[31px] top-0 grid size-5 place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${c} 25%, var(--panel-solid))`, border: `1.5px solid ${c}`, boxShadow: `0 0 10px ${c}` }}>
                      {d.status === "ready" ? <CheckCircle2 className="size-3" style={{ color: c }} /> : d.status === "failed" ? <XCircle className="size-3" style={{ color: c }} /> : <Rocket className="size-3" style={{ color: c }} />}
                    </span>
                    <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="text-sm font-semibold capitalize">{d.kind} {d.status === "ready" ? "live" : d.status}</div><div className="truncate text-xs" style={{ color: "#a78bfa" }}>{d.name}</div></div><span className="shrink-0 text-[0.7rem] text-dim">{timeAgo(d.createdAt)}</span></div>
                  </motion.li>
                );
              })}
            </ol>
          )}
        </Panel>

        <Panel title="Hosting Usage" icon={<HardDrive className="size-5" />} color="#c084fc" delay={0.45}>
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <Ring pct={successRate} size={150} stroke={12} colors={["#a855f7", "#22d3ee"]}>
              <div><div className="text-3xl font-black">{ready + failed ? `${successRate}%` : "—"}</div><div className="text-[0.7rem] text-muted">Deploy success</div></div>
            </Ring>
            <div className="grid w-full grid-cols-2 gap-2 text-center text-xs">
              <div className="rounded-xl border border-line p-2"><div className="font-bold">{formatBytes(s.storage)}</div><div className="text-dim">Sources</div></div>
              <div className="rounded-xl border border-line p-2"><div className="font-bold">{formatBytes(s.backupStorage)}</div><div className="text-dim">Backups</div></div>
            </div>
          </div>
        </Panel>

        <Panel title="Quick Actions" icon={<Zap className="size-5" />} color="#60a5fa" delay={0.5}>
          <div className="grid grid-cols-3 gap-2.5">
            {quick.map((q, i) => (
              <motion.div key={q.href} initial={{ opacity: 0, y: 24, rotateX: 40, scale: 0.85 }} whileInView={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }} viewport={{ once: true, amount: 0.3 }} transition={{ delay: i * 0.07, type: "spring", damping: 14 }} style={{ transformPerspective: 600 }}>
                <Link href={q.href} className="tile-3d tile-neo group flex flex-col items-center gap-2 p-3 text-center text-[0.7rem] font-bold">
                  <q.icon className="tile-icon size-7" style={{ color: q.c, filter: `drop-shadow(0 0 8px ${q.c})` }} />{q.label}
                </Link>
              </motion.div>
            ))}
          </div>
        </Panel>
      </div>

      {/* ANALYTICS / SECURITY / INTEGRATIONS / PROMO */}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <Panel title="Global Analytics" icon={<BarChart3 className="size-5" />} color="#818cf8" delay={0.55} action={<span className="chip text-ok"><ArrowUpRight className="size-3" />{activityTotal} events</span>}>
          <div className="h-40">
            <ResponsiveContainer>
              <AreaChart data={data.series} margin={{ left: -24, right: 4, top: 6 }}>
                <defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a855f7" stopOpacity={0.55} /><stop offset="1" stopColor="#22d3ee" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="d" tick={{ fontSize: 9, fill: "var(--dim)" }} axisLine={false} tickLine={false} interval={3} />
                <YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "var(--dim)" }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} />
                <Area type="monotone" dataKey="activity" stroke="#c084fc" strokeWidth={2.5} fill="url(#ga)" animationDuration={1500} style={{ filter: "drop-shadow(0 0 6px #a855f7)" }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Security Center" icon={<ShieldCheck className="size-5" />} color="#4ade80" delay={0.6}>
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <motion.div animate={{ scale: [1, 1.06, 1] }} transition={{ repeat: Infinity, duration: 3 }} className="relative">
              <div className="absolute inset-0 rounded-full blur-2xl" style={{ background: secScore >= 70 ? "#22c55e" : "#f59e0b", opacity: 0.45 }} />
              <ShieldCheck className="relative size-16" style={{ color: secScore >= 70 ? "#4ade80" : "#fbbf24", filter: "drop-shadow(0 0 12px currentColor)" }} />
            </motion.div>
            <div className="text-sm font-bold" style={{ color: secScore >= 70 ? "#4ade80" : "#fbbf24" }}>{secScore >= 70 ? "Your system is secure" : "Improve your security"}</div>
            <div className="text-xs text-dim">{sec.failed24} failed logins (24h) · 2FA {sec.admins2fa}/{sec.admins}</div>
            <Link href="/security" className="btn btn-sm btn-neo mt-1">View Details <ArrowRight className="size-3.5" /></Link>
          </div>
        </Panel>

        <Panel title="Integrations" icon={<Plug className="size-5" />} color="#38bdf8" action={<ViewAll href="/api-vault" />} delay={0.65}>
          {data.accounts.length === 0 ? <Empty icon={<KeyRound className="size-6" />} title="No integrations yet" action={<Link href="/api-vault" className="btn btn-sm btn-neo">Add API</Link>} /> : (
            <div className="flex flex-1 flex-col justify-between gap-3">
              <div className="grid grid-cols-4 gap-2">
                {data.accounts.slice(0, 8).map((a) => {
                  const m = providerMeta(a.provider);
                  return (
                    <div key={a.id} title={a.name} className="flex flex-col items-center gap-1 rounded-xl border border-line p-2" style={{ background: "color-mix(in srgb, var(--panel-hi) 60%, transparent)" }}>
                      <span className="grid size-8 place-items-center rounded-lg text-[0.62rem] font-black" style={{ color: m?.color, background: `color-mix(in srgb, ${m?.color ?? "#94a3b8"} 16%, transparent)` }}>{(m?.name ?? a.provider).slice(0, 2)}</span>
                      <span className="w-full truncate text-center text-[0.6rem] text-muted">{m?.name.split(" ")[0] ?? a.provider}</span>
                    </div>
                  );
                })}
              </div>
              <div className="mx-auto"><span className="chip !px-4 !py-1.5 text-ok" style={{ borderColor: "#34d39955" }}><span className="size-1.5 rounded-full bg-ok live-dot" />{apiOk} Connected</span></div>
            </div>
          )}
        </Panel>

        <motion.section initial={{ opacity: 0, y: 50, scale: 0.95 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} style={{ ["--pc" as string]: "#a855f7", ["--pc2" as string]: "#22d3ee" }} className="glass neon-ring group relative min-h-[240px] overflow-hidden">
          <img src="/promo.jpg" alt="" className="absolute inset-0 size-full object-cover transition duration-[1.5s] group-hover:scale-110" />
          <div className="absolute inset-0" style={{ background: "linear-gradient(0deg, rgba(6,4,24,.95) 20%, rgba(6,4,24,.25))" }} />
          <div className="relative flex h-full flex-col items-center justify-end p-6 text-center">
            <img src="/logo.svg" alt="" className="float size-14 rounded-2xl" />
            <div className="mt-3 text-xl font-black tracking-[0.12em] text-white">SUMNEXORA PANEL</div>
            <div className="text-sm text-[#ddd6fe]">Build. Deploy. Grow.</div>
            <Link href="/analytics" className="btn btn-neo mt-4">Explore More <ArrowRight className="size-4" /></Link>
          </div>
        </motion.section>
      </div>
    </div>
  );
}
