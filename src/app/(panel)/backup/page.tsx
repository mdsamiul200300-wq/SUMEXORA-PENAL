"use client";
import { useState } from "react";
import { DatabaseBackup, Download, Trash2, RotateCcw, Plus, CalendarClock, FileArchive, Settings2 } from "lucide-react";
import { listBackups, createBackup, restoreBackup, deleteBackup, savePlatformSettings } from "@/lib/client/system";
import { downloadFile } from "@/lib/rpc-client";
import { Card, PageHeader, useLoad, useUI, Empty, Loading, Field, Toggle, fmtDate, formatBytes, Spinner } from "@/components/ui";

export default function Backup() {
  const { act, confirm } = useUI();
  const { data, loading, reload } = useLoad(listBackups);
  const [scope, setScope] = useState<"configuration" | "project" | "full">("full");
  const [pid, setPid] = useState("");
  const [busy, setBusy] = useState(false);
  if (loading || !data) return <Loading />;
  const create = async () => { setBusy(true); const r = await act(createBackup(scope, pid), "Backup created"); setBusy(false); if (r) reload(); };

  return (
    <div className="space-y-5">
      <PageHeader title="Backup & Restore" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Manual backup" icon={<Plus className="size-4" />}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Scope"><select className="input" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}><option value="full">Full (configuration + all project sources)</option><option value="configuration">Configuration only</option><option value="project">Single project source</option></select></Field>
            {scope === "project" && <Field label="Project"><select className="input" value={pid} onChange={(e) => setPid(e.target.value)}><option value="">Select…</option>{data.projects.filter((p) => p.activeVersionId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
          </div>
          <button className="btn btn-primary mt-4" disabled={busy || (scope === "project" && !pid)} onClick={create}>{busy ? <Spinner /> : <DatabaseBackup className="size-4" />}Create backup</button>
        </Card>
        <Card title="Scheduled backup" icon={<CalendarClock className="size-4" />}>
          <div className="space-y-4">
            <Field label="Schedule"><select className="input" value={data.settings.backupSchedule} onChange={async (e) => { if (await act(savePlatformSettings({ backupSchedule: e.target.value as "off" }), "Schedule saved")) reload(); }}><option value="off">Off</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></Field>
            <Toggle checked={data.settings.autoBackupBeforeDeploy} onChange={async (v) => { if (await act(savePlatformSettings({ autoBackupBeforeDeploy: v }), "Saved")) reload(); }} label="Automatic backup before redeploys & AI modifications" />
            <div className="text-xs text-dim">Last scheduled run: {fmtDate(data.settings.lastScheduledBackupAt)}</div>
          </div>
        </Card>
      </div>

      <Card title="Backup history" icon={<FileArchive className="size-4" />}>
        {data.rows.length === 0 ? <Empty icon={<DatabaseBackup className="size-6" />} title="No backups yet" /> : (
          <div className="overflow-x-auto"><table className="table min-w-[720px]">
            <thead><tr><th>Backup</th><th>Scope</th><th>Type</th><th>Size</th><th>Created</th><th /></tr></thead>
            <tbody>{data.rows.map((b) => (
              <tr key={b.id}>
                <td className="font-medium">{b.label}<div className="text-xs text-dim">{b.createdBy}</div></td>
                <td><span className="chip">{b.scope === "configuration" ? <Settings2 className="size-3" /> : <FileArchive className="size-3" />}{b.scope}</span></td>
                <td className="text-sm text-muted">{b.kind}</td><td className="text-xs">{formatBytes(b.sizeBytes)}</td><td className="text-xs">{fmtDate(b.createdAt)}</td>
                <td><div className="flex justify-end gap-1">
                  <button className="btn btn-sm" onClick={async () => { if (await confirm({ title: `Restore "${b.label}"?`, message: b.scope === "project" ? "Creates a new active source version (current version is backed up first). Redeploy from Deployment to publish it." : "Restores settings, API accounts and domains from this backup.", confirmText: "Restore" })) { if (await act(restoreBackup(b.id), "Restored")) reload(); } }}><RotateCcw className="size-3.5" />Restore</button>
                  <button className="btn btn-sm btn-icon" title="Download" onClick={() => downloadFile(`/api/download/backup/${b.id}`).catch((e: Error) => alert(e.message))}><Download className="size-3.5" /></button>
                  <button className="btn btn-sm btn-icon text-bad" title="Delete" onClick={async () => { if (await confirm({ title: "Delete backup?", danger: true, confirmText: "Delete" })) { if (await act(deleteBackup(b.id), "Deleted")) reload(); } }}><Trash2 className="size-3.5" /></button>
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
