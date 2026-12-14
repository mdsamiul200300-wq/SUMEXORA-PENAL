"use client";
import Link from "next/link";
import { ShieldCheck, ShieldAlert, KeyRound, Monitor, Lock, UserX, Link2, ScrollText, Users } from "lucide-react";
import { getSecurity, revokeSession } from "@/lib/client/system";
import { Card, PageHeader, useLoad, useUI, StatusBadge, Empty, Loading, timeAgo, fmtDate } from "@/components/ui";

export default function Security() {
  const { act } = useUI();
  const { data, loading, reload } = useLoad(getSecurity);
  if (loading || !data) return <Loading rows={6} />;
  const risky = data.connections.filter((c) => c.status === "auth_failed" || c.failedAuthCount > 0);
  const checks = [
    { ok: !data.encryption.fallback, label: "Dedicated encryption key", hint: data.encryption.fallback ? "Set APP_ENCRYPTION_KEY — secrets currently use a derived fallback key" : `${data.encryption.secrets} API secrets AES-256-GCM encrypted` },
    { ok: data.admins.every((a) => a.totpEnabled), label: "Two-factor for all admins", hint: `${data.admins.filter((a) => a.totpEnabled).length}/${data.admins.length} admins enrolled` },
    { ok: data.failed24 < 10, label: "Failed login rate", hint: `${data.failed24} failed logins in 24h` },
    { ok: risky.length === 0, label: "Connector authentication", hint: risky.length ? `${risky.length} connection(s) with failed auth` : "No failed connector auth" },
    { ok: data.https, label: "Production mode (secure cookies)", hint: data.https ? "Secure, HttpOnly session cookies" : "Running in development mode" },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);

  return (
    <div className="space-y-5">
      <PageHeader title="Security Center" />
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <Card className="flex flex-col items-center justify-center text-center">
          <div className="relative grid size-36 place-items-center">
            <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90"><circle cx="50" cy="50" r="44" stroke="var(--panel-hi)" strokeWidth="8" fill="none" /><circle cx="50" cy="50" r="44" stroke={score > 79 ? "var(--ok)" : score > 49 ? "var(--warn)" : "var(--bad)"} strokeWidth="8" fill="none" strokeLinecap="round" strokeDasharray={`${(score / 100) * 276} 276`} style={{ transition: "stroke-dasharray 1s" }} /></svg>
            {score > 79 ? <ShieldCheck className="size-12 text-ok" /> : <ShieldAlert className="size-12 text-warn" />}
          </div>
          <div className="mt-3 text-3xl font-bold">{score}%</div><div className="text-sm text-muted">Security posture</div>
        </Card>
        <Card title="Authentication & secret protection" icon={<Lock className="size-4" />}>
          <ul className="space-y-2.5">{checks.map((c) => (
            <li key={c.label} className="flex items-center gap-3 rounded-xl border border-line p-3"><span className={`size-2.5 rounded-full ${c.ok ? "bg-ok" : "bg-warn"}`} /><div className="flex-1"><div className="text-sm font-medium">{c.label}</div><div className="text-xs text-dim">{c.hint}</div></div>
              {c.label.startsWith("Two-factor") && !c.ok && <Link href="/settings" className="btn btn-sm">Enable</Link>}</li>
          ))}</ul>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Active sessions" icon={<Monitor className="size-4" />}>
          <ul className="space-y-2">{data.sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-xl border border-line p-3 text-sm">
              <div className="min-w-0 flex-1"><div className="font-medium">{s.username} {s.current && <span className="chip ml-1 text-ok">this device</span>}</div><div className="truncate text-xs text-dim">{s.ip} · {s.userAgent}</div><div className="text-xs text-dim">Last seen {timeAgo(s.lastSeenAt)} · expires {fmtDate(s.expiresAt)}</div></div>
              {!s.current && <button className="btn btn-sm text-bad" onClick={async () => { if (await act(revokeSession(s.id), "Session revoked")) reload(); }}>Revoke</button>}
            </li>
          ))}</ul>
        </Card>
        <Card title="Login monitoring" icon={<UserX className="size-4" />} action={<span className="chip text-bad">{data.failed24} failed / 24h</span>}>
          <div className="max-h-96 overflow-y-auto"><table className="table"><tbody>{data.logins.map((l) => (
            <tr key={l.id}><td className="text-xs text-muted">{fmtDate(l.createdAt)}</td><td className="font-medium">{l.identifier}</td><td className="font-mono text-xs text-dim">{l.ip}</td><td><StatusBadge status={l.success ? "success" : "failure"} label={l.success ? "Success" : l.reason ?? "Failed"} /></td></tr>
          ))}</tbody></table></div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Token management & connection monitoring" icon={<Link2 className="size-4" />} action={<Link href="/connect" className="btn btn-sm">Manage</Link>}>
          {data.connections.length === 0 ? <Empty icon={<KeyRound className="size-6" />} title="No project tokens issued" /> : (
            <table className="table"><thead><tr><th>Connection</th><th>Token</th><th>Rotated</th><th>Fails</th><th>Status</th></tr></thead><tbody>{data.connections.map((c) => (
              <tr key={c.id}><td className="font-medium">{c.name}</td><td className="font-mono text-xs">{c.accessTokenPrefix}… / {c.privateKeyPrefix}…</td><td className="text-xs">{c.rotatedAt ? timeAgo(c.rotatedAt) : "never"}</td><td className={c.failedAuthCount ? "text-bad" : "text-dim"}>{c.failedAuthCount}</td><td><StatusBadge status={c.status} /></td></tr>
            ))}</tbody></table>
          )}
        </Card>
        <Card title="Security event log" icon={<ScrollText className="size-4" />}>
          <ul className="max-h-96 space-y-2 overflow-y-auto">{data.events.map((e) => (
            <li key={e.id} className="flex items-start gap-3 text-sm"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${e.result === "success" ? "bg-ok" : "bg-bad"}`} /><div className="min-w-0 flex-1"><div className="truncate">{e.action}</div><div className="text-xs text-dim">{e.actorName} · {e.ip} · {timeAgo(e.createdAt)}</div></div></li>
          ))}</ul>
        </Card>
      </div>

      <Card title="Role permissions" icon={<Users className="size-4" />} action={<Link href="/settings" className="btn btn-sm">Administrators</Link>}>
        <div className="flex flex-wrap gap-2">{data.admins.map((a) => <span key={a.username} className="chip">{a.username} · {a.role}{a.totpEnabled && " · 2FA"}</span>)}</div>
      </Card>
    </div>
  );
}
