"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Clock, Trash2, FolderKanban, Search, Settings2, Users, Ban, Link2, Server, Rocket, Bell, Activity, LayoutGrid, ExternalLink, Download, ShieldOff } from "lucide-react";
import { deploymentAction, listProjects, getProject, banUser, unbanUser, updateProjectSettings, sendProjectNotification, sendProjectCommand } from "@/lib/client/projects";
import { Card, PageHeader, useLoad, useUI, StatusBadge, Empty, Loading, Pager, Modal, Tabs, Field, fmtDate, timeAgo, formatBytes, CopyButton, Spinner } from "@/components/ui";
import { providerMeta, EXPIRATION_PRESETS } from "@/lib/catalog";
import { downloadFile } from "@/lib/rpc-client";
import { FileManager } from "@/components/file-manager";
import { BrandLogo } from "@/components/brand-logo";

function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
function remaining(exp: string | Date | null, now: number) {
  if (!exp) return { label: "No limit", tone: "#a78bfa", pct: 100 };
  const ms = new Date(exp).getTime() - now;
  if (ms <= 0) return { label: "Expired", tone: "#fb7185", pct: 0 };
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000);
  const label = d > 0 ? `${d}d ${h}h left` : h > 0 ? `${h}h ${m}m left` : `${m}m left`;
  return { label, tone: ms < 86400000 ? "#fbbf24" : "#34d399", pct: 0 };
}

export default function Projects() {
  const { act, confirm, toast } = useUI();
  const now = useNow();
  const [q, setQ] = useState({ search: "", status: "all", sort: "updated", page: 1 });
  const { data, loading, reload } = useLoad(() => listProjects(q), [q]);
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const del = async (id: string, name: string) => {
    if (!(await confirm({ title: `Delete ${name}?`, message: "The project, its hosted site and all stored versions are removed permanently.", danger: true, confirmText: "Delete project" }))) return;
    setDeleting(id);
    const r = await act(deploymentAction(id, "deleteProject"));
    setDeleting(null);
    if (r !== null) { if (typeof r === "string") toast("info", r); else toast("success", `${name} deleted`); reload(); }
  };
  return (
    <div className="space-y-5">
      <PageHeader title="Projects" actions={<Link href="/hosting" className="btn btn-primary"><Rocket className="size-4" />New project</Link>} />
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <div className="relative"><Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-dim" /><input className="input !h-11 pl-10" placeholder="Search projects" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value, page: 1 })} /></div>
        <select className="input !h-11 sm:w-40" value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })}>
          {["all", "live", "deploying", "failed", "unpublished", "expired", "archived", "draft"].map((s) => <option key={s} value={s}>{s === "all" ? "All statuses" : s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
        <select className="input !h-11 sm:w-44" value={q.sort} onChange={(e) => setQ({ ...q, sort: e.target.value })}>
          <option value="updated">Recently updated</option><option value="oldest">Oldest</option><option value="name">Name</option><option value="status">Status</option>
        </select>
      </div>
      {loading || !data ? <Loading /> : data.rows.length === 0 ? <div className="glass"><Empty icon={<FolderKanban className="size-6" />} title="No projects yet" action={<Link href="/hosting" className="btn btn-primary btn-sm">Publish your first project</Link>} /></div> : (
        <>
          <div className="grid gap-3">
            <AnimatePresence initial={false}>
              {data.rows.map((p, i) => {
                const r = remaining(p.expiresAt, now);
                return (
                  <motion.div key={p.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 40 }} transition={{ delay: i * 0.03 }}
                    className="glass hoverable flex flex-wrap items-center gap-3 p-4 sm:flex-nowrap">
                    {p.provider ? <BrandLogo id={p.provider} size={46} /> : <span className="icon-tile size-[46px]" style={{ ["--c" as string]: "#8b5cf6" }}><FolderKanban className="size-5" /></span>}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><span className="truncate text-base font-bold">{p.name}</span>{p.connection === "connected" && <Link2 className="size-3.5 shrink-0 text-ok" />}</div>
                      {p.publicUrl ? <a href={p.publicUrl} target="_blank" rel="noreferrer" className="block truncate font-mono text-xs text-accent2 hover:underline">{p.publicUrl.replace(/^https?:\/\//, "")}</a> : <div className="text-xs text-dim">Not published</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={p.status} />
                      <span className="chip !py-1 font-bold" style={{ color: r.tone, borderColor: `color-mix(in srgb, ${r.tone} 40%, transparent)` }}><Clock className="size-3" />{r.label}</span>
                    </div>
                    <div className="ml-auto flex items-center gap-1.5">
                      {p.publicUrl && <a href={p.publicUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-icon" title="Open site"><ExternalLink className="size-4" /></a>}
                      <button className="btn btn-sm" onClick={() => setOpen(p.id)}><Settings2 className="size-3.5" />Manage</button>
                      <button className="btn btn-sm btn-icon text-bad hover:!border-bad" title="Delete project" disabled={deleting === p.id} onClick={() => del(p.id, p.name)}>{deleting === p.id ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}</button>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
          <Pager page={data.page} total={data.total} size={12} onPage={(page) => setQ({ ...q, page })} />
        </>
      )}
      {open && <ManagePanel id={open} onClose={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

type Tab = "overview" | "files" | "users" | "bans" | "settings" | "connection" | "hosting" | "deployments" | "notifications" | "activity";

function ManagePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { act } = useUI();
  const { data, reload } = useLoad(() => getProject(id), [id]);
  const [tab, setTab] = useState<Tab>("overview");
  const [ban, setBan] = useState({ externalUserId: "", ip: "", type: "permanent" as "permanent" | "temporary", duration: 60, unit: 60, reason: "" });
  const [note, setNote] = useState({ title: "", message: "", priority: "normal", target: "all" as "all" | "selected" | "user", userIds: [] as string[] });
  const [cmd, setCmd] = useState({ command: "", args: "" });
  const [settings, setSettings] = useState<{ name: string; expiration: string; days: number; hours: number; minutes: number; expirationAction: string; settingsJson: string; providerAccountId: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!data) return <Modal open onClose={onClose} title="Loading…" size="xl"><Loading /></Modal>;
  const { project: p, connection: c } = data;
  const s = settings ?? { name: p.name, expiration: "keep", days: 0, hours: 0, minutes: 0, expirationAction: p.expirationAction, settingsJson: JSON.stringify(p.settings, null, 2), providerAccountId: p.providerAccountId ?? "" };
  const needConn = <Empty icon={<Link2 className="size-6" />} title="This project is not connected. Connect it to collect users, enforce bans and send notifications." action={<Link href="/connect" className="btn btn-sm btn-primary">Connect Project</Link>} />;
  const run = async <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, msg: string) => { setBusy(true); const r = await act(fn(), msg); setBusy(false); if (r !== null) reload(); return r; };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" }, { id: "files", label: "Source Files" }, { id: "users", label: "Users", count: data.users.length }, { id: "bans", label: "Ban / Unban", count: data.bans.filter((b) => b.active).length },
    { id: "settings", label: "Settings" }, { id: "connection", label: "Connection" }, { id: "hosting", label: "Hosting" }, { id: "deployments", label: "Deployments", count: data.deployments.length },
    { id: "notifications", label: "Notifications" }, { id: "activity", label: "Activity" },
  ];

  return (
    <Modal open onClose={onClose} size="xl" title={<span className="flex items-center gap-3">{p.name}<StatusBadge status={p.status} /></span>}>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="mt-5">
        {tab === "overview" && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Status", <StatusBadge key="s" status={p.status} />], ["Provider", providerMeta(p.provider ?? "")?.name ?? "—"], ["Public URL", p.publicUrl ? <a key="u" href={p.publicUrl} target="_blank" rel="noreferrer" className="truncate text-accent2 underline">{p.publicUrl}</a> : "—"],
              ["Framework", p.framework ?? "—"], ["Published", fmtDate(p.publishedAt)], ["Expires", p.expiresAt ? `${fmtDate(p.expiresAt)} (${p.expirationAction})` : "No limit"],
              ["Storage", formatBytes(p.storageBytes)], ["Versions", data.versions.length], ["Users", data.users.length], ["Active bans", data.bans.filter((b) => b.active).length],
              ["Connection", c ? <StatusBadge key="c" status={c.status} /> : "Not connected"], ["Last activity", timeAgo(c?.lastActiveAt)],
            ].map(([k, v]) => <div key={String(k)} className="min-w-0 rounded-xl border border-line bg-[var(--panel-hi)] p-3"><div className="label !mb-1">{k}</div><div className="truncate text-sm font-medium">{v}</div></div>)}
          </div>
        )}

        {tab === "files" && (p.activeVersionId ? <FileManager projectId={p.id} onSaved={reload} /> : <Empty icon={<FolderKanban className="size-6" />} title="No source version stored for this project" />)}

        {tab === "users" && (!c ? needConn : data.users.length === 0 ? <Empty icon={<Users className="size-6" />} title="No users synced yet. Call syncUsers() or Sumnexora.identify() from the project." /> : (
          <div className="overflow-x-auto"><table className="table"><thead><tr><th>User ID</th><th>Username</th><th>Email</th><th>IP Address</th><th>Registered</th><th>Last activity</th><th>Status</th><th /></tr></thead>
            <tbody>{data.users.map((u) => (
              <tr key={u.id}><td className="font-mono text-xs">{u.externalId}</td><td>{u.username ?? "—"}</td><td className="text-muted">{u.email ?? "—"}</td><td className="font-mono text-xs">{u.ip ?? "—"}</td><td className="text-xs">{fmtDate(u.registeredAt)}</td><td className="text-xs">{timeAgo(u.lastActivityAt)}</td>
                <td><StatusBadge status={u.status} /></td>
                <td><button className="btn btn-sm" onClick={() => { setBan({ ...ban, externalUserId: u.externalId, ip: u.ip ?? "" }); setTab("bans"); }}><Ban className="size-3.5" />Ban</button></td></tr>
            ))}</tbody></table></div>
        ))}

        {tab === "bans" && (!c ? needConn : (
          <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
            <div className="space-y-3 rounded-xl border border-line p-4">
              <Field label="User ID restriction"><input className="input" value={ban.externalUserId} onChange={(e) => setBan({ ...ban, externalUserId: e.target.value })} /></Field>
              <Field label="IP restriction"><input className="input font-mono" value={ban.ip} onChange={(e) => setBan({ ...ban, ip: e.target.value })} /></Field>
              <Field label="Type"><select className="input" value={ban.type} onChange={(e) => setBan({ ...ban, type: e.target.value as "permanent" | "temporary" })}><option value="permanent">Permanent ban</option><option value="temporary">Temporary ban</option></select></Field>
              {ban.type === "temporary" && <div className="grid grid-cols-2 gap-2"><Field label="Duration"><input type="number" min={1} className="input" value={ban.duration} onChange={(e) => setBan({ ...ban, duration: Number(e.target.value) })} /></Field>
                <Field label="Unit"><select className="input" value={ban.unit} onChange={(e) => setBan({ ...ban, unit: Number(e.target.value) })}><option value={1}>Minutes</option><option value={60}>Hours</option><option value={1440}>Days</option></select></Field></div>}
              <Field label="Reason"><input className="input" value={ban.reason} onChange={(e) => setBan({ ...ban, reason: e.target.value })} /></Field>
              <button className="btn btn-danger w-full" disabled={busy} onClick={() => run(() => banUser({ connectionId: c.id, externalUserId: ban.externalUserId, ip: ban.ip, type: ban.type, durationMinutes: ban.duration * ban.unit, reason: ban.reason }), "Ban issued — enforced by project backend")}>{busy ? <Spinner /> : <Ban className="size-4" />}Apply ban</button>
            </div>
            <div className="overflow-x-auto"><div className="label">Ban history</div>
              {data.bans.length === 0 ? <Empty icon={<ShieldOff className="size-6" />} title="No bans" /> : (
                <table className="table"><thead><tr><th>Target</th><th>Type</th><th>Reason</th><th>Expires</th><th>Status</th><th /></tr></thead><tbody>{data.bans.map((b) => (
                  <tr key={b.id}><td className="font-mono text-xs">{b.externalUserId ?? ""}{b.ip ? ` ${b.ip}` : ""}</td><td>{b.type}</td><td className="text-muted">{b.reason}</td><td className="text-xs">{b.expiresAt ? fmtDate(b.expiresAt) : "Never"}</td>
                    <td><StatusBadge status={b.active ? "banned" : "done"} label={b.active ? "Active" : `Lifted${b.liftedBy ? ` · ${b.liftedBy}` : ""}`} /></td>
                    <td>{b.active && <button className="btn btn-sm" disabled={busy} onClick={() => run(() => unbanUser(b.id), "Unbanned")}>Unban</button>}</td></tr>
                ))}</tbody></table>
              )}
            </div>
          </div>
        ))}

        {tab === "settings" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Field label="Project name"><input className="input" value={s.name} onChange={(e) => setSettings({ ...s, name: e.target.value })} /></Field>
              <Field label="Hosting account">
                <select className="input" value={s.providerAccountId} onChange={(e) => setSettings({ ...s, providerAccountId: e.target.value })}>
                  <option value="">Not hosted</option>
                  {data.hostingAccounts.filter((h) => providerMeta(h.provider)?.capabilities.includes("deploy")).map((h) => <option key={h.id} value={h.id}>{providerMeta(h.provider)?.name} · {h.name}</option>)}
                </select>
              </Field>
              <Field label="Expiration"><select className="input" value={s.expiration} onChange={(e) => setSettings({ ...s, expiration: e.target.value })}><option value="keep">Keep current ({p.expiresAt ? fmtDate(p.expiresAt) : "No limit"})</option>{EXPIRATION_PRESETS.map((e) => <option key={e.id} value={e.id}>{e.label} from now</option>)}</select></Field>
              {s.expiration === "custom" && <div className="grid grid-cols-3 gap-2">{(["days", "hours", "minutes"] as const).map((k) => <Field key={k} label={k}><input type="number" min={0} className="input" value={s[k]} onChange={(e) => setSettings({ ...s, [k]: Number(e.target.value) })} /></Field>)}</div>}
              <Field label="Expiration action"><select className="input" value={s.expirationAction} onChange={(e) => setSettings({ ...s, expirationAction: e.target.value })}><option value="unpublish">Expire and Unpublish</option><option value="archive">Expire and Archive</option><option value="delete">Expire and Delete</option></select></Field>
            </div>
            <div className="space-y-3">
              <Field label="Project settings (JSON · pushed to connected backend)"><textarea rows={9} className="input code" value={s.settingsJson} onChange={(e) => setSettings({ ...s, settingsJson: e.target.value })} /></Field>
              <button className="btn btn-primary w-full" disabled={busy} onClick={() => run(() => updateProjectSettings(p.id, s), "Settings saved")}>Save settings</button>
            </div>
          </div>
        )}

        {tab === "connection" && (!c ? needConn : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[["Status", <StatusBadge key="s" status={c.status} />], ["Project ID", <span key="p" className="flex items-center gap-2 font-mono text-xs">{c.projectKey}<CopyButton value={c.projectKey} /></span>], ["Public key", <span key="k" className="flex items-center gap-2 font-mono text-xs">{c.publicKey.slice(0, 14)}…<CopyButton value={c.publicKey} /></span>],
                ["Client verified", c.clientVerified ? "Yes" : "No"], ["Server verified", c.serverVerified ? "Yes" : "No"], ["Last sync", fmtDate(c.lastSyncAt)], ["Connected since", fmtDate(c.verifiedAt)], ["Token prefix", c.accessTokenPrefix + "…"], ["Scopes", c.scopes.length]]
                .map(([k, v]) => <div key={String(k)} className="rounded-xl border border-line bg-[var(--panel-hi)] p-3"><div className="label !mb-1">{k}</div><div className="text-sm">{v}</div></div>)}
            </div>
            <div className="rounded-xl border border-line p-4">
              <div className="label">Execute management command (delivered to project backend)</div>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><input className="input" placeholder="command e.g. clear-cache" value={cmd.command} onChange={(e) => setCmd({ ...cmd, command: e.target.value })} /><input className="input code" placeholder='{"key":"value"}' value={cmd.args} onChange={(e) => setCmd({ ...cmd, args: e.target.value })} />
                <button className="btn btn-primary" disabled={busy} onClick={() => run(() => sendProjectCommand(c.id, cmd.command, cmd.args), "Command queued")}>Send</button></div>
              {data.commands.length > 0 && <table className="table mt-3"><tbody>{data.commands.slice(0, 8).map((x) => <tr key={x.id}><td>{x.type}</td><td className="code truncate text-muted">{JSON.stringify(x.payload).slice(0, 80)}</td><td><StatusBadge status={x.status} /></td><td className="text-xs text-dim">{timeAgo(x.createdAt)}</td></tr>)}</tbody></table>}
            </div>
            <Link href="/connect" className="btn">Manage connection</Link>
          </div>
        ))}

        {tab === "hosting" && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[["Provider", providerMeta(p.provider ?? "")?.name ?? "—"], ["Account", data.account?.name ?? "—"], ["Site / resource ID", p.providerSiteId ?? "—"], ["Public URL", p.publicUrl ?? "—"], ["Custom domain", p.customDomain ?? "—"], ["Build", p.buildCommand ?? "static"]]
                .map(([k, v]) => <div key={k} className="min-w-0 rounded-xl border border-line bg-[var(--panel-hi)] p-3"><div className="label !mb-1">{k}</div><div className="truncate font-mono text-xs">{v}</div></div>)}
            </div>
            <div className="label">Source versions</div>
            <table className="table"><tbody>{data.versions.map((v) => (
              <tr key={v.id}><td>v{v.number}{v.id === p.activeVersionId && <span className="chip ml-2 text-ok">active</span>}</td><td className="text-muted">{v.label}</td><td className="text-xs">{v.fileCount} files · {formatBytes(v.sizeBytes)}</td><td className="text-xs text-dim">{fmtDate(v.createdAt)}</td>
                <td><button className="btn btn-sm btn-ghost" onClick={() => downloadFile(`/api/download/version/${v.id}`).catch((e: Error) => alert(e.message))}><Download className="size-3.5" /></button></td></tr>
            ))}</tbody></table>
          </div>
        )}

        {tab === "deployments" && (data.deployments.length === 0 ? <Empty icon={<Rocket className="size-6" />} title="No deployments" /> : (
          <table className="table"><thead><tr><th>Date</th><th>Type</th><th>Status</th><th>URL</th></tr></thead><tbody>{data.deployments.map((d) => (
            <tr key={d.id}><td className="text-xs">{fmtDate(d.createdAt)}</td><td>{d.kind}</td><td><StatusBadge status={d.status} /></td><td className="max-w-xs truncate text-xs">{d.url ? <a className="text-accent2 underline" href={d.url} target="_blank" rel="noreferrer">{d.url}</a> : d.error ?? "—"}</td></tr>
          ))}</tbody></table>
        ))}

        {tab === "notifications" && (!c ? needConn : (
          <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
            <div className="space-y-3 rounded-xl border border-line p-4">
              <Field label="Audience"><select className="input" value={note.target} onChange={(e) => setNote({ ...note, target: e.target.value as typeof note.target, userIds: [] })}><option value="all">All users</option><option value="selected">Selected users</option><option value="user">Individual user</option></select></Field>
              {note.target !== "all" && (
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-line p-2">{data.users.length === 0 ? <div className="p-2 text-xs text-dim">No synced users</div> : data.users.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 text-sm"><input type={note.target === "user" ? "radio" : "checkbox"} name="nu" className="accent-[var(--accent)]" checked={note.userIds.includes(u.externalId)}
                    onChange={(e) => setNote({ ...note, userIds: note.target === "user" ? [u.externalId] : e.target.checked ? [...note.userIds, u.externalId] : note.userIds.filter((x) => x !== u.externalId) })} />{u.username ?? u.externalId}</label>
                ))}</div>
              )}
              <Field label="Title"><input className="input" value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} /></Field>
              <Field label="Message"><textarea rows={3} className="input" value={note.message} onChange={(e) => setNote({ ...note, message: e.target.value })} /></Field>
              <Field label="Priority"><select className="input" value={note.priority} onChange={(e) => setNote({ ...note, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></Field>
              <button className="btn btn-primary w-full" disabled={busy} onClick={async () => { const r = await run(() => sendProjectNotification({ connectionId: c.id, ...note }), "Notification queued for delivery"); if (r) setNote({ ...note, title: "", message: "" }); }}><Bell className="size-4" />Send</button>
            </div>
            <div><div className="label">Notification history</div>
              {data.notes.length === 0 ? <Empty icon={<Bell className="size-6" />} title="No notifications sent" /> : (
                <table className="table"><tbody>{data.notes.map((n) => <tr key={n.id}><td><div className="font-medium">{n.title}</div><div className="text-xs text-muted">{n.message}</div></td><td className="text-xs">{n.target}{n.userIds.length ? ` (${n.userIds.length})` : ""}</td><td className="text-xs">{n.priority}</td><td><StatusBadge status={n.status} /></td><td className="text-xs text-dim">{timeAgo(n.createdAt)}</td></tr>)}</tbody></table>
              )}
            </div>
          </div>
        ))}

        {tab === "activity" && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div><div className="label flex items-center gap-1.5"><LayoutGrid className="size-3" />Panel activity</div>
              {data.logs.length === 0 ? <Empty icon={<Activity className="size-6" />} title="No activity" /> : <ul className="space-y-2">{data.logs.map((l) => <li key={l.id} className="flex justify-between gap-2 text-sm"><span className="truncate">{l.action}</span><span className="shrink-0 text-xs text-dim">{timeAgo(l.createdAt)}</span></li>)}</ul>}
            </div>
            <div><div className="label flex items-center gap-1.5"><ExternalLink className="size-3" />Reported by project</div>
              {data.activity.length === 0 ? <Empty icon={<Activity className="size-6" />} title="No project events" /> : <ul className="space-y-2">{data.activity.map((a) => <li key={a.id} className="flex justify-between gap-2 text-sm"><span className="truncate"><span className="chip mr-2">{a.type}</span>{a.message}</span><span className="shrink-0 text-xs text-dim">{timeAgo(a.createdAt)}</span></li>)}</ul>}
            </div>
          </div>
        )}
      </div>
      {void Server}
    </Modal>
  );
}
