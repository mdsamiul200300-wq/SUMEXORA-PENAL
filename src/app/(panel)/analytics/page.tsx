"use client";
import { useMemo, useState } from "react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, BarChart, Bar, PieChart, Pie, Cell, CartesianGrid, Legend } from "recharts";
import { BarChart3, Rocket, Server, HardDrive, KeyRound, Sparkles, TimerOff, FolderKanban } from "lucide-react";
import { getAnalytics } from "@/lib/client/system";
import { Card, PageHeader, useLoad, Loading, Empty, Tabs, fmtDate } from "@/components/ui";
import { providerMeta } from "@/lib/catalog";

const tip = { contentStyle: { background: "var(--panel-solid)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--text)" } };
const PALETTE = ["#8b5cf6", "#22d3ee", "#34d399", "#f59e0b", "#f87171", "#ec4899", "#818cf8", "#14b8a6"];
const axis = { tick: { fontSize: 11, fill: "var(--muted)" }, axisLine: false, tickLine: false };

function pivot(rows: { d: string; k: string; n: number }[]) {
  const keys = [...new Set(rows.map((r) => r.k))];
  const days = [...new Set(rows.map((r) => r.d))].sort();
  return { keys, data: days.map((d) => ({ d: d.slice(5), ...Object.fromEntries(keys.map((k) => [k, rows.find((r) => r.d === d && r.k === k)?.n ?? 0])) })) };
}

export default function Analytics() {
  const [range, setRange] = useState<"7" | "30" | "90" | "365">("30");
  const { data, loading } = useLoad(() => getAnalytics(Number(range)), [range]);
  const deps = useMemo(() => pivot(data?.deps ?? []), [data]);
  const acts = useMemo(() => pivot(data?.acts ?? []), [data]);
  const ai = useMemo(() => pivot(data?.ai ?? []), [data]);

  return (
    <div className="space-y-5">
      <PageHeader title="Analytics" actions={<Tabs tabs={[{ id: "7", label: "7D" }, { id: "30", label: "30D" }, { id: "90", label: "90D" }, { id: "365", label: "1Y" }]} value={range} onChange={setRange} />} />
      {loading || !data ? <Loading rows={6} /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[{ l: "Total Projects", v: data.totals.projects, i: FolderKanban }, { l: "Deployments in range", v: data.totals.deployments, i: Rocket }, { l: "AI commands in range", v: data.totals.ai, i: Sparkles }].map((s) => (
              <Card key={s.l}><div className="flex items-center gap-3"><div className="grid size-11 place-items-center rounded-xl bg-accent/15 text-accent"><s.i className="size-5" /></div><div><div className="text-2xl font-bold">{s.v}</div><div className="text-xs text-muted">{s.l}</div></div></div></Card>
            ))}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Deployment Activity" icon={<Rocket className="size-4" />}>
              {deps.data.length === 0 ? <Empty icon={<Rocket className="size-6" />} title="No deployments in range" /> : (
                <div className="h-64"><ResponsiveContainer><AreaChart data={deps.data}><defs>{deps.keys.map((k, i) => <linearGradient key={k} id={`g${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={PALETTE[i % 8]} stopOpacity={0.5} /><stop offset="1" stopColor={PALETTE[i % 8]} stopOpacity={0} /></linearGradient>)}</defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="d" {...axis} /><YAxis allowDecimals={false} {...axis} width={28} /><Tooltip {...tip} /><Legend wrapperStyle={{ fontSize: 11 }} />
                  {deps.keys.map((k, i) => <Area key={k} type="monotone" dataKey={k} stackId="1" stroke={PALETTE[i % 8]} fill={`url(#g${i})`} strokeWidth={2} animationDuration={900} />)}</AreaChart></ResponsiveContainer></div>
              )}
            </Card>
            <Card title="Platform Activity" icon={<BarChart3 className="size-4" />}>
              {acts.data.length === 0 ? <Empty icon={<BarChart3 className="size-6" />} title="No activity in range" /> : (
                <div className="h-64"><ResponsiveContainer><BarChart data={acts.data}><CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="d" {...axis} /><YAxis allowDecimals={false} {...axis} width={28} /><Tooltip {...tip} cursor={{ fill: "var(--panel-hi)" }} /><Legend wrapperStyle={{ fontSize: 11 }} />
                  {acts.keys.map((k, i) => <Bar key={k} dataKey={k} stackId="a" fill={PALETTE[i % 8]} radius={i === acts.keys.length - 1 ? [6, 6, 0, 0] : 0} animationDuration={900} />)}</BarChart></ResponsiveContainer></div>
              )}
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Provider Usage" icon={<Server className="size-4" />}>
              {data.provUsage.length === 0 ? <Empty icon={<Server className="size-6" />} title="No projects" /> : (
                <div className="h-56"><ResponsiveContainer><PieChart><Pie data={data.provUsage.map((p) => ({ ...p, name: providerMeta(p.provider)?.name ?? p.provider }))} dataKey="n" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3} stroke="none" animationDuration={900}>
                  {data.provUsage.map((p, i) => <Cell key={p.provider} fill={providerMeta(p.provider)?.color ?? PALETTE[i % 8]} />)}</Pie><Tooltip {...tip} /><Legend wrapperStyle={{ fontSize: 11 }} /></PieChart></ResponsiveContainer></div>
              )}
            </Card>
            <Card title="Storage Usage (MB)" icon={<HardDrive className="size-4" />}>
              {data.storage.length === 0 ? <Empty icon={<HardDrive className="size-6" />} title="No stored sources" /> : (
                <div className="h-56"><ResponsiveContainer><BarChart data={data.storage} layout="vertical"><XAxis type="number" {...axis} /><YAxis type="category" dataKey="name" width={90} {...axis} /><Tooltip {...tip} cursor={{ fill: "var(--panel-hi)" }} /><Bar dataKey="mb" fill="var(--accent-2)" radius={[0, 6, 6, 0]} animationDuration={900} /></BarChart></ResponsiveContainer></div>
              )}
            </Card>
            <Card title="Expiration Statistics" icon={<TimerOff className="size-4" />}>
              <div className="mb-3 flex flex-wrap gap-2">{data.exp.length === 0 ? <span className="text-sm text-dim">No expiration jobs</span> : data.exp.map((e) => <span key={e.status} className="chip">{e.status}: {e.n}</span>)}</div>
              <div className="label">Upcoming</div>
              {data.upcoming.length === 0 ? <div className="text-sm text-dim">None</div> : <ul className="space-y-1.5">{data.upcoming.map((u) => <li key={u.name} className="flex justify-between gap-2 text-sm"><span className="truncate">{u.name}</span><span className="shrink-0 text-xs text-muted">{fmtDate(u.expiresAt)}</span></li>)}</ul>}
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="API Usage" icon={<KeyRound className="size-4" />}>
              {data.accUsage.length === 0 ? <Empty icon={<KeyRound className="size-6" />} title="No APIs" /> : (
                <div className="h-60"><ResponsiveContainer><BarChart data={data.accUsage}><XAxis dataKey="name" {...axis} interval={0} angle={-15} height={50} /><YAxis allowDecimals={false} {...axis} width={28} /><Tooltip {...tip} cursor={{ fill: "var(--panel-hi)" }} />
                  <Bar dataKey="usage" radius={[6, 6, 0, 0]} animationDuration={900}>{data.accUsage.map((a, i) => <Cell key={a.name + i} fill={providerMeta(a.provider)?.color ?? PALETTE[i % 8]} />)}</Bar></BarChart></ResponsiveContainer></div>
              )}
            </Card>
            <Card title="AI Usage" icon={<Sparkles className="size-4" />}>
              {ai.data.length === 0 ? <Empty icon={<Sparkles className="size-6" />} title="No AI commands in range" /> : (
                <div className="h-60"><ResponsiveContainer><BarChart data={ai.data}><CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="d" {...axis} /><YAxis allowDecimals={false} {...axis} width={28} /><Tooltip {...tip} cursor={{ fill: "var(--panel-hi)" }} /><Legend wrapperStyle={{ fontSize: 11 }} />
                  {ai.keys.map((k, i) => <Bar key={k} dataKey={k} stackId="a" fill={PALETTE[(i + 2) % 8]} animationDuration={900} />)}</BarChart></ResponsiveContainer></div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
