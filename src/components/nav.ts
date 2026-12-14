import {
  LayoutDashboard, Server, FolderKanban, Sparkles, Rocket, Link2, MonitorPlay, Globe, KeyRound, BarChart3, Bell, ScrollText,
  ShieldCheck, DatabaseBackup, Settings, type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; color: string; color2: string; anim: string; group: "main" | "manage" | "system"; badge?: string };

export const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, color: "#a855f7", color2: "#6366f1", anim: "pulse", group: "main" },
  { href: "/hosting", label: "Hosting Center", icon: Server, color: "#06b6d4", color2: "#3b82f6", anim: "blink", group: "main" },
  { href: "/projects", label: "Projects", icon: FolderKanban, color: "#ec4899", color2: "#f43f5e", anim: "bounce", group: "main" },
  { href: "/live-update", label: "Live Update", icon: Sparkles, color: "#c084fc", color2: "#ec4899", anim: "twinkle", group: "main", badge: "AI" },
  { href: "/deployment", label: "Deployment", icon: Rocket, color: "#3b82f6", color2: "#8b5cf6", anim: "launch", group: "main" },
  { href: "/connect", label: "Connect Project", icon: Link2, color: "#f59e0b", color2: "#f97316", anim: "swing", group: "main" },
  { href: "/preview", label: "Live Preview", icon: MonitorPlay, color: "#10b981", color2: "#06b6d4", anim: "flicker", group: "main" },
  { href: "/domains", label: "Domain Management", icon: Globe, color: "#0ea5e9", color2: "#6366f1", anim: "globe", group: "manage" },
  { href: "/api-vault", label: "API Vault", icon: KeyRound, color: "#f59e0b", color2: "#ef4444", anim: "key", group: "manage" },
  { href: "/analytics", label: "Analytics", icon: BarChart3, color: "#6366f1", color2: "#22d3ee", anim: "bars", group: "manage" },
  { href: "/notifications", label: "Notifications", icon: Bell, color: "#f43f5e", color2: "#f59e0b", anim: "ring", group: "manage" },
  { href: "/activity", label: "Activity Logs", icon: ScrollText, color: "#14b8a6", color2: "#22c55e", anim: "scroll", group: "system" },
  { href: "/security", label: "Security Center", icon: ShieldCheck, color: "#22c55e", color2: "#14b8a6", anim: "shield", group: "system" },
  { href: "/backup", label: "Backup & Restore", icon: DatabaseBackup, color: "#8b5cf6", color2: "#3b82f6", anim: "spinrev", group: "system" },
  { href: "/settings", label: "Settings", icon: Settings, color: "#64748b", color2: "#a855f7", anim: "gear", group: "system" },
];

export const navFor = (path: string) => NAV.find((n) => path === n.href || path.startsWith(n.href + "/"));
