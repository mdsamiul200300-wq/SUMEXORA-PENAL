"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, ChevronRight, Search, Menu, X, LogOut, Moon, Sun, Maximize, PanelLeftClose, PanelLeftOpen, ChevronDown, Bell, Sparkles, Settings, Activity, ArrowRight, Crown } from "lucide-react";
import { UIProvider, cx } from "./ui";
import { NAV } from "./nav";
import { logoutAction } from "@/lib/client/auth";
import { setToken } from "@/lib/rpc-client";
import { unreadCount, savePreferences } from "@/lib/client/system";
import { InstallModal } from "./pwa";

export { NAV };
export type ShellUser = { name: string; username: string; role: string; avatarUrl: string | null; collapsed: boolean; brand: string };

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className={cx("flex items-center gap-3", !small && "flex-col text-center")}>
      <motion.div className="relative" whileHover={{ rotate: -6, scale: 1.05 }}>
        <div className="absolute inset-0 rounded-2xl bg-accent opacity-60 blur-xl" />
        <img src="/logo.svg" alt="" className={cx("relative rounded-2xl", small ? "size-11" : "size-16")} />
      </motion.div>
      {!small && (
        <div className="leading-none">
          <div className="text-[1.2rem] font-black tracking-[0.14em] text-white drop-shadow-[0_0_12px_rgba(168,85,247,.6)] light:text-fg">SUMNEXORA</div>
          <div className="accent-text mt-1 text-[0.95rem] font-black tracking-[0.5em]">PANEL</div>
        </div>
      )}
    </div>
  );
}

function Avatar({ user, size = 38 }: { user: ShellUser; size?: number }) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div className="absolute -inset-[2px] rounded-full spin-slow" style={{ background: "conic-gradient(var(--accent), var(--accent-2), var(--accent))" }} />
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt="" className="relative size-full rounded-full border-2 border-[var(--panel-solid)] object-cover" />
      ) : (
        <div className="relative grid size-full place-items-center rounded-full border-2 border-[var(--panel-solid)] font-bold text-white" style={{ background: "linear-gradient(135deg, var(--accent), var(--accent-3))" }}>
          {user.name.slice(0, 1).toUpperCase()}
        </div>
      )}
    </div>
  );
}

/** Real health probe: polls /api/health and charts latency. */
function useHealth() {
  const [pts, setPts] = useState<number[]>([]);
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const probe = async () => {
      const t = performance.now();
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (!alive) return;
        setOk(r.ok);
        setPts((p) => [...p.slice(-23), Math.round(performance.now() - t)]);
      } catch { if (alive) setOk(false); }
    };
    probe();
    const i = setInterval(probe, 15000);
    return () => { alive = false; clearInterval(i); };
  }, []);
  return { pts, ok };
}

function Sparkline({ pts, color }: { pts: number[]; color: string }) {
  if (pts.length < 2) return <div className="h-10" />;
  const max = Math.max(...pts, 1), min = Math.min(...pts);
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * 100},${36 - ((v - min) / (max - min || 1)) * 30}`).join(" L");
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-full">
      <defs><linearGradient id="spk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".45" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`M0,40 L${d} L100,40 Z`} fill="url(#spk)" />
      <path d={`M${d}`} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" style={{ filter: `drop-shadow(0 0 4px ${color})` }} />
    </svg>
  );
}

export function Shell({ user, children }: { user: ShellUser; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(user.collapsed);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const [q, setQ] = useState("");
  const [unread, setUnread] = useState(0);
  const [light, setLight] = useState(false);
  const [menu, setMenu] = useState(false);
  const health = useHealth();
  const [installOpen, setInstallOpen] = useState(false);
  const deskScroll = useRef<HTMLDivElement>(null);
  const mobileScroll = useRef<HTMLDivElement>(null);

  useEffect(() => { setLight(document.documentElement.classList.contains("light")); }, []);
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    if (qs.get("install") === "1") { setInstallOpen(true); qs.delete("install"); history.replaceState(null, "", window.location.pathname + (qs.toString() ? `?${qs}` : "")); }
  }, []);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = (e.target as HTMLElement)?.closest?.("button, a.btn, .tile-3d, .chip-3d, .list-row") as HTMLElement | null;
      if (!el || (el as HTMLButtonElement).disabled) return;
      const r = el.getBoundingClientRect();
      const size = Math.max(r.width, r.height);
      const span = document.createElement("span");
      span.className = "ripple";
      span.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      el.style.overflow = "hidden";
      el.appendChild(span);
      setTimeout(() => span.remove(), 700);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);
  useEffect(() => { setMobile(false); setMenu(false); }, [path]);
  useEffect(() => {
    const load = () => unreadCount().then((r) => r.ok && setUnread(r.data)).catch(() => undefined);
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [path]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); } if (e.key === "Escape") setPalette(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const toggleTheme = () => {
    const next = !light;
    setLight(next);
    document.documentElement.classList.toggle("light", next);
    localStorage.setItem("snx-theme", next ? "light" : "dark");
    void savePreferences({ theme: next ? "light" : "dark" });
  };
  const toggleCollapse = () => { setCollapsed(!collapsed); void savePreferences({ sidebarCollapsed: !collapsed }); };
  const logout = async () => { await logoutAction().catch(() => null); setToken(null); router.replace("/auth/login"); };
  const results = NAV.filter((n) => n.label.toLowerCase().includes(q.toLowerCase()));
  const current = NAV.find((n) => path === n.href || path.startsWith(n.href + "/"));
  const avgLatency = health.pts.length ? Math.round(health.pts.reduce((a, b) => a + b, 0) / health.pts.length) : null;

  const sidebar = (isMobile: boolean) => {
    const small = collapsed && !isMobile;
    return (
      <>
        <div ref={isMobile ? mobileScroll : deskScroll} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        <svg className="pointer-events-none absolute inset-0 -z-0 h-full w-full opacity-70" preserveAspectRatio="none" viewBox="0 0 300 1000" aria-hidden>
          <defs><linearGradient id="streak" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#a855f7" stopOpacity="0" /><stop offset=".5" stopColor="#c084fc" /><stop offset="1" stopColor="#22d3ee" stopOpacity="0" /></linearGradient></defs>
          <path className="side-streak" d="M-20 180 C 120 120, 200 40, 330 -10" stroke="url(#streak)" strokeWidth="2" fill="none" />
          <path className="side-streak" style={{ animationDelay: "-3s" }} d="M-30 980 C 120 900, 230 760, 330 720" stroke="url(#streak)" strokeWidth="2" fill="none" />
          <path className="side-streak" style={{ animationDelay: "-5s", animationDuration: "9s" }} d="M330 520 C 240 600, 160 700, 300 1010" stroke="url(#streak)" strokeWidth="1.5" fill="none" />
        </svg>
        <div className={cx("relative px-5 pb-4 pt-6", small && "px-0")}>
          <div className="flex justify-center"><Logo small={small} /></div>
          {!small && (
            <motion.div initial={{ opacity: 0, y: 14, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.15, type: "spring", damping: 16 }} whileTap={{ scale: 0.97 }}
              className="mt-5 flex items-center gap-3 rounded-[1.25rem] border-[1.5px] p-3.5" style={{ borderColor: "color-mix(in srgb, var(--accent) 40%, transparent)", background: "linear-gradient(135deg, color-mix(in srgb, var(--accent) 16%, rgba(10,8,30,.8)), rgba(8,7,26,.7))", boxShadow: "0 10px 30px -18px var(--accent), inset 0 1px 0 rgba(255,255,255,.06)" }}>
              <Avatar user={user} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{user.name}</div>
                <div className="flex items-center gap-1.5 text-[0.7rem] text-ok"><span className="live-dot size-1.5 rounded-full bg-ok" style={{ color: "var(--ok)" }} />{user.role === "owner" ? "Owner" : "Administrator"}</div>
              </div>
              {user.role === "owner" && <motion.span animate={{ rotate: [0, -10, 10, 0], y: [0, -2, 0] }} transition={{ repeat: Infinity, duration: 3, repeatDelay: 1.5 }}><Crown className="size-5 text-warn drop-shadow-[0_0_6px_rgba(251,191,36,.7)]" /></motion.span>}
            </motion.div>
          )}
        </div>
        <nav className="flex flex-col gap-2.5 px-3.5 pb-3">
          {(["main", "manage", "system"] as const).map((g, gi) => (
            <div key={g} className="flex flex-col gap-2.5">
              {gi > 0 && (small ? <div className="mx-auto my-2 h-px w-8 bg-[var(--line-hi)]" /> : <div className="nav-divider"><span /></div>)}
              {NAV.filter((n) => n.group === g).map((n, i) => {
                const active = path === n.href || path.startsWith(n.href + "/");
                const Icon = n.icon;
                return (
                  <motion.div key={n.href} initial={{ opacity: 0, x: -36, rotateY: 25 }} whileInView={{ opacity: 1, x: 0, rotateY: 0 }}
                    viewport={{ once: true, amount: 0.4, root: isMobile ? mobileScroll : deskScroll }}
                    transition={{ type: "spring", damping: 18, stiffness: 180, delay: Math.min(i, 6) * 0.045 }} style={{ transformPerspective: 800 }}>
                    <Link href={n.href} title={small ? n.label : undefined} className={cx("nav-tile", active && "active", small && "compact")} data-anim={n.anim} style={{ ["--c" as string]: n.color, ["--c2" as string]: n.color2, animationDelay: `${-i * 0.7}s` }}>
                      <span className="nav-icon"><Icon className="size-[22px]" strokeWidth={2.1} /></span>
                      {!small && <span className="nav-label">{n.label}</span>}
                      {!small && n.badge && <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "linear-gradient(135deg, #4f46e5, #a855f7)", boxShadow: "0 0 14px -2px #8b5cf6, inset 0 1px 0 rgba(255,255,255,.35)" }}>{n.badge}</span>}
                      {!small && <ChevronRight className="nav-chev size-[18px] shrink-0 !ml-0" />}
                    </Link>
                  </motion.div>
                );
              })}
            </div>
          ))}
          {small ? <div className="mx-auto my-2 h-px w-8 bg-[var(--line-hi)]" /> : <div className="nav-divider"><span /></div>}
          <motion.div initial={{ opacity: 0, x: -36, rotateY: 25 }} whileInView={{ opacity: 1, x: 0, rotateY: 0 }} viewport={{ once: true, amount: 0.4, root: isMobile ? mobileScroll : deskScroll }}
            transition={{ type: "spring", damping: 18, stiffness: 180 }} style={{ transformPerspective: 800 }}>
            <button type="button" onClick={() => setInstallOpen(true)} title={small ? "Download app" : undefined} className={cx("nav-tile w-full text-left", small && "compact")} data-anim="download"
              style={{ ["--c" as string]: "#10b981", ["--c2" as string]: "#06b6d4" }}>
              <span className="nav-icon"><Download className="size-[22px]" strokeWidth={2.2} /></span>
              {!small && <span className="nav-label font-bold tracking-[0.12em]">DOWNLOAD</span>}
              {!small && <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "linear-gradient(135deg, #059669, #06b6d4)", boxShadow: "0 0 14px -2px #10b981, inset 0 1px 0 rgba(255,255,255,.35)" }}>APP</span>}
              {!small && <ChevronRight className="nav-chev size-[18px] shrink-0 !ml-0" />}
            </button>
          </motion.div>
        </nav>
        {!small && (
          <div className="mt-auto space-y-3 px-3 pb-3 pt-2">
            <div className="glass overflow-hidden p-3.5">
              <div className="flex items-center justify-between text-xs font-bold"><span className="flex items-center gap-2"><Activity className="size-3.5 text-ok" />System Status</span><span className="text-dim">{avgLatency !== null ? `${avgLatency} ms` : "…"}</span></div>
              <div className={cx("mt-1 flex items-center gap-1.5 text-[0.7rem]", health.ok === false ? "text-bad" : "text-ok")}><span className="live-dot size-1.5 rounded-full" style={{ background: "currentColor", color: "inherit" }} />{health.ok === false ? "Server unreachable" : health.ok ? "All Systems Online" : "Checking…"}</div>
              <Sparkline pts={health.pts} color={health.ok === false ? "#fb7185" : "#34d399"} />
            </div>
            <Link href="/hosting" className="group relative block overflow-hidden rounded-2xl border border-line">
              <img src="/promo.jpg" alt="" className="h-28 w-full object-cover transition duration-700 group-hover:scale-110" />
              <div className="absolute inset-0" style={{ background: "linear-gradient(0deg, rgba(5,4,20,.95), rgba(5,4,20,.2))" }} />
              <div className="absolute inset-x-0 bottom-0 p-3 text-center">
                <div className="text-[0.72rem] font-black tracking-[0.18em] text-white">BUILD · DEPLOY · GROW</div>
                <span className="btn btn-primary btn-sm btn-pill mt-2">Deploy now <ArrowRight className="size-3.5" /></span>
              </div>
            </Link>
            <div className="flex items-center justify-between rounded-2xl border border-line px-3.5 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-muted">{light ? <Sun className="size-4" /> : <Moon className="size-4" />}{light ? "Light Mode" : "Dark Mode"}</span>
              <button onClick={toggleTheme} aria-label="Toggle theme" className={cx("relative h-6 w-11 rounded-full transition", !light ? "bg-accent shadow-[0_0_14px_-2px_var(--accent)]" : "bg-[var(--panel-hi)]")}>
                <motion.span layout className="absolute top-0.5 size-5 rounded-full bg-white shadow" style={{ left: !light ? 22 : 2 }} />
              </button>
            </div>
          </div>
        )}
        </div>
        <div className="border-t border-line p-3.5">
          <button onClick={toggleCollapse} className={cx("nav-tile w-full text-left", small && "compact")} data-anim="slide" style={{ ["--c" as string]: "#94a3b8", ["--c2" as string]: "#6366f1" }}>
            <span className="nav-icon">{small ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}</span>
            {!small && <span className="nav-label">Collapse</span>}
          </button>
        </div>
      </>
    );
  };

  const sideBg = { background: "linear-gradient(180deg, color-mix(in srgb, var(--bg2) 92%, transparent), color-mix(in srgb, var(--bg) 92%, transparent))", backdropFilter: "blur(24px)" };

  return (
    <UIProvider>
      <div className="flex min-h-screen">
        <motion.aside animate={{ width: collapsed ? 92 : 300 }} transition={{ type: "spring", damping: 30, stiffness: 260 }}
          className="sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line lg:flex" style={sideBg}>
          <div className="pointer-events-none absolute inset-y-0 right-0 w-px" style={{ background: "linear-gradient(180deg, transparent, var(--accent), transparent)" }} />
          {sidebar(false)}
        </motion.aside>

        <AnimatePresence>
          {mobile && (
            <>
              <motion.div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobile(false)} />
              <motion.aside initial={{ x: -320 }} animate={{ x: 0 }} exit={{ x: -320 }} transition={{ type: "spring", damping: 30, stiffness: 300 }}
                className="fixed inset-y-0 left-0 z-50 flex w-[306px] max-w-[88vw] flex-col border-r border-line lg:hidden" style={{ ...sideBg, background: "var(--panel-solid)" }}>
                {sidebar(true)}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-[72px] items-center gap-3 border-b border-line px-4 sm:px-6" style={{ background: "color-mix(in srgb, var(--bg) 62%, transparent)", backdropFilter: "blur(20px) saturate(160%)" }}>
            <button className="btn btn-ghost btn-icon lg:hidden" onClick={() => setMobile(true)} aria-label="Menu"><Menu className="size-5" /></button>
            <button onClick={() => setPalette(true)} className="group flex h-11 w-full max-w-lg items-center gap-3 rounded-2xl border border-line px-4 text-sm text-dim transition hover:border-[var(--line-hi)] hover:shadow-[0_0_24px_-12px_var(--accent)]" style={{ background: "color-mix(in srgb, var(--panel-solid) 70%, transparent)" }}>
              <Search className="size-4 transition group-hover:text-accent" /><span className="flex-1 text-left">Search anything…</span><kbd className="hidden rounded-lg border border-line px-2 py-0.5 text-[0.65rem] sm:block">Ctrl + K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              <Link href="/live-update" className="hidden items-center gap-2 rounded-2xl border px-3.5 py-2 text-sm font-bold sm:flex" style={{ borderColor: "color-mix(in srgb, var(--accent) 55%, transparent)", background: "linear-gradient(135deg, color-mix(in srgb, var(--accent) 22%, transparent), color-mix(in srgb, var(--accent-3) 12%, transparent))", boxShadow: "0 0 22px -8px var(--accent)" }}>
                <Sparkles className="size-4 text-accent" /> AI
              </Link>
              <Link href="/notifications" className="btn btn-ghost btn-icon relative" aria-label="Notifications">
                <Bell className="size-[19px]" />
                {unread > 0 && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute -right-0.5 -top-0.5 grid min-w-[19px] place-items-center rounded-full px-1 text-[0.62rem] font-bold text-white" style={{ background: "linear-gradient(135deg, #f43f5e, #ec4899)", boxShadow: "0 0 12px #f43f5e" }}>{unread > 99 ? "99+" : unread}</motion.span>}
              </Link>
              <button className="btn btn-ghost btn-icon hidden sm:inline-flex" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => undefined))} aria-label="Fullscreen"><Maximize className="size-[18px]" /></button>
              <div className="relative">
                <button onClick={() => setMenu(!menu)} className="flex items-center gap-2.5 rounded-2xl py-1 pl-1 pr-2 transition hover:bg-[var(--panel-hi)]">
                  <Avatar user={user} size={36} />
                  <div className="hidden text-left leading-tight md:block">
                    <div className="text-sm font-bold">{user.name}</div>
                    <div className="flex items-center gap-1 text-[0.68rem] text-ok"><span className="size-1.5 rounded-full bg-ok" />{user.role === "owner" ? "Owner" : "Admin"}</div>
                  </div>
                  <ChevronDown className={cx("hidden size-4 text-muted transition md:block", menu && "rotate-180")} />
                </button>
                <AnimatePresence>
                  {menu && (
                    <motion.div initial={{ opacity: 0, y: -8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.96 }} className="glass absolute right-0 mt-2 w-52 p-1.5">
                      <div className="border-b border-line px-3 py-2 text-xs text-dim">@{user.username}</div>
                      <Link href="/settings" className="mt-1 flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-[var(--panel-hi)]"><Settings className="size-4" /> Settings</Link>
                      <button onClick={toggleTheme} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-[var(--panel-hi)]">{light ? <Moon className="size-4" /> : <Sun className="size-4" />}{light ? "Dark mode" : "Light mode"}</button>
                      <button onClick={logout} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-bad hover:bg-[var(--panel-hi)]"><LogOut className="size-4" /> Logout</button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </header>
          <main className="page-theme mx-auto w-full max-w-[1560px] flex-1 p-4 sm:p-6 lg:p-8"
            style={{ ["--pc" as string]: current?.color ?? "#a855f7", ["--pc2" as string]: current?.color2 ?? "#6366f1" }}>{children}</main>
        </div>
      </div>

      <InstallModal open={installOpen} onClose={() => setInstallOpen(false)} />
      <AnimatePresence>
        {palette && (
          <motion.div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setPalette(false)}>
            <motion.div onClick={(e) => e.stopPropagation()} initial={{ scale: 0.94, y: -14 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0 }} className="glass neon-ring w-full max-w-xl overflow-hidden">
              <div className="flex items-center gap-3 border-b border-line px-5"><Search className="size-5 text-accent" />
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a section…" className="h-16 flex-1 bg-transparent text-base outline-none"
                  onKeyDown={(e) => { if (e.key === "Enter" && results[0]) { router.push(results[0].href); setPalette(false); setQ(""); } }} />
                <kbd className="rounded-lg border border-line px-2 py-0.5 text-[0.65rem] text-dim">ESC</kbd>
              </div>
              <div className="max-h-96 overflow-y-auto p-2">
                {results.map((n, i) => (
                  <motion.button key={n.href} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.02 }} onClick={() => { router.push(n.href); setPalette(false); setQ(""); }} className="list-row w-full text-left text-sm">
                    <span className="icon-tile size-8" style={{ ["--c" as string]: n.color }}><n.icon className="size-4" /></span>{n.label}<ArrowRight className="ml-auto size-4 text-dim" />
                  </motion.button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </UIProvider>
  );
}
