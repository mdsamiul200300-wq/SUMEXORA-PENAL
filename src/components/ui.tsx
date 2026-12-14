"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Loader2, X, AlertTriangle, CheckCircle2, Info, XCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname } from "next/navigation";
import { navFor } from "./nav";

// ---------- helpers ----------
export type Res<T> = { ok: true; data: T } | { ok: false; error: string };
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export function formatBytes(n: number) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function timeAgo(d: string | Date | null | undefined) {
  if (!d) return "—";
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 0) return `in ${fmtDuration(-s)}`;
  if (s < 60) return "just now";
  return `${fmtDuration(s)} ago`;
}
function fmtDuration(s: number) {
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
export const fmtDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

// ---------- UI context: toasts + confirm ----------
type Toast = { id: number; kind: "success" | "error" | "info"; msg: string };
type ConfirmOpts = { title: string; message?: string; confirmText?: string; danger?: boolean; requireText?: string };
const Ctx = createContext<{ toast: (kind: Toast["kind"], msg: string) => void; confirm: (o: ConfirmOpts) => Promise<boolean> } | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dlg, setDlg] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState("");
  const toast = useCallback((kind: Toast["kind"], msg: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 4000);
  }, []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => { setTyped(""); setDlg({ ...o, resolve }); }), []);
  const close = (v: boolean) => { dlg?.resolve(v); setDlg(null); };
  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div key={t.id} initial={{ opacity: 0, y: 20, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 40 }}
              className="glass glow-border flex items-start gap-3 p-3.5 text-sm" style={{ background: "var(--panel-solid)" }}>
              {t.kind === "success" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : t.kind === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-bad" /> : <Info className="mt-0.5 size-4 shrink-0 text-accent2" />}
              <span className="break-words">{t.msg}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <Modal open={!!dlg} onClose={() => close(false)} title={dlg?.title ?? ""} size="sm">
        {dlg && (
          <div className="space-y-4">
            {dlg.danger && <div className="flex items-center gap-2 text-sm text-bad"><AlertTriangle className="size-4" /> This action cannot be undone.</div>}
            {dlg.message && <p className="text-sm text-muted">{dlg.message}</p>}
            {dlg.requireText && (
              <div><label className="label">Type “{dlg.requireText}” to confirm</label><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></div>
            )}
            <div className="flex justify-end gap-2">
              <button className="btn" onClick={() => close(false)}>Cancel</button>
              <button className={cx("btn", dlg.danger ? "btn-danger" : "btn-primary")} disabled={!!dlg.requireText && typed !== dlg.requireText} onClick={() => close(true)}>{dlg.confirmText ?? "Confirm"}</button>
            </div>
          </div>
        )}
      </Modal>
    </Ctx.Provider>
  );
}

export function useUI() {
  const c = useContext(Ctx);
  if (!c) throw new Error("UIProvider missing");
  /** Runs a server action, toasts errors (and optional success), returns data or null. */
  const act = useCallback(async <T,>(p: Promise<Res<T>>, success?: string): Promise<T | null> => {
    try {
      const r = await p;
      if (!r.ok) { c.toast("error", r.error); return null; }
      if (success) c.toast("success", success);
      return r.data;
    } catch (e) {
      c.toast("error", e instanceof Error ? e.message : "Request failed");
      return null;
    }
  }, [c]);
  return { ...c, act };
}

/** Loads data from a server action with reload support. */
export function useLoad<T>(fn: () => Promise<Res<T>>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    const r = await fnRef.current().catch((e: Error) => ({ ok: false as const, error: e.message }));
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
    setLoading(false);
  }, []);
  useEffect(() => { setLoading(true); void reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload, setData };
}

// ---------- components ----------
export function Modal({ open, onClose, title, children, size = "md" }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; size?: "sm" | "md" | "lg" | "xl" }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  const w = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-6xl" }[size];
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  // Portal to <body> so page-transition transforms/filters can't trap the fixed overlay under the header.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div onMouseDown={(e) => e.stopPropagation()} initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20, scale: 0.98 }} transition={{ type: "spring", damping: 26, stiffness: 300 }}
            className={cx("glass glow-border flex max-h-[92vh] w-full flex-col overflow-hidden rounded-b-none sm:rounded-[1.1rem]", w)} style={{ background: "var(--panel-solid)" }}>
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <h3 className="text-base font-semibold">{title}</h3>
              <button className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
            </div>
            <div className="min-w-0 overflow-x-hidden overflow-y-auto p-5">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Card({ title, icon, action, children, className, delay = 0, color }: { title?: ReactNode; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; delay?: number; color?: string }) {
  return (
    <motion.section initial={{ opacity: 0, y: 34, scale: 0.97 }} whileInView={{ opacity: 1, y: 0, scale: 1 }} viewport={{ once: true, amount: 0.1 }} transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}
      className={cx("glass hoverable p-5", className)} style={color ? { ["--pc" as string]: color, ["--pc2" as string]: `color-mix(in srgb, ${color} 55%, #6366f1)` } : undefined}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2.5 text-[0.95rem] font-semibold tracking-tight">
            {icon && <span className="card-icon">{icon}</span>}
            {title}
          </h2>
          {action}
        </div>
      )}
      {children}
    </motion.section>
  );
}

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  const path = usePathname();
  const nav = navFor(path);
  const Icon = nav?.icon;
  const c = nav?.color ?? "var(--accent)";
  return (
    <div className="relative mb-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <motion.div initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5 }} className="flex items-center gap-4">
          {Icon && (
            <motion.div initial={{ scale: 0.6, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", damping: 14 }} data-anim={nav?.anim} className="page-icon anim">
              <Icon className="size-7" />
            </motion.div>
          )}
          <div>
            <h1 className="gradient-text text-2xl font-extrabold tracking-tight sm:text-[1.85rem]">{title}</h1>
            <div className="mt-1 flex items-center gap-2 text-[0.68rem] font-semibold tracking-[0.28em] text-dim">
              SUMNEXORA <span className="size-1 rounded-full" style={{ background: c }} /> {nav?.group === "system" ? "SYSTEM" : nav?.group === "manage" ? "MANAGE" : "CONTROL"}
            </div>
          </div>
        </motion.div>
        {actions && <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="flex flex-wrap items-center gap-2">{actions}</motion.div>}
      </div>
      <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} className="mt-5 h-px origin-left"
        style={{ background: `linear-gradient(90deg, ${c}, color-mix(in srgb, var(--accent-2) 60%, transparent) 40%, transparent)` }} />
    </div>
  );
}

const STATUS: Record<string, string> = {
  live: "ok", ready: "ok", connected: "ok", verified: "ok", success: "ok", valid: "ok", delivered: "ok", acknowledged: "ok", applied: "ok", deployed: "ok", done: "ok", active: "ok",
  deploying: "info", building: "info", queued: "info", pending: "warn", analyzing: "info", proposed: "info", scheduled: "info", running: "info", untested: "dim", draft: "dim",
  failed: "bad", error: "bad", auth_failed: "bad", revoked: "bad", failure: "bad", invalid: "bad", banned: "bad",
  expired: "warn", unpublished: "dim", disconnected: "dim", archived: "dim", deleted: "dim", rejected: "dim", cancelled: "dim", none: "dim", unknown: "dim",
};
const TONE: Record<string, string> = { ok: "var(--ok)", info: "var(--accent-2)", warn: "var(--warn)", bad: "var(--bad)", dim: "var(--dim)" };
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = TONE[STATUS[status] ?? "dim"];
  const live = ["live", "connected", "deploying", "building", "queued", "running", "analyzing"].includes(status);
  return (
    <span className="chip" style={{ color: tone, borderColor: `color-mix(in srgb, ${tone} 35%, transparent)`, background: `color-mix(in srgb, ${tone} 10%, transparent)` }}>
      <span className={cx("size-1.5 rounded-full", live && "live-dot")} style={{ background: tone, color: tone }} />
      {label ?? status.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())}
    </span>
  );
}

export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={cx("btn btn-sm", className)} onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}{label}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("size-4 animate-spin", className)} />;
}

export function Empty({ icon, title, action }: { icon: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
      <motion.div animate={{ y: [0, -6, 0] }} transition={{ repeat: Infinity, duration: 3.2, ease: "easeInOut" }} className="grid size-16 place-items-center rounded-2xl border border-line text-accent" style={{ background: "radial-gradient(circle at 30% 20%, color-mix(in srgb, var(--accent) 30%, transparent), var(--panel-hi))", boxShadow: "0 0 34px -10px var(--accent)" }}>{icon}</motion.div>
      <p className="text-sm text-muted">{title}</p>
      {action}
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return <div className="space-y-3">{Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton h-12" />)}</div>;
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={className}><label className="label">{label}</label>{children}</div>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs-bar flex min-w-0 gap-1 overflow-x-auto rounded-2xl p-1.5">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)} className={cx("relative shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition", value === t.id ? "text-white" : "text-muted hover:text-fg")}>
          {value === t.id && <motion.span layoutId={`tab-${tabs.map((x) => x.id).join("")}`} className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(120deg, var(--pc, var(--accent)), var(--pc2, var(--accent-3)))", boxShadow: "0 6px 20px -6px var(--pc, var(--accent)), inset 0 1px 0 rgba(255,255,255,.3)" }} transition={{ type: "spring", damping: 25, stiffness: 300 }} />}
          <span className="relative">{t.label}{t.count !== undefined && <span className="ml-1.5 opacity-70">{t.count}</span>}</span>
        </button>
      ))}
    </div>
  );
}

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-end gap-2 text-sm text-muted">
      <button className="btn btn-sm btn-icon" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft className="size-4" /></button>
      <span>{page} / {pages}</span>
      <button className="btn btn-sm btn-icon" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight className="size-4" /></button>
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex items-center gap-3 text-sm">
      <span className={cx("relative h-6 w-11 rounded-full border border-line transition", checked ? "bg-accent" : "bg-[var(--panel-hi)]")}>
        <motion.span layout className="absolute top-0.5 size-[18px] rounded-full bg-white shadow" style={{ left: checked ? 22 : 3 }} />
      </span>
      {label}
    </button>
  );
}
