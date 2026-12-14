"use client";
import { useState } from "react";
import { Globe, ShieldCheck, Star, Trash2, Plus, Lock, Server, Link2, CheckCircle2 } from "lucide-react";
import { listDomains, addDomain, verifyDomain, domainAction } from "@/lib/client/system";
import { attachCustomDomain } from "@/lib/client/projects";
import { Card, PageHeader, useLoad, useUI, StatusBadge, Empty, Loading, Field, CopyButton, Toggle, fmtDate, Spinner, Tabs } from "@/components/ui";
import { can, providerMeta } from "@/lib/catalog";

export default function Domains() {
  const { act, confirm } = useUI();
  const { data, loading, reload } = useLoad(listDomains);
  const [kind, setKind] = useState<"admin" | "project">("admin");
  const [name, setName] = useState("");
  const [wildcard, setWildcard] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [attach, setAttach] = useState({ projectId: "", domain: "" });

  if (loading || !data) return <Loading />;
  const rows = data.rows.filter((d) => d.kind === kind);
  const add = async () => { setBusy("add"); const r = await act(addDomain(kind, name, wildcard), "Domain added — create the DNS records shown"); setBusy(null); if (r) { setName(""); reload(); } };
  const verify = async (id: string) => { setBusy(id); const r = await act(verifyDomain(id)); setBusy(null); if (r) { reload(); } };
  const attachable = data.projects.filter((p) => can(p.provider, "customDomain"));
  const projectDomain = data.rows.find((d) => d.kind === "project" && d.isPrimary && d.status === "verified")?.name ?? data.settings.defaultDomain;

  return (
    <div className="space-y-5">
      <PageHeader title="Domain Management" actions={<Tabs tabs={[{ id: "admin", label: "Admin Panel Domain" }, { id: "project", label: "Project Hosting Domain" }]} value={kind} onChange={setKind} />} />

      <Card title={kind === "admin" ? "Add admin panel domain" : "Add project hosting domain"} icon={<Plus className="size-4" />}>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <Field label="Domain"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "admin" ? "admin.sumnexora.com" : "sumnexora.com"} /></Field>
          {kind === "project" && <div className="pb-2"><Toggle checked={wildcard} onChange={setWildcard} label="Wildcard (*.domain)" /></div>}
          <button className="btn btn-primary" disabled={!name || busy === "add"} onClick={add}>{busy === "add" ? <Spinner /> : <Plus className="size-4" />}Add Domain</button>
        </div>
      </Card>

      {rows.length === 0 ? <Card><Empty icon={<Globe className="size-6" />} title="No domains" /></Card> : rows.map((d) => {
        const dns = d.dnsResult as { txt?: string[]; a?: string[]; cname?: string[]; wildcardResolves?: boolean | null; checkedAt?: string };
        return (
          <Card key={d.id} title={<span className="flex items-center gap-2 font-mono">{d.wildcard && "*."}{d.name}{d.isPrimary && <Star className="size-4 fill-warn text-warn" />}</span>} icon={<Globe className="size-4" />}
            action={<div className="flex items-center gap-2"><StatusBadge status={d.status} /><StatusBadge status={d.sslStatus} label={`SSL ${d.sslStatus}`} /></div>}>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="label">Required DNS records</div>
                {[
                  { type: "TXT", host: `_sumnexora.${d.name}`, value: d.verificationToken },
                  ...(kind === "admin" ? [{ type: "CNAME / A", host: d.name, value: "your panel host (e.g. Render service hostname)" }] : []),
                  ...(d.wildcard ? [{ type: "CNAME", host: `*.${d.name}`, value: "hosting provider target per project (e.g. <site>.netlify.app)" }] : []),
                ].map((r) => (
                  <div key={r.host + r.type} className="grid grid-cols-[70px_1fr_auto] items-center gap-2 rounded-xl border border-line bg-[var(--panel-hi)] p-2.5 text-xs">
                    <span className="chip justify-center">{r.type}</span><div className="min-w-0"><div className="truncate font-mono">{r.host}</div><div className="truncate font-mono text-accent2">{r.value}</div></div>
                    {r.type === "TXT" && <CopyButton value={r.value} />}
                  </div>
                ))}
              </div>
              <div className="space-y-2 text-sm">
                <div className="label">Last check {dns.checkedAt ? `· ${fmtDate(dns.checkedAt)}` : ""}</div>
                <div className="flex items-center gap-2"><Server className="size-4 text-dim" />A: <span className="font-mono text-xs">{dns.a?.join(", ") || "—"}</span></div>
                <div className="flex items-center gap-2"><Link2 className="size-4 text-dim" />CNAME: <span className="font-mono text-xs">{dns.cname?.join(", ") || "—"}</span></div>
                <div className="flex items-center gap-2"><ShieldCheck className="size-4 text-dim" />TXT match: {d.status === "verified" ? <span className="text-ok">yes</span> : <span className="text-muted">no</span>}</div>
                {d.wildcard && <div className="flex items-center gap-2"><Globe className="size-4 text-dim" />Wildcard resolves: {dns.wildcardResolves ? <span className="text-ok">yes</span> : <span className="text-muted">no</span>}</div>}
                <div className="flex items-center gap-2"><Lock className="size-4 text-dim" />HTTPS certificate: {d.sslStatus}{d.sslExpiresAt && <span className="text-xs text-dim">(expires {fmtDate(d.sslExpiresAt)})</span>}</div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button className="btn btn-sm" disabled={busy === d.id} onClick={() => verify(d.id)}>{busy === d.id ? <Spinner /> : <ShieldCheck className="size-3.5" />}Verify DNS & SSL</button>
              {!d.isPrimary && <button className="btn btn-sm" onClick={async () => { if (await act(domainAction(d.id, "primary"), "Primary domain set")) reload(); }}><Star className="size-3.5" />Set Primary</button>}
              <button className="btn btn-sm text-bad" onClick={async () => { if (await confirm({ title: `Remove ${d.name}?`, danger: true, confirmText: "Remove" })) { if (await act(domainAction(d.id, "remove"), "Removed")) reload(); } }}><Trash2 className="size-3.5" />Remove</button>
            </div>
          </Card>
        );
      })}

      {kind === "project" && (
        <Card title="Provider-specific domain routing" icon={<Link2 className="size-4" />}>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Project"><select className="input" value={attach.projectId} onChange={(e) => { const p = data.projects.find((x) => x.id === e.target.value); setAttach({ projectId: e.target.value, domain: p && projectDomain ? `${p.slug}.${projectDomain}` : attach.domain }); }}>
              <option value="">Select…</option>{attachable.map((p) => <option key={p.id} value={p.id}>{p.name} · {providerMeta(p.provider ?? "")?.name}</option>)}</select></Field>
            <Field label="Custom domain / subdomain"><input className="input font-mono" value={attach.domain} onChange={(e) => setAttach({ ...attach, domain: e.target.value })} placeholder="mywebsite.sumnexora.com" /></Field>
            <button className="btn btn-primary" disabled={!attach.projectId || !attach.domain || busy === "attach"} onClick={async () => { setBusy("attach"); const r = await act(attachCustomDomain(attach.projectId, attach.domain), "Domain attached at provider"); setBusy(null); if (r) { reload(); } }}>{busy === "attach" ? <Spinner /> : <CheckCircle2 className="size-4" />}Attach</button>
          </div>
          {data.projects.filter((p) => p.customDomain).length > 0 && (
            <table className="table mt-4"><tbody>{data.projects.filter((p) => p.customDomain).map((p) => <tr key={p.id}><td>{p.name}</td><td className="font-mono text-xs text-accent2">{p.customDomain}</td><td className="text-xs text-dim">{providerMeta(p.provider ?? "")?.name}</td></tr>)}</tbody></table>
          )}
        </Card>
      )}
    </div>
  );
}
