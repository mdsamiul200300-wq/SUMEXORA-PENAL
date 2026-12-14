"use client";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Monitor, Tablet, Smartphone, Maximize2, RefreshCw, ExternalLink, MonitorPlay, AlertTriangle, Search } from "lucide-react";
import { listPreviewProjects, checkFrameable } from "@/lib/client/projects";
import { Card, PageHeader, useLoad, StatusBadge, Empty, Loading, CopyButton, cx } from "@/components/ui";
import { providerMeta } from "@/lib/catalog";

const DEVICES = [{ id: "desktop", icon: Monitor, w: "100%", h: 720 }, { id: "tablet", icon: Tablet, w: 820, h: 1080 }, { id: "mobile", icon: Smartphone, w: 390, h: 800 }] as const;

export default function Preview() {
  const { data, loading } = useLoad(listPreviewProjects);
  const [sel, setSel] = useState<string | null>(null);
  const [device, setDevice] = useState<(typeof DEVICES)[number]["id"]>("desktop");
  const [key, setKey] = useState(0);
  const [q, setQ] = useState("");
  const [frame, setFrame] = useState<{ blocked: boolean; reason: string | null; status: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const p = data?.find((x) => x.id === sel);

  useEffect(() => { if (!sel && data?.length) setSel((data.find((d) => d.publicUrl) ?? data[0]).id); }, [data, sel]);
  useEffect(() => {
    setFrame(null);
    if (p?.publicUrl) checkFrameable(p.publicUrl).then((r) => setFrame(r.ok ? r.data : { blocked: false, reason: null, status: 0 }));
  }, [p?.publicUrl, key]);

  if (loading || !data) return <Loading />;
  const d = DEVICES.find((x) => x.id === device)!;

  return (
    <div className="space-y-5">
      <PageHeader title="Live Preview" />
      {data.length === 0 ? <Card><Empty icon={<MonitorPlay className="size-6" />} title="No projects to preview" /></Card> : (
        <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
          <Card className="h-fit">
            <div className="relative mb-3"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-dim" /><input className="input pl-9" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div className="max-h-[70vh] space-y-1.5 overflow-y-auto">
              {data.filter((x) => x.name.toLowerCase().includes(q.toLowerCase())).map((x) => (
                <button key={x.id} onClick={() => setSel(x.id)} className={cx("flex w-full items-center gap-3 rounded-xl border p-3 text-left transition", sel === x.id ? "border-accent bg-accent/10" : "border-transparent hover:bg-[var(--panel-hi)]")}>
                  <span className="size-2 shrink-0 rounded-full" style={{ background: providerMeta(x.provider ?? "")?.color ?? "var(--dim)" }} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{x.name}</span><span className="block truncate text-xs text-dim">{x.publicUrl ?? "not deployed"}</span></span>
                  <StatusBadge status={x.status} />
                </button>
              ))}
            </div>
          </Card>

          <Card>
            {!p?.publicUrl ? <Empty icon={<MonitorPlay className="size-6" />} title="This project has no deployed URL" /> : (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl border border-line p-1">{DEVICES.map((x) => (
                    <button key={x.id} onClick={() => setDevice(x.id)} className={cx("rounded-lg p-2 transition", device === x.id ? "bg-accent text-white" : "text-muted hover:text-fg")} title={x.id}><x.icon className="size-4" /></button>
                  ))}</div>
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-[var(--bg)]/50 px-3 py-2 font-mono text-xs"><span className="size-2 rounded-full bg-ok live-dot" /><span className="truncate">{p.publicUrl}</span></div>
                  <StatusBadge status={p.status} />
                  <button className="btn btn-sm btn-icon" title="Refresh" onClick={() => setKey(key + 1)}><RefreshCw className="size-4" /></button>
                  <button className="btn btn-sm btn-icon" title="Full screen" onClick={() => box.current?.requestFullscreen()}><Maximize2 className="size-4" /></button>
                  <CopyButton value={p.publicUrl} />
                  <a href={p.publicUrl} target="_blank" rel="noreferrer" className="btn btn-sm"><ExternalLink className="size-4" />Open</a>
                </div>
                {frame?.blocked && <div className="mb-3 flex items-center gap-2 rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn"><AlertTriangle className="size-4 shrink-0" />This site forbids embedding ({frame.reason}). Use “Open” to view it in a new tab.</div>}
                <div ref={box} className="flex justify-center overflow-auto rounded-2xl border border-line bg-black/30 p-3">
                  <motion.div layout transition={{ type: "spring", damping: 26, stiffness: 220 }} className="overflow-hidden rounded-xl border border-line bg-white shadow-2xl" style={{ width: d.w, maxWidth: "100%", height: d.h }}>
                    <iframe key={`${p.id}-${key}`} src={p.publicUrl} title={p.name} className="size-full" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer" />
                  </motion.div>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
