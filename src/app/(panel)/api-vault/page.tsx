"use client";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, X, PlugZap, RotateCw, ExternalLink, Plus, Star, CheckCircle2, XCircle, ChevronDown } from "lucide-react";
import { listAccounts, saveAccount, testAccount, accountAction } from "@/lib/client/system";
import { PageHeader, useLoad, useUI, Loading, Modal, Spinner, cx } from "@/components/ui";
import { BrandLogo, brandColor } from "@/components/brand-logo";
import { PROVIDERS, providerMeta, type ProviderMeta } from "@/lib/catalog";

type Acc = Extract<Awaited<ReturnType<typeof listAccounts>>, { ok: true }>["data"][number];
const GROUPS = [
  { id: "hosting", label: "Hosting" }, { id: "ai", label: "AI" }, { id: "notification", label: "Notifications" }, { id: "custom", label: "Custom API" },
] as const;
const SUB: Record<string, string> = {
  netlify: "Static sites · instant deploy", vercel: "Static & framework builds", cloudflare: "Static sites · pages.dev", github: "Pages + repository sync",
  render: "Static sites & services", aws: "S3 static website hosting", firebase: "Firebase Hosting", railway: "Connection only", fly: "Connection only",
  digitalocean: "Connection only", azure: "Key storage only", openai: "AI project updates", gemini: "AI project updates", anthropic: "AI project updates", grok: "AI project updates",
  resend: "Email notifications", twilio: "SMS notifications", webhook: "Messaging / webhooks", custom: "Any REST API",
};

function StatusPill({ status }: { status: "connected" | "failed" | "none" | "untested" }) {
  const m = { connected: ["Connected", "#34d399"], failed: ["Failed", "#fb7185"], untested: ["Not tested", "#fbbf24"], none: ["Not Connected", "#a78bfa"] }[status];
  return <span className="flex shrink-0 items-center gap-1.5 text-xs font-bold" style={{ color: m[1] }}><span className={cx("size-2 rounded-full", status === "connected" && "live-dot")} style={{ background: m[1], color: m[1] }} />{m[0]}</span>;
}

export default function ApiVault() {
  const { act, confirm, toast } = useUI();
  const { data, loading, reload } = useLoad(listAccounts);
  const [group, setGroup] = useState<(typeof GROUPS)[number]["id"]>("hosting");
  const [form, setForm] = useState<{ provider: ProviderMeta; id?: string; name: string; values: Record<string, string>; advanced: boolean; fallbackAccountId: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (loading || !data) return <Loading rows={6} />;
  const providers = PROVIDERS.filter((p) => p.category === group && p.id !== "builtin");
  const accountsOf = (id: string) => data.filter((a) => a.provider === id);

  const open = (p: ProviderMeta, a?: Acc) => {
    setResult(null);
    setForm({ provider: p, id: a?.id, name: a?.name ?? `${p.name}${accountsOf(p.id).length ? ` ${accountsOf(p.id).length + 1}` : ""}`, values: a ? { ...a.config, ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}) } : {}, advanced: false, fallbackAccountId: a?.fallbackAccountId ?? null });
  };
  const save = async () => {
    if (!form) return;
    setSaving(true); setResult(null);
    const id = await act(saveAccount({ id: form.id, name: form.name, provider: form.provider.id, category: form.provider.category, values: form.values, fallbackAccountId: form.fallbackAccountId }));
    if (id) {
      const t = await act(testAccount(id));
      reload();
      if (t?.ok) { toast("success", `${form.provider.name} connected`); setForm(null); }
      else if (t) setResult({ ok: false, message: t.message });
      setForm((f) => (f ? { ...f, id } : f));
    }
    setSaving(false);
  };
  const test = async (a: Acc) => {
    setBusy(a.id);
    const t = await act(testAccount(a.id));
    setBusy(null);
    if (t) { toast(t.ok ? "success" : "error", t.ok ? `${a.name}: ${t.message}` : t.message); reload(); }
  };
  const disconnect = async (a: Acc) => {
    if (!(await confirm({ title: `Disconnect ${a.name}?`, message: "The saved key is permanently erased.", danger: true, confirmText: "Disconnect" }))) return;
    if ((await act(accountAction(a.id, "delete"), "Disconnected")) !== null) reload();
  };


  return (
    <div className="space-y-6">
      <PageHeader title="API Vault" />

      <div className="flex gap-2 overflow-x-auto pb-1">
        {GROUPS.map((g) => {
          const n = data.filter((a) => a.provider !== "builtin").filter((a) => (g.id === "custom" ? !["hosting", "ai", "notification"].includes(a.category) : a.category === g.id)).length;
          return (
            <button key={g.id} onClick={() => setGroup(g.id)} className={cx("relative shrink-0 rounded-2xl px-5 py-2.5 text-sm font-bold transition", group === g.id ? "text-white" : "text-muted hover:text-fg")}>
              {group === g.id && <motion.span layoutId="vault-tab" className="absolute inset-0 rounded-2xl" style={{ background: "linear-gradient(120deg, var(--pc), var(--pc2))", boxShadow: "0 8px 26px -8px var(--accent)" }} transition={{ type: "spring", damping: 26, stiffness: 300 }} />}
              <span className="relative">{g.label}{n > 0 && <span className="ml-2 rounded-full bg-white/20 px-1.5 text-[0.65rem]">{n}</span>}</span>
            </button>
          );
        })}
      </div>

      <motion.div key={group} initial="h" animate="s" variants={{ s: { transition: { staggerChildren: 0.05 } } }} className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {providers.map((p) => {
          const accs = accountsOf(p.id);
          const st = accs.some((a) => a.status === "connected" && a.enabled) ? "connected" : accs.some((a) => a.status === "failed") ? "failed" : accs.length ? "untested" : "none";
          const c = brandColor(p.id);
          return (
            <motion.section key={p.id} variants={{ h: { opacity: 0, y: 18, scale: 0.97 }, s: { opacity: 1, y: 0, scale: 1 } }} whileHover={{ y: -4 }}
              className="glass hoverable relative overflow-hidden p-5">
              <div className="pointer-events-none absolute -right-16 -top-16 size-44 rounded-full opacity-20 blur-3xl" style={{ background: c }} />
              <div className="relative flex items-start gap-4">
                <motion.div whileHover={{ rotate: -6, scale: 1.06 }}><BrandLogo id={p.id} size={56} /></motion.div>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="truncate text-lg font-extrabold">{p.name}</div>
                  <div className="truncate text-sm text-muted">{SUB[p.id] ?? p.category}</div>
                </div>
                <StatusPill status={st} />
              </div>

              <div className="relative mt-4 space-y-2.5">
                <AnimatePresence initial={false}>
                  {accs.map((a) => (
                    <motion.div key={a.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="space-y-2.5">
                      <div className="flex items-center gap-2 rounded-xl border border-line px-3.5 py-2.5 font-mono text-xs" style={{ background: "color-mix(in srgb, var(--bg) 55%, transparent)" }}>
                        {accs.length > 1 && (a.isDefault ? <Star className="size-3.5 shrink-0 fill-warn text-warn" /> : <button title="Use as default" onClick={async () => { if ((await act(accountAction(a.id, "default"))) !== null) reload(); }}><Star className="size-3.5 shrink-0 text-dim hover:text-warn" /></button>)}
                        <span className="min-w-0 flex-1 truncate">{Object.values(a.config)[0] ? `${String(Object.values(a.config)[0]).slice(0, 10)}… · ` : ""}{a.secretHint ?? "••••"}</span>
                        <span className={cx("size-2 shrink-0 rounded-full", a.status === "connected" ? "bg-ok" : a.status === "failed" ? "bg-bad" : "bg-warn")} />
                      </div>
                      {a.status === "failed" && a.lastError && <div className="rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-xs leading-relaxed text-bad">{a.lastError}</div>}
                      {a.fallbackAccountId && (
                        <div className="text-[0.7rem] text-dim">Falls over to <span className="font-semibold text-fg">{accs.find((x) => x.id === a.fallbackAccountId)?.name ?? "another account"}</span> when rate-limited</div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button className="btn btn-sm" disabled={busy === a.id} onClick={() => test(a)}>{busy === a.id ? <Spinner className="size-3.5" /> : <PlugZap className="size-3.5" />}Test</button>
                        <button className="btn btn-sm" onClick={() => open(p, a)}><RotateCw className="size-3.5" />Update key</button>
                        <button className="btn btn-sm" onClick={() => disconnect(a)}><X className="size-3.5" />Disconnect</button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {accs.length === 0
                    ? <motion.button whileTap={{ scale: 0.96 }} className="btn btn-primary" onClick={() => open(p)}><KeyRound className="size-4" />Add API key</motion.button>
                    : <button className="btn btn-sm btn-ghost" onClick={() => open(p)}><Plus className="size-3.5" />Add another account</button>}
                  {p.getApiUrl && <a href={p.getApiUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-ghost ml-auto"><ExternalLink className="size-3.5" />Get API</a>}
                </div>
              </div>
            </motion.section>
          );
        })}
      </motion.div>

      <Modal open={!!form} onClose={() => setForm(null)} size="sm" title={form && <span className="flex items-center gap-3"><BrandLogo id={form.provider.id} size={36} />{form.id ? "Update key" : `Connect ${form.provider.name}`}</span>}>
        {form && (
          <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4">
            {form.provider.fields.map((f, idx) => {
              const req = f.required || f.key === "apiKey";
              const saved = !!form.id && (f.secret || f.key === "apiKey");
              return (
                <motion.div key={f.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}>
                  <label className="label flex items-center gap-2">{f.label.replace(/\s*\(optional\)/i, "")}{req ? <span className="text-bad">*</span> : <span className="rounded-md bg-[var(--panel-hi)] px-1.5 py-0.5 text-[0.58rem] normal-case tracking-normal text-dim">optional</span>}</label>
                  {f.multiline
                    ? <textarea rows={5} className="input code" value={form.values[f.key] ?? ""} placeholder={saved ? "Saved — paste to replace" : f.placeholder} onChange={(e) => setForm({ ...form, values: { ...form.values, [f.key]: e.target.value } })} />
                    : <input className="input font-mono" type={f.secret || f.key === "apiKey" ? "password" : "text"} autoComplete="off" autoFocus={idx === 0} value={form.values[f.key] ?? ""}
                        placeholder={saved ? "Saved — paste to replace" : f.placeholder ?? ""} onChange={(e) => setForm({ ...form, values: { ...form.values, [f.key]: e.target.value } })} />}
                  {f.hint && <p className="mt-1.5 text-[0.7rem] leading-relaxed text-dim">{f.hint}</p>}
                </motion.div>
              );
            })}
            {form.id && form.provider.category === "hosting" && accountsOf(form.provider.id).some((x) => x.id !== form.id) && (
              <div>
                <label className="label">Fallback account</label>
                <select className="input" value={form.fallbackAccountId ?? ""} onChange={(e) => setForm({ ...form, fallbackAccountId: e.target.value || null })}>
                  <option value="">None</option>
                  {accountsOf(form.provider.id).filter((x) => x.id !== form.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                <p className="mt-1.5 text-[0.7rem] leading-relaxed text-dim">If a deploy on this account hits a rate limit or plan quota, SUMNEXORA automatically retries it on this account instead — useful once a free-tier account runs out of room.</p>
              </div>
            )}
            <AnimatePresence>
              {result && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={cx("flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed", result.ok ? "border-ok/30 bg-ok/10 text-ok" : "border-bad/30 bg-bad/10 text-bad")}>
                  {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}<span>{result.message}</span>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="flex items-center gap-2">
              {form.provider.getApiUrl && <a href={form.provider.getApiUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-ghost"><ExternalLink className="size-3.5" />Get API</a>}
              <button className="btn btn-primary ml-auto" disabled={saving}>{saving ? <Spinner /> : <PlugZap className="size-4" />}{saving ? "Connecting…" : "Save & Connect"}</button>
            </div>
          </form>
        )}
      </Modal>
      {void providerMeta}
    </div>
  );
}
