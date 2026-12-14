"use server";
import { db } from "@/db";
import { users, loginHistory, sessions, systemSettings } from "@/db/schema";
import { eq, or, and, gt, sql } from "drizzle-orm";
import { hashPassword, verifyPassword, randomToken, sha256, decrypt, verifyTotp } from "@/lib/crypto";
import { createSession, destroySession, getSession, PERMISSIONS } from "@/lib/auth";
import { getClientInfo, logActivity, rateLimit, sendEmail, getPanelUrl, notify, getSettings } from "@/lib/core";

type R = { ok: boolean; error?: string; [k: string]: unknown };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
function pwError(pw: string) {
  if (!pw || pw.length < 8) return "Password must be at least 8 characters";
  return null;
}
const ownerExists = async () => (await db.select({ id: users.id }).from(users).where(eq(users.role, "owner")).limit(1)).length > 0;

export async function registerAction(input: { name: string; username: string; email: string; password: string; confirm: string }): Promise<R> {
  const { ip } = await getClientInfo();
  if (!(await rateLimit(`register:${ip}`, 5, 3600))) return { ok: false, error: "Too many registrations from this IP. Try later." };
  const name = input.name?.trim(), username = input.username?.trim().toLowerCase(), email = input.email?.trim().toLowerCase();
  if (!name || name.length < 2) return { ok: false, error: "Full name is required" };
  if (!USER_RE.test(username)) return { ok: false, error: "Username: 3–32 letters, numbers, . _ -" };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email" };
  const pe = pwError(input.password);
  if (pe) return { ok: false, error: pe };
  if (input.password !== input.confirm) return { ok: false, error: "Passwords do not match" };
  const exists = await db.select({ id: users.id }).from(users).where(or(eq(users.email, email), eq(users.username, username))).limit(1);
  if (exists.length) return { ok: false, error: "Email or username already registered" };
  // No email verification: the account is active immediately. The first account becomes the platform owner;
  // later accounts are signed in but need the owner to grant administrator access (Settings → Administrators).
  const makeOwner = !(await ownerExists());
  const [u] = await db.insert(users).values({
    name, username, email, passwordHash: await hashPassword(input.password), emailVerifiedAt: new Date(),
    role: makeOwner ? "owner" : "user", permissions: makeOwner ? PERMISSIONS.map((p) => p.id) : [],
  }).returning();
  const token = await createSession(u.id, true);
  const { userAgent } = await getClientInfo();
  await db.insert(loginHistory).values({ userId: u.id, identifier: username, ip, userAgent, success: true, reason: "registration" });
  await logActivity({ actorId: u.id, actorName: username, category: "auth", action: makeOwner ? "Account registered — platform owner" : "Account registered" });
  if (!makeOwner) await notify({ type: "security", title: "New account registered", message: `${username} registered and is awaiting administrator approval.`, link: "/settings?tab=admins" });
  return { ok: true, owner: makeOwner, token };
}

export async function verifyEmailAction(token: string): Promise<R> {
  if (!token) return { ok: false, error: "Missing token" };
  const [u] = await db.select().from(users).where(eq(users.verifyTokenHash, sha256(token)));
  if (!u) return { ok: false, error: "Invalid or already used verification link" };
  const makeOwner = !(await ownerExists());
  await db.update(users).set({
    emailVerifiedAt: new Date(), verifyTokenHash: null,
    ...(makeOwner ? { role: "owner", permissions: PERMISSIONS.map((p) => p.id) } : {}),
  }).where(eq(users.id, u.id));
  await logActivity({ actorId: u.id, actorName: u.username, category: "auth", action: makeOwner ? "Email verified — became platform owner" : "Email verified" });
  if (!makeOwner) await notify({ type: "security", title: "New verified account", message: `${u.username} verified their email and is awaiting administrator approval.`, link: "/settings?tab=admins" });
  return { ok: true, owner: makeOwner, token };
}

export async function resendVerificationAction(identifier: string): Promise<R> {
  const { ip } = await getClientInfo();
  if (!(await rateLimit(`resend:${ip}`, 3, 900))) return { ok: false, error: "Too many requests" };
  const id = identifier.trim().toLowerCase();
  const [u] = await db.select().from(users).where(or(eq(users.email, id), eq(users.username, id)));
  if (!u || u.emailVerifiedAt) return { ok: true };
  const token = randomToken(32);
  await db.update(users).set({ verifyTokenHash: sha256(token) }).where(eq(users.id, u.id));
  const link = `${await getPanelUrl()}/auth/verify?token=${token}`;
  const sent = await sendEmail(u.email, "Verify your SUMNEXORA account", `<p>Verify: <a href="${link}">${link}</a></p>`);
  if (!sent.ok && !(await ownerExists())) return { ok: true, verifyUrl: link };
  return sent.ok ? { ok: true } : { ok: false, error: sent.error };
}

export async function loginAction(input: { identifier: string; password: string; remember: boolean }): Promise<R> {
  const { ip, userAgent } = await getClientInfo();
  const identifier = input.identifier?.trim().toLowerCase();
  if (!identifier || !input.password) return { ok: false, error: "Enter your credentials" };
  if (!(await rateLimit(`login:${ip}`, 20, 600)) || !(await rateLimit(`login-id:${identifier}`, 8, 600)))
    return { ok: false, error: "Too many attempts. Please wait 10 minutes." };
  const [u] = await db.select().from(users).where(or(eq(users.email, identifier), eq(users.username, identifier)));
  const valid = u ? await verifyPassword(input.password, u.passwordHash) : false;
  const fail = async (reason: string) => {
    await db.insert(loginHistory).values({ userId: u?.id ?? null, identifier, ip, userAgent, success: false, reason });
    const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(loginHistory).where(and(eq(loginHistory.identifier, identifier), eq(loginHistory.success, false), gt(loginHistory.createdAt, new Date(Date.now() - 900_000))));
    if (Number(n) === 5) await notify({ type: "security", level: "warning", title: "Failed login spike", message: `5 failed logins for "${identifier}" from ${ip}`, link: "/security" });
  };
  if (!u || !valid) { await fail("invalid credentials"); return { ok: false, error: "Invalid email/username or password" }; }
  if (u.disabled) { await fail("disabled"); return { ok: false, error: "Account disabled" }; }
  if (!u.emailVerifiedAt || (u.role !== "owner" && !(await ownerExists()))) {
    // Email verification is disabled: activate legacy unverified accounts, and promote to owner if none exists yet.
    const promote = !(await ownerExists());
    await db.update(users).set({ emailVerifiedAt: u.emailVerifiedAt ?? new Date(), verifyTokenHash: null, ...(promote ? { role: "owner", permissions: PERMISSIONS.map((p) => p.id) } : {}) }).where(eq(users.id, u.id));
  }
  if (u.totpEnabled) {
    const token = await createSession(u.id, input.remember, true);
    return { ok: true, twoFactor: true, token };
  }
  const token = await createSession(u.id, input.remember);
  await db.insert(loginHistory).values({ userId: u.id, identifier, ip, userAgent, success: true });
  await logActivity({ actorId: u.id, actorName: u.username, category: "auth", action: "Login" });
  return { ok: true, token };
}

export async function verifyTwoFactorAction(code: string): Promise<R> {
  const s = await getSession();
  if (!s || !s.session.pending2fa) return { ok: false, error: "Session expired. Log in again." };
  const { ip, userAgent } = await getClientInfo();
  if (!(await rateLimit(`2fa:${s.session.id}`, 6, 600))) return { ok: false, error: "Too many attempts" };
  if (!s.user.totpSecretEnc || !verifyTotp(decrypt(s.user.totpSecretEnc), code)) {
    await db.insert(loginHistory).values({ userId: s.user.id, identifier: s.user.username, ip, userAgent, success: false, reason: "invalid 2fa code" });
    return { ok: false, error: "Invalid code" };
  }
  await db.update(sessions).set({ pending2fa: false }).where(eq(sessions.id, s.session.id));
  await db.insert(loginHistory).values({ userId: s.user.id, identifier: s.user.username, ip, userAgent, success: true, reason: "2fa" });
  await logActivity({ actorId: s.user.id, actorName: s.user.username, category: "auth", action: "Login (2FA)" });
  return { ok: true };
}

export async function logoutAction(): Promise<R> {
  const s = await getSession();
  if (s) await logActivity({ actorId: s.user.id, actorName: s.user.username, category: "auth", action: "Logout" });
  await destroySession();
  return { ok: true };
}

export async function forgotPasswordAction(email: string): Promise<R> {
  const { ip } = await getClientInfo();
  if (!(await rateLimit(`forgot:${ip}`, 5, 900))) return { ok: false, error: "Too many requests" };
  const [u] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!u) return { ok: true };
  const token = randomToken(32);
  await db.update(users).set({ resetTokenHash: sha256(token), resetExpiresAt: new Date(Date.now() + 3600_000) }).where(eq(users.id, u.id));
  const link = `${await getPanelUrl()}/auth/reset?token=${token}`;
  const sent = await sendEmail(u.email, "Reset your SUMNEXORA password", `<p>Reset link (valid 1 hour): <a href="${link}">${link}</a></p>`);
  if (!sent.ok) return { ok: false, error: sent.error };
  await logActivity({ actorId: u.id, actorName: u.username, category: "auth", action: "Password reset requested" });
  return { ok: true };
}

export async function resetPasswordAction(token: string, password: string, confirm: string): Promise<R> {
  const pe = pwError(password);
  if (pe) return { ok: false, error: pe };
  if (password !== confirm) return { ok: false, error: "Passwords do not match" };
  const [u] = await db.select().from(users).where(and(eq(users.resetTokenHash, sha256(token || "-")), gt(users.resetExpiresAt, new Date())));
  if (!u) return { ok: false, error: "Reset link invalid or expired" };
  await db.update(users).set({ passwordHash: await hashPassword(password), resetTokenHash: null, resetExpiresAt: null }).where(eq(users.id, u.id));
  await db.delete(sessions).where(eq(sessions.userId, u.id));
  await logActivity({ actorId: u.id, actorName: u.username, category: "security", action: "Password reset completed" });
  return { ok: true };
}

/** Current user for the client-side auth gate. */
export async function getMeAction(client?: { source?: string; path?: string; framed?: boolean }): Promise<R> {
  const s = await getSession();
  await recordAuthCheck(!!s, client).catch(() => undefined);
  if (!s) return { ok: true, state: "anonymous" };
  if (s.session.pending2fa) return { ok: true, state: "two-factor" };
  if (s.user.role !== "owner" && s.user.role !== "admin") return { ok: true, state: "pending" };
  const settings = await getSettings();
  return {
    ok: true, state: "ok",
    user: { name: s.user.name, username: s.user.username, role: s.user.role, avatarUrl: s.user.avatarUrl, collapsed: !!s.user.prefs.sidebarCollapsed, brand: settings.brandName },
  };
}

/** Keeps the last 40 panel auth checks (what token sources arrived) to diagnose login problems. */
async function recordAuthCheck(found: boolean, client?: { source?: string; path?: string; framed?: boolean }) {
  const { tokenContext } = await import("@/lib/token-context");
  const { cookies, headers } = await import("next/headers");
  const h = await headers();
  const entry = {
    at: new Date().toISOString(), found, path: client?.path, framed: client?.framed, clientStore: client?.source,
    bodyToken: !!tokenContext.getStore()?.token, cookie: !!(await cookies()).get("snx_session"), header: !!h.get("x-snx-session"),
    ua: (h.get("user-agent") ?? "").slice(0, 80),
  };
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, "auth_debug"));
  const list = [entry, ...((row?.value as unknown[]) ?? [])].slice(0, 40);
  await db.insert(systemSettings).values({ key: "auth_debug", value: list }).onConflictDoUpdate({ target: systemSettings.key, set: { value: list, updatedAt: new Date() } });
}
