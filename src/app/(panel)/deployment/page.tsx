"use client";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Rocket, Copy, Trash2, EyeOff, RefreshCw, Upload, ScrollText, ExternalLink, Flame, Clock, CalendarDays } from "lucide-react";
import { listDeployments, deploymentAction, deleteDeployment, getDeploymentDetails } from "@/lib/client/projects";
import { PageHeader, useLoad, useUI, StatusBadge, Empty, Loading, Modal, fmtDate, timeAgo, Spinner, cx } from "@/components/ui";
import { BrandLogo } from "@/components/brand-logo";
import { providerMeta } from "@/lib/catalog";

type Row = Extract<Awaited<ReturnType<typeof listDeployments>>, { ok: true }>["data"][number];
type Act = "unpublish" | "republish" | "redeploy" | "deleteProject" | "deleteDeployment";

export default function Deployment() {
  const { act, confirm, toast } = useUI();
  const { data, loading, reload } = useLoad(listDeployments);
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState<Row | null>(null);

  const run = async (r: Row, a: Act) => {
    const ask: Partial<Record<Act, [string, string, boolean]>> = {
      unpublish: [`Unpublish ${r.name}?`, "The site goes offline. Files are kept — you can republish anytime.", false],
      deleteDeployment: ["Delete this deployment?", "If it is live, the site goes offline. Source files are kept.", true],
      deleteProject: [`Delete ${r.name} entirely?`, "Removes the hosted site and all stored versions permanently.", true],
    };
    const q = ask[a];
    if (q && !(await confirm({ title: q[0], message: q[1], danger: q[2], confirmText: "Confirm" }))) return;
    setBusy(`${r.id}:${a}`);
    const res = a === "deleteDeployment" ? await act(deleteDeployment(r.deploymentId!)) : await act(deploymentAction(r.id, a));
    setBusy(null);
    if (res === null) return;
    if (typeof res === "string" && a === "deleteProject") toast("info", res);
    else toast("success", { unpublish: "Unpublished", republish: "Republishing…", redeploy: "Redeploying…", deleteProject: "Project deleted", deleteDeployment: "Deployment deleted" }[a]);
    reload();
    if (a === "redeploy" || a === "republish") setTimeout(reload, 6000);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Deployment" actions={<button className="btn" onClick={reload}><RefreshCw className="size-4" />Refresh</button>} />
      {loading || !data ? <Loading /> : data.length === 0 ? <div className="glass"><Empty icon={<Rocket className="size-6" />} title="No published projects yet" /></div> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <AnimatePresence initial={false}>
            {data.map((r, i) => {
              const caps = r.caps as string[];
              const running = ["queued", "building"].includes(r.deploymentStatus ?? "") || r.projectStatus === "deploying";
              const B = ({ a, icon: I, label, ok, danger }: { a: Act; icon: typeof Rocket; label: string; ok: boolean; danger?: boolean }) => (
                <button className={cx("btn btn-sm", danger && "text-bad hover:!border-bad")} disabled={!ok || running || !!busy} onClick={() => run(r, a)} title={!ok ? `Not available for ${providerMeta(r.provider ?? "")?.name ?? "this provider"} in the current state` : label}>
                  {busy === `${r.id}:${a}` ? <Spinner className="size-3.5" /> : <I className="size-3.5" />}{label}
                </button>
              );
              return (
                <motion.section key={r.id} layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ delay: i * 0.04 }} className="glass hoverable p-5">
                  <div className="flex items-start gap-3">
                    {r.provider && <BrandLogo id={r.provider} size={48} />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-lg font-bold">{r.name}</div>
                      <div className="truncate text-xs text-muted">{providerMeta(r.provider ?? "")?.name} · {r.account}</div>
                    </div>
                    <StatusBadge status={running ? "deploying" : r.projectStatus} />
                  </div>
                  {r.url ? (
                    <div className="mt-4 flex items-center gap-2 rounded-xl border border-line px-3 py-2" style={{ background: "color-mix(in srgb, var(--bg) 50%, transparent)" }}>
                      <a href={r.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-xs text-accent2 hover:underline">{r.url}</a>
                      <button className="text-dim hover:text-fg" title="Copy link" onClick={() => { navigator.clipboard.writeText(r.url!); toast("success", "Link copied"); }}><Copy className="size-4" /></button>
                      <a href={r.url} target="_blank" rel="noreferrer" className="text-dim hover:text-fg" title="Open"><ExternalLink className="size-4" /></a>
                    </div>
                  ) : <div className="mt-4 rounded-xl border border-dashed border-line px-3 py-2 text-xs text-dim">No public URL</div>}
                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
                    <span className="flex items-center gap-1.5"><CalendarDays className="size-3.5" />Deployed {timeAgo(r.deployedAt)}</span>
                    <span className="flex items-center gap-1.5"><Clock className="size-3.5" />{r.expiresAt ? `Expires ${fmtDate(r.expiresAt)}` : "No expiry"}</span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                    <B a="redeploy" icon={RefreshCw} label="Redeploy" ok={caps.includes("redeploy") && ["live", "failed"].includes(r.projectStatus)} />
                    <B a="republish" icon={Upload} label="Republish" ok={caps.includes("deploy") && ["unpublished", "expired", "archived", "failed"].includes(r.projectStatus)} />
                    <B a="unpublish" icon={EyeOff} label="Unpublish" ok={caps.includes("unpublish") && r.projectStatus === "live"} />
                    <button className="btn btn-sm" onClick={() => setDetails(r)}><ScrollText className="size-3.5" />Logs</button>
                    <B a="deleteDeployment" icon={Trash2} label="Delete deploy" ok={!!r.deploymentId} danger />
                    <B a="deleteProject" icon={Flame} label="Delete project" ok danger />
                  </div>
                </motion.section>
              );
            })}
          </AnimatePresence>
        </div>
      )}
      {details && <Details row={details} onClose={() => setDetails(null)} />}
    </div>
  );
}

function Details({ row, onClose }: { row: Row; onClose: () => void }) {
  const { data } = useLoad(() => getDeploymentDetails(row.id), [row.id]);
  const [sel, setSel] = useState(0);
  const d = data?.[sel];
  return (
    <Modal open onClose={onClose} title={`${row.name} · Deployment details`} size="lg">
      {!data ? <Loading /> : data.length === 0 ? <Empty icon={<Rocket className="size-6" />} title="No deployments" /> : (
        <div className="space-y-4">
          <select className="input" value={sel} onChange={(e) => setSel(Number(e.target.value))}>{data.map((x, i) => <option key={x.id} value={i}>{fmtDate(x.createdAt)} · {x.kind} · {x.status}</option>)}</select>
          {d && (
            <div className="grid gap-2 sm:grid-cols-2">
              {[["Status", d.status], ["Provider", providerMeta(d.provider)?.name], ["Deployment ID", d.providerDeploymentId ?? "—"], ["Site", d.providerSiteId ?? "—"], ["URL", d.url ?? "—"], ["Finished", fmtDate(d.finishedAt)]]
                .map(([k, v]) => <div key={k} className="min-w-0 rounded-xl border border-line p-3" style={{ background: "var(--panel-hi)" }}><div className="label !mb-1">{k}</div><div className="truncate font-mono text-xs">{v}</div></div>)}
            </div>
          )}
          {d?.error && <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad">{d.error}</div>}
          {d && <div className="code max-h-80 overflow-y-auto rounded-xl border border-line bg-black/40 p-4">{d.logs.length === 0 ? <span className="text-dim">No logs</span> : d.logs.map((l, i) => <div key={i} className={l.level === "error" ? "text-bad" : l.level === "warn" ? "text-warn" : "text-muted"}><span className="text-dim">{new Date(l.t).toLocaleTimeString()}</span> {l.msg}</div>)}</div>}
        </div>
      )}
    </Modal>
  );
}
