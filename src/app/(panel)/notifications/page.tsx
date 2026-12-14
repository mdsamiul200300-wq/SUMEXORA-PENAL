"use client";
import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, CheckCheck, Trash2, Rocket, TimerOff, KeyRound, ShieldAlert, DatabaseBackup, Sparkles, Info, ArrowRight } from "lucide-react";
import { listNotifications, notificationAction } from "@/lib/client/system";
import { Card, PageHeader, useLoad, useUI, Empty, Loading, Tabs, timeAgo, cx } from "@/components/ui";

const ICON: Record<string, typeof Bell> = { deployment: Rocket, expiration: TimerOff, api: KeyRound, security: ShieldAlert, backup: DatabaseBackup, ai: Sparkles };
const LEVEL: Record<string, string> = { success: "var(--ok)", error: "var(--bad)", warning: "var(--warn)", info: "var(--accent-2)" };

export default function Notifications() {
  const { act } = useUI();
  const [filter, setFilter] = useState("all");
  const { data, loading, reload } = useLoad(() => listNotifications(filter), [filter]);
  const tabs = [{ id: "all", label: "All" }, { id: "unread", label: "Unread" }, { id: "deployment", label: "Deployments" }, { id: "expiration", label: "Expiration" }, { id: "api", label: "API" }, { id: "security", label: "Security" }, { id: "backup", label: "Backups" }, { id: "ai", label: "AI" }];
  const run = async (id: string | "all", a: "read" | "delete") => { if (await act(notificationAction(id, a))) reload(); };
  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" actions={<><button className="btn" onClick={() => run("all", "read")}><CheckCheck className="size-4" />Mark all read</button><button className="btn" onClick={() => run("all", "delete")}><Trash2 className="size-4" />Clear</button></>} />
      <Tabs tabs={tabs} value={filter} onChange={setFilter} />
      <Card>
        {loading || !data ? <Loading /> : data.length === 0 ? <Empty icon={<Bell className="size-6" />} title="You're all caught up" /> : (
          <ul className="space-y-2">
            <AnimatePresence initial={false}>
              {data.map((n) => {
                const I = ICON[n.type] ?? Info;
                return (
                  <motion.li key={n.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 40 }}
                    onClick={() => !n.read && run(n.id, "read")} className={cx("group flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition", n.read ? "border-transparent opacity-70" : "border-line bg-[var(--panel-hi)]")}>
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${LEVEL[n.level]} 15%, transparent)`, color: LEVEL[n.level] }}><I className="size-[18px]" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><span className="font-medium">{n.title}</span>{!n.read && <span className="size-2 rounded-full bg-accent live-dot" />}</div>
                      <div className="break-words text-sm text-muted">{n.message}</div>
                      <div className="mt-1 text-xs text-dim">{timeAgo(n.createdAt)}</div>
                    </div>
                    {n.link && <Link href={n.link} onClick={(e) => e.stopPropagation()} className="btn btn-sm btn-ghost btn-icon"><ArrowRight className="size-4" /></Link>}
                    <button onClick={(e) => { e.stopPropagation(); run(n.id, "delete"); }} className="btn btn-sm btn-ghost btn-icon opacity-0 group-hover:opacity-100"><Trash2 className="size-4" /></button>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </Card>
    </div>
  );
}
