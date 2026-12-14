"use client";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, Smartphone, Share, PlusSquare, MoreVertical, CheckCircle2, ExternalLink, Sparkles, X, Wifi, Zap, ShieldCheck, Server, GitBranch, XCircle, Loader2, FileArchive } from "lucide-react";
import { getToken, downloadFile } from "@/lib/rpc-client";
import { selfHostStatus, selfHostStart } from "@/lib/client/system";
import Link from "next/link";
import { createPortal } from "react-dom";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const w = () => window as typeof window & { __snxInstall?: BIPEvent | null; __snxPwaInit?: boolean };

/** Registers the service worker and captures the browser's install prompt as early as possible. */
export function PwaRegister() {
  useEffect(() => {
    const win = w();
    if (win.__snxPwaInit) return;
    win.__snxPwaInit = true;
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); win.__snxInstall = e as BIPEvent; window.dispatchEvent(new Event("snx-installable")); });
    window.addEventListener("appinstalled", () => { win.__snxInstall = null; window.dispatchEvent(new Event("snx-installed")); });
  }, []);
  return null;
}

function env() {
  const ua = navigator.userAgent;
  let framed = false;
  try { framed = window.self !== window.top; } catch { framed = true; }
  return {
    framed,
    standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    ios: /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1),
    android: /Android/i.test(ua),
  };
}

const isTemporaryHost = () => /(\.e2b\.app|\.e2b\.dev|\.arena\.site|^localhost|^127\.)/.test(window.location.hostname);

type SH = { state: { status: string; step: string; logs: string[]; url?: string; repo?: string; error?: string }; github: boolean; render: boolean };
function OwnServer() {
  const [d, setD] = useState<SH | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const r = await selfHostStatus();
      if (stop) return;
      if (r.ok) setD(r.data as SH); else setErr(r.error);
      if (r.ok && r.data.state.status === "running") setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [busy]);
  const start = async () => { setBusy(true); setErr(null); const r = await selfHostStart(); if (!r.ok) setErr(r.error); setTimeout(() => setBusy(false), 800); };
  const st = d?.state;
  const Req = ({ ok, label, icon: I }: { ok: boolean; label: string; icon: typeof Server }) => (
    <span className="install-step !py-2 !text-xs" style={ok ? {} : { borderColor: "color-mix(in srgb, #f43f5e 45%, transparent)", background: "linear-gradient(110deg, color-mix(in srgb, #f43f5e 12%, #0b0920), rgba(8,7,26,.8))" }}>
      <I className="size-4 shrink-0" />{label}{ok ? <CheckCircle2 className="ml-auto size-4 text-ok" /> : <XCircle className="ml-auto size-4 text-bad" />}
    </span>
  );
  return (
    <div className="w-full space-y-3 text-left">
      <div className="flex items-center gap-2 text-sm font-bold"><Server className="size-4 text-[#6ee7b7]" />Your own server</div>
      <p className="text-xs leading-relaxed text-muted">This address is temporary. Put the panel on your own GitHub + Render (free) so the app keeps working forever.</p>
      {!d ? <div className="skeleton h-24" /> : st?.status === "done" && st.url ? (
        <div className="space-y-2">
          <div className="rounded-2xl border border-ok/30 bg-ok/10 p-3 text-sm text-ok"><div className="font-bold">Your panel is live</div><div className="truncate font-mono text-xs">{st.url}</div></div>
          <a href={`${st.url}/auth/register`} target="_blank" rel="noreferrer" className="install-cta"><Smartphone className="size-5" />Open my panel & install</a>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2"><Req ok={d.github} label="GitHub" icon={GitBranch} /><Req ok={d.render} label="Render" icon={Server} /></div>
          {(!d.github || !d.render) && <Link href="/api-vault" className="block text-center text-xs font-semibold text-[#6ee7b7] underline-offset-4 hover:underline">Connect them in API Vault →</Link>}
          {st?.status === "running" && (
            <div className="rounded-2xl border border-line p-3">
              <div className="flex items-center gap-2 text-sm font-bold"><Loader2 className="size-4 animate-spin text-[#6ee7b7]" />{st.step}</div>
              <div className="code mt-2 max-h-28 overflow-y-auto text-[0.66rem] text-muted">{st.logs.slice(-6).map((l, i) => <div key={i}>{l}</div>)}</div>
            </div>
          )}
          {st?.status === "failed" && <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-xs text-bad">{st.error}</div>}
          {err && <div className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-xs text-bad">{err}</div>}
          <button onClick={start} disabled={busy || st?.status === "running" || !d.github || !d.render} className="install-cta disabled:opacity-50">
            {st?.status === "running" ? <Loader2 className="size-5 animate-spin" /> : <Server className="size-5" />}{st?.status === "running" ? "Creating your server…" : st?.status === "failed" ? "Try again" : "Create my own server"}
          </button>
        </>
      )}
      <button onClick={() => downloadFile("/api/download/panel/source").catch((e: Error) => setErr(e.message))} className="install-step w-full justify-center !py-2.5 text-xs font-bold"><FileArchive className="size-4" />Download panel source (ZIP)</button>
    </div>
  );
}

export function InstallModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [can, setCan] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [e, setE] = useState({ framed: false, standalone: false, ios: false, android: false });
  const [temp, setTemp] = useState(false);

  useEffect(() => {
    setE(env());
    setTemp(isTemporaryHost());
    setCan(!!w().__snxInstall);
    const a = () => setCan(true);
    const b = () => { setDone(true); setCan(false); };
    window.addEventListener("snx-installable", a);
    window.addEventListener("snx-installed", b);
    return () => { window.removeEventListener("snx-installable", a); window.removeEventListener("snx-installed", b); };
  }, [open]);

  const install = async () => {
    const p = w().__snxInstall;
    if (!p) return;
    setBusy(true);
    await p.prompt();
    const r = await p.userChoice.catch(() => ({ outcome: "dismissed" as const }));
    setBusy(false);
    if (r.outcome === "accepted") { setDone(true); w().__snxInstall = null; setCan(false); }
  };
  const openTop = () => {
    const t = getToken();
    window.open(`${window.location.origin}/dashboard?install=1${t ? `#snx=${encodeURIComponent(t)}` : ""}`, "_blank", "noopener");
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70 backdrop-blur-md sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div onMouseDown={(ev) => ev.stopPropagation()} initial={{ y: 60, opacity: 0, scale: 0.96 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 40, opacity: 0 }} transition={{ type: "spring", damping: 24, stiffness: 260 }}
            className="glass neon-ring relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-b-none p-6 sm:rounded-[1.4rem]" style={{ background: "var(--panel-solid)" }}>
            <div className="pointer-events-none absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full opacity-40 blur-3xl" style={{ background: "radial-gradient(circle, #10b981, #06b6d4 60%, transparent)" }} />
            <button onClick={onClose} className="absolute right-4 top-4 text-dim hover:text-fg" aria-label="Close"><X className="size-5" /></button>

            <div className="relative flex flex-col items-center text-center">
              <motion.div initial={{ scale: 0.5, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", damping: 12 }} className="relative">
                <div className="absolute inset-0 rounded-[1.6rem] bg-[#10b981] opacity-50 blur-2xl" />
                <img src="/icons/icon-192.png" alt="" className="float relative size-24 rounded-[1.6rem] shadow-2xl" />
              </motion.div>
              <h2 className="mt-5 text-2xl font-black tracking-tight">SUMNEXORA App</h2>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {[[Zap, "Full screen"], [Wifi, "Offline screen"], [ShieldCheck, "Secure"]].map(([I, l]) => {
                  const Icon = I as typeof Zap;
                  return <span key={l as string} className="chip !py-1" style={{ borderColor: "#10b98155", color: "#6ee7b7" }}><Icon className="size-3" />{l as string}</span>;
                })}
              </div>

              <div className="mt-6 w-full">
                {temp && !e.standalone ? <OwnServer /> : e.standalone || done ? (
                  <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex flex-col items-center gap-2 rounded-2xl border border-ok/30 bg-ok/10 p-5 text-ok">
                    <CheckCircle2 className="size-10" /><div className="font-bold">{e.standalone ? "You are using the app" : "Installed! Open SUMNEXORA from your home screen."}</div>
                  </motion.div>
                ) : e.framed ? (
                  <button onClick={openTop} className="install-cta"><ExternalLink className="size-5" />Open in browser to install</button>
                ) : can ? (
                  <button onClick={install} disabled={busy} className="install-cta"><Download className="size-5" />{busy ? "Installing…" : "Install App"}</button>
                ) : e.ios ? (
                  <ol className="space-y-2.5 text-left">
                    {[[Share, "Tap the Share button in Safari"], [PlusSquare, "Choose “Add to Home Screen”"], [Smartphone, "Tap “Add” — open SUMNEXORA from your home screen"]].map(([I, t], i) => {
                      const Icon = I as typeof Share;
                      return <motion.li key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + i * 0.1 }} className="install-step"><span className="install-num">{i + 1}</span><Icon className="size-5 shrink-0 text-[#6ee7b7]" /><span>{t as string}</span></motion.li>;
                    })}
                  </ol>
                ) : (
                  <ol className="space-y-2.5 text-left">
                    {[[MoreVertical, "Open the browser menu ( ⋮ )"], [Download, "Tap “Install app” or “Add to Home screen”"], [Smartphone, "Confirm — SUMNEXORA appears with your apps"]].map(([I, t], i) => {
                      const Icon = I as typeof Share;
                      return <motion.li key={i} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + i * 0.1 }} className="install-step"><span className="install-num">{i + 1}</span><Icon className="size-5 shrink-0 text-[#6ee7b7]" /><span>{t as string}</span></motion.li>;
                    })}
                    {e.android && <li className="pt-1 text-center text-xs text-dim">Tip: Chrome shows a one-tap install button here.</li>}
                  </ol>
                )}
              </div>
              <div className="mt-4 flex items-center gap-1.5 text-[0.7rem] text-dim"><Sparkles className="size-3" />Installs from {typeof window !== "undefined" ? window.location.host : ""}</div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
