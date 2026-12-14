"use client";
import { useEffect, useState } from "react";
import { User, Users, Building2, Palette, ShieldCheck, Save, KeyRound, Smartphone, Crown, Check } from "lucide-react";
import { getSettingsData, updateProfile, changePassword, savePlatformSettings, setUserRole, setUserDisabled, rejectUserAction, begin2fa, confirm2fa, disable2fa, savePreferences } from "@/lib/client/system";
import { Card, PageHeader, useLoad, useUI, Loading, Field, Tabs, Toggle, StatusBadge, fmtDate, cx } from "@/components/ui";
import { EXPIRATION_PRESETS } from "@/lib/catalog";

type T = "account" | "admins" | "platform" | "appearance" | "security";
const ACCENTS = [{ id: "violet", c: "#8b5cf6" }, { id: "cyan", c: "#06b6d4" }, { id: "pink", c: "#ec4899" }, { id: "emerald", c: "#10b981" }, { id: "amber", c: "#f59e0b" }];

export default function SettingsPage() {
  const { act, confirm } = useUI();
  const { data, loading, reload } = useLoad(getSettingsData);
  const [tab, setTab] = useState<T>("account");
  const [profile, setProfile] = useState({ name: "", username: "", email: "", avatarUrl: "" });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [platform, setPlatform] = useState<Record<string, unknown>>({});
  const [twofa, setTwofa] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [dpw, setDpw] = useState("");
  const [theme, setTheme] = useState({ light: false, accent: "violet" });

  useEffect(() => {
    if (!data) return;
    setProfile({ name: data.me.name, username: data.me.username, email: data.me.email, avatarUrl: data.me.avatarUrl ?? "" });
    setPlatform(data.platform as unknown as Record<string, unknown>);
    setTheme({ light: document.documentElement.classList.contains("light"), accent: document.documentElement.dataset.accent || "violet" });
  }, [data]);

  // Lets a notification (e.g. "awaiting administrator approval") deep-link straight to the
  // Administrators tab via /settings?tab=admins, instead of landing on Account and leaving the
  // approve/reject controls one click further away than they look like they should be.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as T | null;
    if (t && ["account", "admins", "platform", "appearance", "security"].includes(t)) setTab(t);
  }, []);

  if (loading || !data) return <Loading />;
  const isOwner = data.me.role === "owner";
  const canUsers = isOwner || data.me.permissions.includes("users.manage");
  const P = (k: string) => (platform[k] ?? "") as string;
  const applyTheme = (light: boolean, accent: string) => {
    setTheme({ light, accent });
    document.documentElement.classList.toggle("light", light);
    document.documentElement.dataset.accent = accent;
    localStorage.setItem("snx-theme", light ? "light" : "dark");
    localStorage.setItem("snx-accent", accent);
    void savePreferences({ theme: light ? "light" : "dark", accent });
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" />
      <Tabs tabs={[{ id: "account", label: "Account" }, { id: "admins", label: "Administrators" }, { id: "platform", label: "Platform" }, { id: "appearance", label: "Appearance" }, { id: "security", label: "Security" }]} value={tab} onChange={setTab} />

      {tab === "account" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Profile" icon={<User className="size-4" />}>
            <div className="mb-4 flex items-center gap-4">
              {profile.avatarUrl ? <img src={profile.avatarUrl} alt="" className="size-16 rounded-2xl object-cover" /> : <div className="grid size-16 place-items-center rounded-2xl text-2xl font-bold text-white" style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-2))" }}>{profile.name.slice(0, 1)}</div>}
              <div><div className="font-semibold">{data.me.name}</div><div className="flex items-center gap-1 text-xs text-muted">{isOwner && <Crown className="size-3 text-warn" />}{data.me.role}</div></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name"><input className="input" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
              <Field label="Username"><input className="input" value={profile.username} onChange={(e) => setProfile({ ...profile, username: e.target.value })} /></Field>
              <Field label="Email" className="sm:col-span-2"><input className="input" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></Field>
              <Field label="Profile image" className="sm:col-span-2">
                <div className="flex gap-2">
                  <label className="btn cursor-pointer">Upload image<input type="file" accept="image/*" className="hidden" onChange={(e) => {
                    const f = e.target.files?.[0]; e.target.value = "";
                    if (!f) return;
                    const img = new Image();
                    img.onload = () => {
                      const c = document.createElement("canvas"); const n = 256; c.width = n; c.height = n;
                      const k = Math.max(n / img.width, n / img.height); const w = img.width * k, h = img.height * k;
                      c.getContext("2d")!.drawImage(img, (n - w) / 2, (n - h) / 2, w, h);
                      setProfile((p) => ({ ...p, avatarUrl: c.toDataURL("image/jpeg", 0.85) }));
                      URL.revokeObjectURL(img.src);
                    };
                    img.src = URL.createObjectURL(f);
                  }} /></label>
                  <input className="input" placeholder="or paste an https image URL" value={profile.avatarUrl.startsWith("data:") ? "" : profile.avatarUrl} onChange={(e) => setProfile({ ...profile, avatarUrl: e.target.value })} />
                  {profile.avatarUrl && <button className="btn" onClick={() => setProfile({ ...profile, avatarUrl: "" })}>Remove</button>}
                </div>
              </Field>
            </div>
            <button className="btn btn-primary mt-4" onClick={async () => { if (await act(updateProfile(profile), "Profile saved")) reload(); }}><Save className="size-4" />Save</button>
          </Card>
          <Card title="Password & recovery" icon={<KeyRound className="size-4" />}>
            <div className="space-y-3">
              <Field label="Current password"><input type="password" className="input" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
              <Field label="New password"><input type="password" className="input" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
              <Field label="Confirm"><input type="password" className="input" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
              <button className="btn btn-primary" disabled={!pw.next || pw.next !== pw.confirm} onClick={async () => { if (await act(changePassword(pw.current, pw.next), "Password changed")) setPw({ current: "", next: "", confirm: "" }); }}>Change password</button>
              <p className="text-xs text-dim">Account recovery uses email reset links (requires an email provider in API Vault) and is protected by two-factor when enabled.</p>
            </div>
          </Card>
        </div>
      )}

      {tab === "admins" && (
        <Card title="Owner & administrators" icon={<Users className="size-4" />}>
          {!canUsers && <p className="mb-3 text-sm text-warn">Only the owner or users with “Administrator management” can change roles.</p>}
          <div className="space-y-3">{data.users.map((u) => (
            <div key={u.id} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-semibold">{u.role === "owner" && <Crown className="size-4 text-warn" />}{u.name} <span className="text-xs font-normal text-dim">@{u.username}</span></div><div className="text-xs text-muted">{u.email} · joined {fmtDate(u.createdAt)} {!u.emailVerifiedAt && "· unverified"}</div></div>
                <StatusBadge status={u.disabled ? "revoked" : u.role === "user" ? "pending" : "active"} label={u.disabled ? "Disabled" : u.role} />
                {canUsers && u.role !== "owner" && (
                  <>
                    {u.role === "user" ? (
                      <>
                        <button className="btn btn-sm btn-primary" disabled={!u.emailVerifiedAt} title={!u.emailVerifiedAt ? "Waiting on this account's own email verification" : undefined} onClick={async () => { if (await act(setUserRole(u.id, "admin", []), "Account approved")) reload(); }}><Check className="size-3.5" />Approve</button>
                        <button className="btn btn-sm btn-danger" onClick={async () => { if (await confirm({ title: `Reject ${u.name}?`, message: `This deletes the pending signup entirely so "${u.username}" / "${u.email}" are free to register again. This can't be undone.`, danger: true, confirmText: "Reject" }) && (await act(rejectUserAction(u.id), "Signup rejected"))) reload(); }}>Reject</button>
                      </>
                    ) : <button className="btn btn-sm" onClick={async () => { if (await act(setUserRole(u.id, "user", []), "Admin access removed")) reload(); }}>Remove admin</button>}
                    <button className="btn btn-sm" onClick={async () => { if (await act(setUserDisabled(u.id, !u.disabled), "Updated")) reload(); }}>{u.disabled ? "Enable" : "Disable"}</button>
                  </>
                )}
              </div>
              {u.role === "admin" && (
                <div className="mt-3 flex flex-wrap gap-1.5">{data.permissions.map((p) => {
                  const on = u.permissions.includes(p.id);
                  return <button key={p.id} disabled={!canUsers} onClick={async () => { const next = on ? u.permissions.filter((x) => x !== p.id) : [...u.permissions, p.id]; if (await act(setUserRole(u.id, "admin", next))) reload(); }}
                    className={cx("chip transition", on ? "border-accent text-accent" : "text-dim")}>{on && <Check className="size-3" />}{p.label}</button>;
                })}</div>
              )}
            </div>
          ))}</div>
        </Card>
      )}

      {tab === "platform" && (
        <Card title="Platform settings" icon={<Building2 className="size-4" />}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Branding name"><input className="input" value={P("brandName")} onChange={(e) => setPlatform({ ...platform, brandName: e.target.value })} /></Field>
            <Field label="Logo URL"><input className="input" value={P("logoUrl")} onChange={(e) => setPlatform({ ...platform, logoUrl: e.target.value })} /></Field>
            <Field label="Public panel URL (used in integration code)"><input className="input" value={P("publicPanelUrl")} onChange={(e) => setPlatform({ ...platform, publicPanelUrl: e.target.value })} placeholder="https://admin.sumnexora.com" /></Field>
            <Field label="Default hosting provider"><select className="input" value={P("defaultProviderAccountId")} onChange={(e) => setPlatform({ ...platform, defaultProviderAccountId: e.target.value || null })}><option value="">None</option>{data.hosting.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></Field>
            <Field label="Default project domain"><input className="input" value={P("defaultDomain")} onChange={(e) => setPlatform({ ...platform, defaultDomain: e.target.value })} placeholder="sumnexora.com" /></Field>
            <Field label="Default expiration"><select className="input" value={P("defaultExpiration")} onChange={(e) => setPlatform({ ...platform, defaultExpiration: e.target.value })}>{EXPIRATION_PRESETS.filter((x) => x.id !== "custom").map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
            <Field label="Default expiration action"><select className="input" value={P("defaultExpirationAction")} onChange={(e) => setPlatform({ ...platform, defaultExpirationAction: e.target.value })}><option value="unpublish">Expire and Unpublish</option><option value="archive">Expire and Archive</option><option value="delete">Expire and Delete</option></select></Field>
          </div>
          <button className="btn btn-primary mt-5" onClick={async () => { if (await act(savePlatformSettings(platform), "Platform settings saved")) reload(); }}><Save className="size-4" />Save</button>
        </Card>
      )}

      {tab === "appearance" && (
        <Card title="Appearance" icon={<Palette className="size-4" />}>
          <div className="space-y-6">
            <div><div className="label">Mode</div><div className="flex gap-2">{[["Dark", false], ["Light", true]].map(([l, v]) => <button key={String(l)} onClick={() => applyTheme(v as boolean, theme.accent)} className={cx("btn", theme.light === v && "btn-primary")}>{l as string}</button>)}</div></div>
            <div><div className="label">Accent color</div><div className="flex gap-3">{ACCENTS.map((a) => (
              <button key={a.id} onClick={() => applyTheme(theme.light, a.id)} className={cx("grid size-10 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-[var(--bg)] transition", theme.accent === a.id ? "ring-white" : "ring-transparent")} style={{ background: a.c }}>{theme.accent === a.id && <Check className="size-4 text-white" />}</button>
            ))}</div></div>
            <div><div className="label">Sidebar</div><Toggle checked={!!data.me.prefs.sidebarCollapsed} onChange={async (v) => { await savePreferences({ sidebarCollapsed: v }); location.reload(); }} label="Start with collapsed sidebar" /></div>
          </div>
        </Card>
      )}

      {tab === "security" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Two-factor authentication" icon={<Smartphone className="size-4" />} action={<StatusBadge status={data.me.totpEnabled ? "active" : "none"} label={data.me.totpEnabled ? "Enabled" : "Disabled"} />}>
            {data.me.totpEnabled ? (
              <div className="space-y-3"><Field label="Password to disable"><input type="password" className="input" value={dpw} onChange={(e) => setDpw(e.target.value)} /></Field>
                <button className="btn btn-danger" onClick={async () => { if (await act(disable2fa(dpw), "2FA disabled")) { setDpw(""); reload(); } }}>Disable 2FA</button></div>
            ) : twofa ? (
              <div className="space-y-3">
                <img src={twofa.qr} alt="2FA QR" className="rounded-xl bg-white p-2" />
                <div className="font-mono text-xs text-muted break-all">{twofa.secret}</div>
                <Field label="6-digit code"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                <button className="btn btn-primary" onClick={async () => { if (await act(confirm2fa(code), "2FA enabled")) { setTwofa(null); setCode(""); reload(); } }}>Confirm</button>
              </div>
            ) : <button className="btn btn-primary" onClick={async () => { const r = await act(begin2fa()); if (r) setTwofa(r); }}><ShieldCheck className="size-4" />Set up authenticator</button>}
          </Card>
          <Card title="Login history" icon={<KeyRound className="size-4" />}>
            <table className="table"><tbody>{data.history.map((h) => <tr key={h.id}><td className="text-xs text-muted">{fmtDate(h.createdAt)}</td><td className="font-mono text-xs">{h.ip}</td><td><StatusBadge status={h.success ? "success" : "failure"} label={h.success ? "Success" : h.reason ?? "Failed"} /></td></tr>)}</tbody></table>
            <p className="mt-3 text-xs text-dim">Active sessions and password security are managed in Security Center.</p>
          </Card>
        </div>
      )}
    </div>
  );
}
