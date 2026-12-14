// Generates integration source for a project connection. Private credentials are NEVER embedded —
// server snippets read SUMNEXORA_PRIVATE_KEY from the environment.
export type IntegrationInput = { panelUrl: string; projectKey: string; publicKey: string; name: string };

export function generateIntegration(i: IntegrationInput): Record<string, string> {
  const api = `${i.panelUrl}/api/connect/v1`;
  const serverSdk = `// sumnexora-server.js — trusted backend only. Node 18+
const crypto = require("crypto");

class Sumnexora {
  constructor({ panelUrl = process.env.SUMNEXORA_PANEL_URL, projectId = process.env.SUMNEXORA_PROJECT_ID, privateKey = process.env.SUMNEXORA_PRIVATE_KEY } = {}) {
    if (!privateKey) throw new Error("SUMNEXORA_PRIVATE_KEY is not set");
    this.base = panelUrl.replace(/\\/$/, "") + "/api/connect/v1";
    this.projectId = projectId;
    this.privateKey = privateKey;
  }
  async request(method, path, body) {
    const ts = Date.now().toString();
    const payload = body ? JSON.stringify(body) : "";
    const signature = crypto.createHmac("sha256", this.privateKey).update(\`\${ts}.\${method}.\${path}.\${payload}\`).digest("hex");
    const res = await fetch(this.base + path, {
      method,
      headers: { "content-type": "application/json", "x-snx-project": this.projectId, "x-snx-timestamp": ts, "x-snx-signature": signature },
      body: payload || undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "SUMNEXORA request failed: " + res.status);
    return data;
  }
  verify() { return this.request("POST", "/verify", { runtime: "node", version: process.version }); }
  syncUsers(users) { return this.request("POST", "/users/sync", { users }); } // [{ id, username, email, ip, registeredAt, lastActivityAt, status }]
  checkAccess({ userId, ip }) { const q = new URLSearchParams({ ...(userId ? { userId } : {}), ...(ip ? { ip } : {}) }); return this.request("GET", "/access?" + q.toString()); }
  bans() { return this.request("GET", "/bans"); }
  commands() { return this.request("GET", "/commands"); }
  ack(id, result = "ok", ok = true) { return this.request("POST", "/commands/" + id + "/ack", { result, ok }); }
  pendingNotifications() { return this.request("GET", "/notifications/pending"); }
  activity(type, message, meta = {}) { return this.request("POST", "/activity", { type, message, meta }); }
  config() { return this.request("GET", "/config"); }

  /** Express/Connect middleware: enforces bans server-side. */
  enforceBans(getUserId = (req) => req.user && req.user.id) {
    return async (req, res, next) => {
      try {
        const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
        const r = await this.checkAccess({ userId: getUserId(req), ip });
        if (!r.allowed) return res.status(403).json({ error: "Access restricted", reason: r.ban && r.ban.reason });
      } catch (e) { console.error("[sumnexora]", e.message); }
      next();
    };
  }
}
module.exports = { Sumnexora };
`;

  return {
    "README.md": `# ${i.name} — SUMNEXORA Integration

Project ID: \`${i.projectKey}\`
Public Key: \`${i.publicKey}\`
Panel API: ${api}

## 1. Client (HTML / any website)
Add before \`</head>\`:
\`\`\`html
<script src="${i.panelUrl}/api/connect/sdk.js" data-project-id="${i.projectKey}" data-public-key="${i.publicKey}" defer></script>
\`\`\`
This marks the site as **client-connected** once loaded on your domain.

## 2. Server (required for full connection)
1. Copy \`node/sumnexora-server.js\` (or the PHP / Next.js variant) into your backend.
2. Set environment variables (see \`.env.example\`). Paste the **Private Server Credential** shown once in the panel into \`SUMNEXORA_PRIVATE_KEY\`. Never commit it or expose it to the browser.
3. On startup call \`await snx.verify()\` — the panel switches to **Connected** after a valid signed request.
4. Call \`snx.syncUsers([...])\` whenever users register/login to populate Projects → User Information.
5. Protect routes with \`snx.enforceBans()\` (Express) or \`checkAccess\` (others) — bans are enforced by your backend.
6. Poll \`snx.commands()\` / \`snx.pendingNotifications()\` (e.g. every minute) to receive panel commands and notifications; acknowledge with \`snx.ack(id)\`.

## 3. Verification
- Open the panel → Connect Project → **Verify Connection**.
- Status meanings: Pending Verification (no signed request yet), Connected, Authentication Failed (bad signature), Revoked.

## Security
- Requests are HMAC-SHA256 signed: \`timestamp.METHOD.path.body\`, 5-minute replay window.
- Rotate credentials from the panel at any time; old credentials stop working immediately.
`,
    ".env.example": `SUMNEXORA_PANEL_URL=${i.panelUrl}
SUMNEXORA_PROJECT_ID=${i.projectKey}
SUMNEXORA_PUBLIC_KEY=${i.publicKey}
# Paste the private server credential from the panel. NEVER expose to client code.
SUMNEXORA_PRIVATE_KEY=
`,
    "sumnexora.config.json": JSON.stringify({ projectId: i.projectKey, publicKey: i.publicKey, panel: i.panelUrl }, null, 2),
    "html/snippet.html": `<!-- SUMNEXORA connector -->
<script src="${i.panelUrl}/api/connect/sdk.js" data-project-id="${i.projectKey}" data-public-key="${i.publicKey}" defer></script>
<script>
  window.addEventListener("sumnexora:ready", function () {
    // Optional: identify the signed-in user
    // Sumnexora.identify({ id: "user-123", username: "jane", email: "jane@example.com" });
  });
</script>
`,
    "javascript/client.js": `// Load dynamically from any JavaScript app
const s = document.createElement("script");
s.src = "${i.panelUrl}/api/connect/sdk.js";
s.dataset.projectId = "${i.projectKey}";
s.dataset.publicKey = "${i.publicKey}";
s.defer = true;
document.head.appendChild(s);

window.addEventListener("sumnexora:ready", async () => {
  await window.Sumnexora.identify({ id: "user-123", username: "jane" });
  const notes = await window.Sumnexora.notifications("user-123");
  console.log(notes);
});
`,
    "react/useSumnexora.tsx": `import { useEffect, useState } from "react";

declare global { interface Window { Sumnexora?: any } }

export function useSumnexora(user?: { id: string; username?: string; email?: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!document.querySelector('script[data-project-id="${i.projectKey}"]')) {
      const s = document.createElement("script");
      s.src = "${i.panelUrl}/api/connect/sdk.js";
      s.dataset.projectId = "${i.projectKey}";
      s.dataset.publicKey = "${i.publicKey}";
      s.defer = true;
      document.head.appendChild(s);
    }
    const onReady = () => setReady(true);
    if (window.Sumnexora) setReady(true);
    window.addEventListener("sumnexora:ready", onReady);
    return () => window.removeEventListener("sumnexora:ready", onReady);
  }, []);
  useEffect(() => { if (ready && user) window.Sumnexora.identify(user); }, [ready, user?.id]);
  return { ready, sdk: typeof window !== "undefined" ? window.Sumnexora : undefined };
}
`,
    "nextjs/app/layout-snippet.tsx": `import Script from "next/script";
// Inside <body> of app/layout.tsx:
<Script src="${i.panelUrl}/api/connect/sdk.js" data-project-id="${i.projectKey}" data-public-key="${i.publicKey}" strategy="afterInteractive" />
`,
    "nextjs/lib/sumnexora.ts": `import crypto from "crypto";

const BASE = (process.env.SUMNEXORA_PANEL_URL ?? "${i.panelUrl}") + "/api/connect/v1";

export async function snx<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const key = process.env.SUMNEXORA_PRIVATE_KEY;
  if (!key) throw new Error("SUMNEXORA_PRIVATE_KEY missing");
  const ts = Date.now().toString();
  const payload = body ? JSON.stringify(body) : "";
  const sig = crypto.createHmac("sha256", key).update(\`\${ts}.\${method}.\${path}.\${payload}\`).digest("hex");
  const res = await fetch(BASE + path, {
    method, cache: "no-store",
    headers: { "content-type": "application/json", "x-snx-project": process.env.SUMNEXORA_PROJECT_ID ?? "${i.projectKey}", "x-snx-timestamp": ts, "x-snx-signature": sig },
    body: payload || undefined,
  });
  if (!res.ok) throw new Error("SUMNEXORA " + res.status);
  return res.json();
}

export const verifySumnexora = () => snx("POST", "/verify", { runtime: "nextjs" });
export const checkAccess = (userId?: string, ip?: string) =>
  snx<{ allowed: boolean; ban?: { reason: string } }>("GET", "/access?" + new URLSearchParams({ ...(userId ? { userId } : {}), ...(ip ? { ip } : {}) }));
export const syncUsers = (users: unknown[]) => snx("POST", "/users/sync", { users });
`,
    "nextjs/app/api/sumnexora/route.ts": `// Cron-friendly endpoint: verifies connection and pulls commands/notifications.
import { snx, verifySumnexora } from "@/lib/sumnexora";

export async function GET() {
  await verifySumnexora();
  const { commands } = await snx<{ commands: { id: string; type: string; payload: any }[] }>("GET", "/commands");
  for (const c of commands) {
    // TODO: apply c.type ("settings" | "command" | "ban" | "unban") in your app
    await snx("POST", \`/commands/\${c.id}/ack\`, { ok: true, result: "applied" });
  }
  const { notifications } = await snx<{ notifications: unknown[] }>("GET", "/notifications/pending");
  return Response.json({ commands: commands.length, notifications: notifications.length });
}
`,
    "node/sumnexora-server.js": serverSdk,
    "node/example-express.js": `const express = require("express");
const { Sumnexora } = require("./sumnexora-server");

const app = express();
const snx = new Sumnexora();

snx.verify().then(() => console.log("SUMNEXORA connected")).catch(console.error);
app.use(snx.enforceBans((req) => req.headers["x-user-id"]));

app.post("/register", express.json(), async (req, res) => {
  const user = { id: String(Date.now()), username: req.body.username, email: req.body.email };
  await snx.syncUsers([{ ...user, ip: req.ip, registeredAt: new Date().toISOString() }]);
  res.json(user);
});

setInterval(async () => {
  const { commands } = await snx.commands();
  for (const c of commands) await snx.ack(c.id, "applied");
}, 60_000);

app.listen(3000);
`,
    "php/sumnexora.php": `<?php
// Trusted backend only. Reads SUMNEXORA_PRIVATE_KEY from the environment.
function sumnexora_request(string $method, string $path, $body = null) {
  $base = rtrim(getenv('SUMNEXORA_PANEL_URL') ?: '${i.panelUrl}', '/') . '/api/connect/v1';
  $ts = (string) round(microtime(true) * 1000);
  $payload = $body === null ? '' : json_encode($body);
  $sig = hash_hmac('sha256', "$ts.$method.$path.$payload", getenv('SUMNEXORA_PRIVATE_KEY'));
  $ch = curl_init($base . $path);
  curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Snx-Project: ' . (getenv('SUMNEXORA_PROJECT_ID') ?: '${i.projectKey}'), "X-Snx-Timestamp: $ts", "X-Snx-Signature: $sig"],
    CURLOPT_POSTFIELDS => $payload ?: null,
  ]);
  $out = curl_exec($ch);
  curl_close($ch);
  return json_decode($out, true);
}
// sumnexora_request('POST', '/verify', ['runtime' => 'php']);
// $access = sumnexora_request('GET', '/access?userId=123&ip=' . $_SERVER['REMOTE_ADDR']);
// if (!$access['allowed']) { http_response_code(403); exit('Access restricted'); }
`,
  };
}

export const SNIPPET_TABS = [
  { id: "html", label: "HTML", file: "html/snippet.html" },
  { id: "js", label: "JavaScript", file: "javascript/client.js" },
  { id: "react", label: "React", file: "react/useSumnexora.tsx" },
  { id: "next", label: "Next.js", file: "nextjs/lib/sumnexora.ts" },
  { id: "node", label: "Node.js", file: "node/sumnexora-server.js" },
  { id: "php", label: "PHP", file: "php/sumnexora.php" },
  { id: "readme", label: "Instructions", file: "README.md" },
];
