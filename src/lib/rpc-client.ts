"use client";
// Client transport: sends the session token as a header so auth works even when cookies are blocked.
const KEY = "snx_token";
const WN = "snx-session:";
let memory: string | null = null;

function fromWindowName(): string | null {
  try { return typeof window !== "undefined" && window.name.startsWith(WN) ? window.name.slice(WN.length) : null; } catch { return null; }
}

/** Reads a token handed over in the URL hash (#snx=...) after login, then removes it from the address bar. */
function consumeHash(): string | null {
  try {
    const m = window.location.hash.match(/[#&]snx=([^&]+)/);
    if (!m) return null;
    const t = decodeURIComponent(m[1]);
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setToken(t);
    return t;
  } catch { return null; }
}

/**
 * Token lookup chain. Browsers that block third-party cookies inside iframes often block localStorage too,
 * so window.name (persists across reloads in the same frame) and memory are used as fallbacks.
 */
export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  const h = consumeHash();
  if (h) return h;
  let t: string | null = null;
  try { t = localStorage.getItem(KEY); } catch { /* blocked */ }
  if (!t) try { t = sessionStorage.getItem(KEY); } catch { /* blocked */ }
  return t || fromWindowName() || memory;
}

export function setToken(t: string | null) {
  memory = t;
  try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch { /* blocked */ }
  try { if (t) sessionStorage.setItem(KEY, t); else sessionStorage.removeItem(KEY); } catch { /* blocked */ }
  try { window.name = t ? WN + t : ""; } catch { /* ignore */ }
}

/** Navigates into the panel with a full page load, carrying the token in the URL hash (never sent to servers). */
export function enterPanel(token: string, path = "/dashboard") {
  setToken(token);
  window.location.replace(`${path}#snx=${encodeURIComponent(token)}`);
}

export function authHeaders(extra?: HeadersInit): Headers {
  const h = new Headers(extra);
  const t = getToken();
  if (t) h.set("x-snx-session", t);
  return h;
}

/** Appends the session token as ?st= (query strings survive any proxy, unlike custom headers/cookies). */
export function withToken(url: string) {
  const t = getToken();
  if (!t) return url;
  return url + (url.includes("?") ? "&" : "?") + "st=" + encodeURIComponent(t);
}

export function authFetch(url: string, init: RequestInit = {}) {
  return fetch(withToken(url), { ...init, credentials: "same-origin", headers: authHeaders(init.headers) });
}

/** Where the current token came from — reported to the server for login diagnostics. */
export function tokenSource(): string {
  if (typeof window === "undefined") return "ssr";
  const has = (f: () => string | null) => { try { return !!f(); } catch { return false; } };
  return [has(() => localStorage.getItem(KEY)) && "local", has(() => sessionStorage.getItem(KEY)) && "session", fromWindowName() && "name", memory && "memory"].filter(Boolean).join(",") || "none";
}

export async function call<T>(name: string, args: unknown[]): Promise<T> {
  const t = getToken();
  let r: Response;
  try {
    // Token travels in the body as well as header/cookie, so it cannot be lost to proxies or cookie blocking.
    r = await fetch(`/api/rpc/${name}`, { method: "POST", credentials: "same-origin", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ t, a: args }) });
  } catch {
    return { ok: false, error: "Cannot reach the server. Check your connection." } as T;
  }
  const text = await r.text();
  try {
    return absolutizeSiteUrls(JSON.parse(text)) as T;
  } catch {
    return { ok: false, error: `Server error (${r.status})` } as T;
  }
}

/** Downloads a protected file using the auth header. */
export async function downloadFile(url: string) {
  const r = await authFetch(url);
  if (!r.ok) throw new Error((await r.text()) || `Download failed (${r.status})`);
  const blob = await r.blob();
  const name = r.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "download.zip";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Built-in sites are stored as "/sites/slug"; show them as full links on the panel's current origin. */
const URL_KEYS = new Set(["url", "publicUrl", "siteUrl"]);
function absolutizeSiteUrls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(absolutizeSiteUrls);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      const x = o[k];
      if (URL_KEYS.has(k) && typeof x === "string" && x.startsWith("/sites/") && typeof window !== "undefined") o[k] = window.location.origin + x;
      else if (x && typeof x === "object") o[k] = absolutizeSiteUrls(x);
    }
  }
  return v;
}
