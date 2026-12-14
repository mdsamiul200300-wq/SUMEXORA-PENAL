"use client";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { KeyRound, Code2, Link2, ShieldCheck, RefreshCw, Unplug, Ban, RotateCw, FileCode2, UploadCloud, Trash2, Download, AlertTriangle, CheckCircle2, XCircle, Plug } from "lucide-react";
import { listConnections, generateConnection, connectionAction } from "@/lib/client/projects";
import { Card, PageHeader, useLoad, useUI, StatusBadge, Empty, Loading, Modal, Field, CopyButton, Tabs, fmtDate, timeAgo, Spinner } from "@/components/ui";
import { generateIntegration, SNIPPET_TABS } from "@/lib/integration";
import { downloadFile } from "@/lib/rpc-client";

type Conn = Extract<Awaited<ReturnType<typeof listConnections>>, { ok: true }>["data"]["rows"][number];

function CodeView({ conn, panelUrl }: { conn: { id: string; name: string; projectKey: string; publicKey: string }; panelUrl: string }) {
  const files = useMemo(() => generateIntegration({ panelUrl, projectKey: conn.projectKey, publicKey: conn.publicKey, name: conn.name }), [conn, panelUrl]);
  const [tab, setTab] = useState("html");
  const file = SNIPPET_TABS.find((t) => t.id === tab)!.file;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <CopyButton value={conn.projectKey} label="Copy Project ID" /><CopyButton value={conn.publicKey} label="Copy Public Key" />
        <button className="btn btn-sm" onClick={() => downloadFile(`/api/download/integration/${conn.id}`).catch((e: Error) => alert(e.message))}><Download className="size-3.5" />Download Integration Package</button>
      </div>
      <Tabs tabs={SNIPPET_TABS.map((t) => ({ id: t.id, label: t.label }))} value={tab} onChange={setTab} />
      <div className="relative">
        <div className="absolute right-3 top-3 z-10"><CopyButton value={files[file]} label="Copy Source Code" /></div>
        <pre className="code max-h-[420px] overflow-auto rounded-xl border border-line bg-black/50 p-4 pr-40 text-[0.74rem] text-[#c4c8ff]">{files[file]}</pre>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-dim"><ShieldCheck className="size-3.5" />Server snippets read SUMNEXORA_PRIVATE_KEY from the environment — the private credential is never embedded.</p>
    </div>
  );
}

function Secrets({ s }: { s: Record<string, string> }) {
  const labels: Record<string, string> = { projectId: "Project ID", publicKey: "Project Public Key", accessToken: "Project Access Token", privateKey: "Private Server Credential" };
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn"><AlertTriangle className="mt-0.5 size-4 shrink-0" />The access token and private credential are shown once. Store them in your project backend&apos;s environment (never in client code).</div>
      {Object.entries(s).filter(([k]) => labels[k]).map(([k, v]) => (
        <div key={k}><label className="label">{labels[k]}</label><div className="flex gap-2"><input readOnly className="input font-mono text-xs" value={v} /><CopyButton value={v} /></div></div>
      ))}
    </div>
  );
}

export default function Connect() {
  const { act, confirm } = useUI();
  const { data, loading, reload } = useLoad(listConnections);
  const [gen, setGen] = useState(false);
  const [form, setForm] = useState({ name: "", siteUrl: "", providerLabel: "" });
  const [created, setCreated] = useState<{ id: string; projectId: string; publicKey: string; accessToken: string; privateKey: string; name: string } | null>(null);
  const [codeFor, setCodeFor] = useState<Conn | null>(null);
  const [pickCode, setPickCode] = useState(false);
  const [rotated, setRotated] = useState<Record<string, string> | null>(null);
  const [verify, setVerify] = useState<{ c: Conn; url: string; result?: { client: boolean; clientMsg: string; server: boolean; serverMsg: string; connected: boolean } } | null>(null);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    const r = await act(generateConnection(form), "Project credentials generated");
    setBusy(false);
    if (r) { setCreated({ ...r, name: form.name }); setGen(false); setForm({ name: "", siteUrl: "", providerLabel: "" }); reload(); }
  };

  const doAction = async (c: Conn, a: "rotate" | "revoke" | "disconnect" | "reconnect" | "update" | "delete") => {
    const msgs = { rotate: "Rotate credentials? The old access token and private credential stop working immediately.", revoke: "Revoke this connection? All requests will be rejected.", disconnect: "Disconnect this project?", reconnect: "", update: "Re-inject the connector into the hosted source and redeploy?", delete: "Delete this connection permanently?" };
    if (msgs[a] && !(await confirm({ title: c.name, message: msgs[a], danger: ["revoke", "delete"].includes(a), confirmText: a[0].toUpperCase() + a.slice(1) }))) return;
    const r = await act(connectionAction(c.id, a), { rotate: "Credentials rotated", revoke: "Token revoked", disconnect: "Disconnected", reconnect: "Reconnect pending verification", update: "Integration updated — redeploying", delete: "Deleted" }[a]);
    if (r && a === "rotate") setRotated(r as unknown as Record<string, string>);
    if (r !== null) reload();
  };

  const runVerify = async () => {
    if (!verify) return;
    setBusy(true);
    const r = await act(connectionAction(verify.c.id, "verify", verify.url));
    setBusy(false);
    if (r) { setVerify({ ...verify, result: r as NonNullable<typeof verify.result> }); reload(); }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Connect Project" />
      <div className="grid gap-4 md:grid-cols-2">
        {[
          { t: "GENERATE PROJECT ACCESS TOKEN", i: KeyRound, on: () => setGen(true), g: "from-violet-600/30 to-fuchsia-500/10" },
          { t: "GENERATE INTEGRATION SOURCE CODE", i: Code2, on: () => setPickCode(true), g: "from-cyan-500/25 to-indigo-500/10" },
        ].map((b, i) => (
          <motion.button key={b.t} onClick={b.on} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }} whileHover={{ y: -3 }} whileTap={{ scale: 0.98 }}
            className={`glass glow-border group relative flex items-center gap-4 overflow-hidden bg-gradient-to-br ${b.g} p-6 text-left`}>
            <div className="grid size-14 place-items-center rounded-2xl text-white shadow-lg" style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-2))" }}><b.i className="size-6" /></div>
            <span className="text-sm font-bold tracking-[0.12em] sm:text-base">{b.t}</span>
          </motion.button>
        ))}
      </div>

      <Card title="Project Connections" icon={<Link2 className="size-4" />}>
        {loading || !data ? <Loading /> : data.rows.length === 0 ? <Empty icon={<Plug className="size-6" />} title="No connections yet" /> : (
          <div className="overflow-x-auto">
            <table className="table min-w-[980px]">
              <thead><tr><th>Project</th><th>Project ID</th><th>Hosting</th><th>Status</th><th>Connected</th><th>Last active</th><th>Last sync</th><th className="text-right">Actions</th></tr></thead>
              <tbody>{data.rows.map((c) => (
                <tr key={c.id}>
                  <td><div className="font-semibold">{c.name}</div><div className="text-xs text-dim">{c.project ? "Hosted project" : c.siteUrl ?? "External website"}</div></td>
                  <td><span className="flex items-center gap-1.5 font-mono text-xs">{c.projectKey}<CopyButton value={c.projectKey} className="btn-ghost" /></span></td>
                  <td className="text-sm">{c.providerLabel ?? "—"}</td>
                  <td><div className="flex flex-col gap-1"><StatusBadge status={c.status} label={c.status === "pending" ? "Pending Verification" : c.status === "auth_failed" ? "Authentication Failed" : undefined} />
                    {c.status === "connected" && <span className="text-[0.66rem] text-dim">{c.serverVerified ? "Fully connected (server)" : "Client verified"}</span>}</div></td>
                  <td className="text-xs">{fmtDate(c.verifiedAt ?? c.createdAt)}</td><td className="text-xs">{timeAgo(c.lastActiveAt)}</td><td className="text-xs">{timeAgo(c.lastSyncAt)}</td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-1">
                      <button className="btn btn-sm" onClick={() => setVerify({ c, url: c.siteUrl ?? c.project?.publicUrl ?? "" })}><ShieldCheck className="size-3.5" />Verify</button>
                      <button className="btn btn-sm btn-icon" title="Regenerate source code" onClick={() => setCodeFor(c)}><FileCode2 className="size-3.5" /></button>
                      <button className="btn btn-sm btn-icon" title="Rotate token" onClick={() => doAction(c, "rotate")}><RotateCw className="size-3.5" /></button>
                      {c.project && <button className="btn btn-sm btn-icon" title="Update integration (redeploy)" onClick={() => doAction(c, "update")}><UploadCloud className="size-3.5" /></button>}
                      {["disconnected", "auth_failed"].includes(c.status) ? <button className="btn btn-sm btn-icon" title="Reconnect" onClick={() => doAction(c, "reconnect")}><RefreshCw className="size-3.5" /></button>
                        : c.status !== "revoked" && <button className="btn btn-sm btn-icon" title="Disconnect" onClick={() => doAction(c, "disconnect")}><Unplug className="size-3.5" /></button>}
                      {c.status !== "revoked" && <button className="btn btn-sm btn-icon text-bad" title="Revoke token" onClick={() => doAction(c, "revoke")}><Ban className="size-3.5" /></button>}
                      <button className="btn btn-sm btn-icon text-bad" title="Delete" onClick={() => doAction(c, "delete")}><Trash2 className="size-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={gen} onClose={() => setGen(false)} title="Generate project access token">
        <div className="space-y-4">
          <Field label="Project name"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="My Store" /></Field>
          <Field label="Existing website URL (optional)"><input className="input" value={form.siteUrl} onChange={(e) => setForm({ ...form, siteUrl: e.target.value })} placeholder="https://mysite.netlify.app" /></Field>
          <Field label="Hosting provider label (optional)"><input className="input" value={form.providerLabel} onChange={(e) => setForm({ ...form, providerLabel: e.target.value })} placeholder="Netlify" /></Field>
          <button className="btn btn-primary w-full" disabled={busy || !form.name.trim()} onClick={generate}>{busy ? <Spinner /> : <KeyRound className="size-4" />}Generate</button>
        </div>
      </Modal>

      <Modal open={!!created} onClose={() => setCreated(null)} title={`${created?.name} — credentials & integration`} size="xl">
        {created && data && (
          <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
            <Secrets s={created} />
            <CodeView conn={{ id: created.id, name: created.name, projectKey: created.projectId, publicKey: created.publicKey }} panelUrl={data.panelUrl} />
          </div>
        )}
      </Modal>

      <Modal open={pickCode} onClose={() => setPickCode(false)} title="Generate integration source code" size="sm">
        {!data?.rows.length ? <Empty icon={<KeyRound className="size-6" />} title="Generate a project access token first" /> : (
          <div className="space-y-2">{data.rows.filter((c) => c.status !== "revoked").map((c) => (
            <button key={c.id} onClick={() => { setPickCode(false); setCodeFor(c); }} className="flex w-full items-center justify-between rounded-xl border border-line p-3 text-left text-sm hover:border-accent">
              <span><span className="font-semibold">{c.name}</span><span className="ml-2 font-mono text-xs text-dim">{c.projectKey}</span></span><StatusBadge status={c.status} />
            </button>
          ))}</div>
        )}
      </Modal>

      <Modal open={!!codeFor} onClose={() => setCodeFor(null)} title={`${codeFor?.name} — integration source code`} size="xl">
        {codeFor && data && <CodeView conn={codeFor} panelUrl={data.panelUrl} />}
      </Modal>

      <Modal open={!!rotated} onClose={() => setRotated(null)} title="New credentials">{rotated && <Secrets s={rotated} />}</Modal>

      <Modal open={!!verify} onClose={() => setVerify(null)} title={`Verify ${verify?.c.name}`}>
        {verify && (
          <div className="space-y-4">
            <Field label="Website URL"><input className="input" value={verify.url} onChange={(e) => setVerify({ ...verify, url: e.target.value })} placeholder="https://…" /></Field>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted">
              <li>Add the HTML snippet to the site (client verification).</li>
              <li>Call <code className="text-accent2">snx.verify()</code> from the backend with the private credential (server verification).</li>
            </ol>
            <button className="btn btn-primary w-full" disabled={busy} onClick={runVerify}>{busy ? <Spinner /> : <ShieldCheck className="size-4" />}Verify Connection</button>
            {verify.result && (
              <div className="space-y-2">
                {[[verify.result.client, "Client", verify.result.clientMsg], [verify.result.server, "Server", verify.result.serverMsg]].map(([ok, k, m]) => (
                  <div key={String(k)} className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${ok ? "border-ok/30 bg-ok/10" : "border-line"}`}>{ok ? <CheckCircle2 className="mt-0.5 size-4 text-ok" /> : <XCircle className="mt-0.5 size-4 text-dim" />}<div><b>{k}</b> · <span className="text-muted">{m}</span></div></div>
                ))}
                <div className="text-sm">Result: <StatusBadge status={verify.result.connected ? "connected" : "pending"} label={verify.result.connected ? "Connected" : "Pending Verification"} /></div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
