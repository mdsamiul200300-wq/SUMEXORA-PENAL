"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { getMeAction } from "@/lib/client/auth";
import { getToken, tokenSource } from "@/lib/rpc-client";
import { Shell, type ShellUser } from "./shell";

export function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getToken(); // consume a #snx= hand-off token before the first request
    let framed = false;
    try { framed = window.self !== window.top; } catch { framed = true; }
    getMeAction({ source: tokenSource(), path: location.pathname, framed })
      .then((r) => {
        if (!alive) return;
        if (!r.ok) { setError(r.error ?? "Could not load session"); return; }
        if (r.state === "ok") setUser(r.user as ShellUser);
        else if (r.state === "anonymous") router.replace(getToken() ? "/auth/login?reason=session" : "/auth/login");
        else router.replace(r.state === "two-factor" ? "/auth/two-factor" : "/auth/pending");
      })
      .catch(() => alive && setError("Cannot reach the server. Check your connection and retry."));
    return () => { alive = false; };
  }, [router]);

  if (user) return <Shell user={user}>{children}</Shell>;
  return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <motion.img src="/logo.svg" alt="" className="size-14 rounded-2xl" animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 1.6 }} />
        {error ? (
          <>
            <p className="text-sm text-bad">{error}</p>
            <button className="btn btn-primary" onClick={() => location.reload()}>Retry</button>
          </>
        ) : <p className="text-xs tracking-[0.3em] text-muted">LOADING</p>}
      </div>
    </div>
  );
}
