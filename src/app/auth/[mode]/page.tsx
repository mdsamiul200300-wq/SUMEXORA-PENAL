"use client";
import { Suspense, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { Eye, EyeOff, Loader2, Mail, ShieldCheck, Lock, User, AtSign, CheckCircle2, AlertCircle, KeyRound } from "lucide-react";
import {
  loginAction, registerAction, forgotPasswordAction, resetPasswordAction, verifyEmailAction, verifyTwoFactorAction, resendVerificationAction, logoutAction,
} from "@/lib/client/auth";
import { setToken, enterPanel, getToken } from "@/lib/rpc-client";
import { getMeAction } from "@/lib/client/auth";

function Input({ icon, type = "text", ...p }: { icon: ReactNode; type?: string; value: string; onChange: (v: string) => void; placeholder: string; autoComplete?: string }) {
  const [show, setShow] = useState(false);
  const isPw = type === "password";
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim">{icon}</span>
      <input className="input h-12 pl-11 pr-11" type={isPw && show ? "text" : type} value={p.value} onChange={(e) => p.onChange(e.target.value)} placeholder={p.placeholder} autoComplete={p.autoComplete} required />
      {isPw && (
        <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-dim hover:text-fg" aria-label="Toggle password">
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      )}
    </div>
  );
}

function Msg({ kind, children }: { kind: "error" | "ok"; children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${kind === "error" ? "border-bad/30 bg-bad/10 text-bad" : "border-ok/30 bg-ok/10 text-ok"}`}>
      {kind === "error" ? <AlertCircle className="mt-0.5 size-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" />}<div className="break-words">{children}</div>
    </motion.div>
  );
}

function AuthForm() {
  const { mode } = useParams<{ mode: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const [f, setF] = useState({ name: "", username: "", email: "", identifier: "", password: "", confirm: "", code: "" });
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<ReactNode>(null);
  const [unverified, setUnverified] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    if (mode !== "login" && mode !== "register") return;
    if (sp.get("reason") === "session") { setToken(null); setError("Your session was not accepted by the server. Please sign in again — if this repeats, tell support the time it happened."); return; }
    const t = getToken();
    if (!t) return;
    getMeAction().then((r) => { if (r.ok && r.state === "ok") enterPanel(t); }).catch(() => undefined);
  }, [mode, sp]);

  useEffect(() => {
    if (mode !== "verify") return;
    verifyEmailAction(sp.get("token") ?? "").then((r) => {
      if (r.ok) setOk(r.owner ? "Email verified. You are the platform owner — sign in to continue." : "Email verified. An administrator must grant you access before you can use the panel.");
      else setError(r.error ?? "Verification failed");
    });
  }, [mode, sp]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setOk(null);
    try {
      if (mode === "login") {
        const r = await loginAction({ identifier: f.identifier, password: f.password, remember });
        if (!r.ok) { setError(r.error ?? "Login failed"); setUnverified(!!r.unverified); }
        else if (r.twoFactor) { setToken(String(r.token)); router.push("/auth/two-factor"); }
        else enterPanel(String(r.token));
      } else if (mode === "register") {
        const r = await registerAction({ name: f.name, username: f.username, email: f.email, password: f.password, confirm: f.confirm });
        if (!r.ok) setError(r.error ?? "Registration failed");
        else { setOk("Account created — opening admin panel…"); enterPanel(String(r.token)); }
      } else if (mode === "forgot") {
        const r = await forgotPasswordAction(f.email);
        if (!r.ok) setError(r.error ?? "Failed"); else setOk("If the email exists, a reset link has been sent.");
      } else if (mode === "reset") {
        const r = await resetPasswordAction(sp.get("token") ?? "", f.password, f.confirm);
        if (!r.ok) setError(r.error ?? "Failed"); else setOk("Password updated. You can sign in now.");
      } else if (mode === "two-factor") {
        const r = await verifyTwoFactorAction(f.code);
        if (!r.ok) setError(r.error ?? "Invalid code"); else enterPanel(getToken() ?? "");
      }
    } catch {
      setError("Cannot reach the server. Check your connection and try again.");
    } finally { setBusy(false); }
  };

  const resend = async () => {
    const r = await resendVerificationAction(f.identifier);
    if (r.ok && r.verifyUrl) setOk(<>Verify here: <a className="underline" href={String(r.verifyUrl)}>Verify account</a></>);
    else if (r.ok) setOk("Verification email sent."); else setError(r.error ?? "Failed");
  };

  const titles: Record<string, [string, string]> = {
    login: ["Welcome back", "Sign in to your command center"], register: ["Create account", "Join SUMNEXORA PANEL"],
    forgot: ["Recover access", "We'll email you a reset link"], reset: ["New password", "Choose a strong password"],
    verify: ["Email verification", ""], "two-factor": ["Two-factor authentication", "Enter the 6-digit code from your authenticator"],
    pending: ["Access pending", "Your account is verified but has no administrator permissions yet. The owner can grant access in Settings → Administrators."],
  };
  const [title, sub] = titles[mode] ?? titles.login;

  return (
    <motion.div key={mode} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }} className="glass neon-ring w-full max-w-md p-7 sm:p-9" style={{ background: "color-mix(in srgb, var(--panel-solid) 85%, transparent)" }}>
      <h1 className="text-2xl font-bold">{title}</h1>
      {sub && <p className="mt-1.5 text-sm text-muted">{sub}</p>}
      <form onSubmit={submit} className="mt-7 space-y-4">
        {error && <Msg kind="error">{error}{unverified && <> · <button type="button" className="underline" onClick={resend}>Resend verification</button></>}</Msg>}
        {ok && <Msg kind="ok">{ok}</Msg>}
        {mode === "login" && (
          <>
            <Input icon={<User className="size-4" />} value={f.identifier} onChange={set("identifier")} placeholder="Email or username" autoComplete="username" />
            <Input icon={<Lock className="size-4" />} type="password" value={f.password} onChange={set("password")} placeholder="Password" autoComplete="current-password" />
            <div className="flex items-center justify-between text-sm">
              <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-[var(--accent)]" /> Remember me</label>
              <Link href="/auth/forgot" className="text-accent hover:underline">Forgot password?</Link>
            </div>
          </>
        )}
        {mode === "register" && (
          <>
            <Input icon={<User className="size-4" />} value={f.name} onChange={set("name")} placeholder="Full name" autoComplete="name" />
            <Input icon={<AtSign className="size-4" />} value={f.username} onChange={set("username")} placeholder="Username" autoComplete="username" />
            <Input icon={<Mail className="size-4" />} type="email" value={f.email} onChange={set("email")} placeholder="Email" autoComplete="email" />
            <Input icon={<Lock className="size-4" />} type="password" value={f.password} onChange={set("password")} placeholder="Password (8+ characters)" autoComplete="new-password" />
            <Input icon={<Lock className="size-4" />} type="password" value={f.confirm} onChange={set("confirm")} placeholder="Confirm password" autoComplete="new-password" />
          </>
        )}
        {mode === "forgot" && <Input icon={<Mail className="size-4" />} type="email" value={f.email} onChange={set("email")} placeholder="Email" />}
        {mode === "reset" && (
          <>
            <Input icon={<Lock className="size-4" />} type="password" value={f.password} onChange={set("password")} placeholder="New password" autoComplete="new-password" />
            <Input icon={<Lock className="size-4" />} type="password" value={f.confirm} onChange={set("confirm")} placeholder="Confirm password" autoComplete="new-password" />
          </>
        )}
        {mode === "two-factor" && <Input icon={<KeyRound className="size-4" />} value={f.code} onChange={set("code")} placeholder="123456" autoComplete="one-time-code" />}
        {["login", "register", "forgot", "reset", "two-factor"].includes(mode) && (
          <button className="btn btn-primary h-12 w-full text-[0.95rem]" disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {{ login: "Sign in", register: "Create account", forgot: "Send reset link", reset: "Update password", "two-factor": "Verify" }[mode]}
          </button>
        )}
        {mode === "pending" && <button type="button" className="btn w-full" onClick={async () => { await logoutAction(); setToken(null); router.replace("/auth/login"); }}>Sign out</button>}
      </form>
      <div className="mt-6 text-center text-sm text-muted">
        {mode === "login" ? <>No account? <Link href="/auth/register" className="font-semibold text-accent hover:underline">Register</Link></>
          : mode !== "pending" && <Link href="/auth/login" className="font-semibold text-accent hover:underline">Back to sign in</Link>}
      </div>
    </motion.div>
  );
}

export default function AuthPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden lg:block">
        <img src="/hero.jpg" alt="" className="absolute inset-0 size-full object-cover" />
        <div className="absolute inset-0" style={{ background: "linear-gradient(90deg, transparent 40%, var(--bg)), linear-gradient(0deg, var(--bg), transparent 50%)" }} />
        <div className="absolute bottom-14 left-12 right-12">
          <div className="flex items-center gap-3"><img src="/logo.svg" alt="" className="size-12 rounded-2xl" /><div className="text-xl font-extrabold tracking-[0.14em]">SUMNEXORA <span className="text-accent">PANEL</span></div></div>
          <h2 className="mt-6 text-4xl font-bold leading-tight"><span className="gradient-text">One panel.</span><br />Every deployment.</h2>
          <p className="mt-3 flex gap-4 text-sm font-semibold tracking-[0.2em] text-muted">CREATE <span className="text-accent">•</span> MANAGE <span className="text-accent">•</span> DEPLOY <span className="text-accent">•</span> CONTROL</p>
        </div>
      </div>
      <div className="flex flex-col items-center justify-center gap-6 p-5">
        <div className="flex items-center gap-3 lg:hidden"><img src="/logo.svg" alt="" className="size-11 rounded-xl" /><span className="font-extrabold tracking-[0.14em]">SUMNEXORA <span className="text-accent">PANEL</span></span></div>
        <Suspense fallback={<Loader2 className="size-6 animate-spin text-accent" />}><AuthForm /></Suspense>
        <p className="flex items-center gap-1.5 text-xs text-dim"><ShieldCheck className="size-3.5" /> Encrypted sessions · scrypt password hashing · 2FA</p>
      </div>
    </div>
  );
}
