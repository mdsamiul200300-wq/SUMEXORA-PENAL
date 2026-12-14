# SUMNEXORA ADMIN PANEL
**CREATE. MANAGE. DEPLOY. CONTROL.**

A multi-provider hosting, deployment, AI project-editing and centralized administration platform built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, Recharts, Lucide and PostgreSQL via Drizzle ORM.

---

## 1. Architecture

| Layer | Implementation |
|---|---|
| UI | `src/app/(panel)/*` — one route per sidebar section, client components calling server actions |
| Auth | `src/lib/auth.ts`, `src/app/actions/auth.ts` — scrypt hashing, DB sessions (HttpOnly cookie), TOTP 2FA, login history, rate limiting |
| Server actions | `src/app/actions/{projects,system,ai}.ts` — permission-checked (`requireUser(perm)`) |
| Provider adapters | `src/lib/providers.ts` — one adapter per provider (test / deploy / unpublish / remove / addDomain / list) |
| Capability matrix | `src/lib/catalog.ts` — what each provider really supports; unsupported actions are disabled in the UI |
| Deploy pipeline | `src/lib/deploy.ts` — immutable source versions, background deploy runner, logs, unpublish/delete, expiration |
| ZIP engine | `src/lib/zip.ts` — Zip-Slip / traversal protection, ZIP-bomb ratio & size limits, blocked binaries, root & framework detection |
| Connector API | `src/app/api/connect/v1/[...path]` — HMAC-signed server endpoints + public-key client endpoints, CORS, rate limited |
| Browser SDK | `/api/connect/sdk.js` |
| Background worker | `src/lib/worker.ts` (started from `src/instrumentation.ts`, or externally via `POST /api/cron`) |
| Storage | PostgreSQL `bytea` (uploads, source versions, backups) — never the local filesystem |

### Database models
users, admin_roles, sessions, login_history, provider_accounts (API Vault), projects, project_versions, project_files, uploads, deployments, expiration_jobs, project_connections (public key / hashed access token / encrypted private credential), connected_project_users, user_bans, project_notifications, project_commands, project_activity, domains, ai_commands, ai_execution_history, notifications, activity_logs, backups, system_settings, rate_limits. Schema: `src/db/schema.ts`.

---

## 2. Ownership & roles
- The **first account to verify its email becomes Owner**. Before any owner exists and no email provider is configured, the verification link is shown on screen (bootstrap only).
- Later registrations get role `user` (no panel access) until the Owner grants **Administrator** with granular permissions (Settings → Administrators).

---

## 3. Hosting providers (real APIs)

| Provider | Credential | Deploy method | Unpublish | Delete | Custom domain |
|---|---|---|---|---|---|
| Netlify | Personal access token | ZIP deploy API | removes site | ✓ | ✓ |
| Vercel | Access token (+ team ID) | File upload + `/v13/deployments` (remote framework builds) | deletes deployment | deletes project | ✓ |
| Cloudflare | API token (Workers Scripts: Edit) + Account ID | Static files bundled into a Worker on workers.dev | disables workers.dev route | ✓ | ✓ (zone in account) |
| GitHub Pages | PAT (repo, pages, delete_repo) | Git Data API commit + Pages | disables Pages | deletes repo | — |
| Render | API key | Commits to GitHub (needs GitHub account in Vault) → Static Site / Web Service | suspends service | ✓ | — |
| AWS S3 | Access key, secret, region | Public S3 website bucket | removes public policy | ✓ | — (attach CloudFront in AWS) |
| Firebase Hosting | Service-account JSON + project ID | Hosting REST API (versions/populateFiles/release) | SITE_DISABLE release | ✓ | — |
| Railway / Fly.io / DigitalOcean | API token | Connection test + listing only (container/git platforms) | — | — | — |
| Azure SWA | Deployment token | Stored only (requires SWA CLI/Actions) | — | — | — |

Framework projects (Next.js, Vite, CRA, Astro…) require a provider with **remote build** (Vercel, Render); static-only providers refuse them with a clear error. Failover accounts can be configured but are never used automatically.

---

## 4. Connect Project
1. **Generate Project Access Token** → Project ID (`prj_…`), Public Key (`pk_…`), Access Token (`sat_…`, stored hashed), Private Server Credential (`sk_…`, AES-256-GCM encrypted). Secrets are shown once.
2. **Generate Integration Source Code** → HTML, JavaScript, React, Next.js, Node.js, PHP snippets + downloadable package. Private credentials are never embedded; servers read `SUMNEXORA_PRIVATE_KEY`.
3. **Publishing-time connection** (Hosting Center): Generate New / Connect Existing / Publish Without. The public connector tag is injected into HTML files and verified on the live URL after deploy.
4. Status: Pending Verification → Connected (client tag or signed server request) → "Fully connected" once the backend calls `verify()`. Authentication Failed / Disconnected / Revoked are enforced by the API.
5. Bans, notifications, settings and management commands are queued and pulled by the project's backend (`/commands`, `/notifications/pending`, `/access`, `/bans`) — enforcement happens server-side in the connected project.

Signature: `HMAC_SHA256(privateKey, "<ts>.<METHOD>.<path+query>.<body>")` in `x-snx-signature`, with `x-snx-project` and `x-snx-timestamp` (5-minute window). Bearer `sat_…` tokens are also accepted.

---

## 5. AI Live Update
Configure OpenAI, Gemini, Anthropic (Claude) or xAI (Grok) in API Vault. Commands read the project's stored source (active version), the model returns full-file changes, the panel shows a per-file diff and validation (JSON parse, JS syntax via `vm.Script`, CSS/HTML structure). Approve → automatic backup → new immutable version → provider build & deploy. Undo/Redo/Restore activate any previous version and redeploy. Failed proposals never touch the active version.

---

## 6. Deployment guide (GitHub → Render)
Render does not deploy ZIP uploads directly; use the repository bridge:
1. Create an empty GitHub repo. Upload this project's ZIP and extract/commit it (GitHub web "Upload files" accepts the extracted folder, or `git init && git add . && git commit && git push`).
2. In Render → **New → Blueprint**, select the repo. `render.yaml` provisions PostgreSQL, the web service and a 1-minute cron worker.
3. Set `PUBLIC_PANEL_URL` (your Render URL or custom domain) and optionally `RESEND_API_KEY` / `EMAIL_FROM`.
4. Build runs `npm ci`, `drizzle-kit push` (migrations) and `next build`; health check: `/api/health`.
5. Open the panel, register, verify → you are Owner. Add provider accounts in **API Vault** and test them.

Other hosts: any Node 20+ environment with PostgreSQL. Run `npx drizzle-kit push`, `npm run build`, `npm start`. The in-process worker runs automatically unless `DISABLE_INPROCESS_WORKER=1`.

**Vercel**: serverless functions freeze/recycle between requests, so the in-process worker (which relies on `setInterval` staying alive) cannot be trusted to run expirations, scheduled backups, temporary-ban lifting or stale-deployment cleanup. Set `DISABLE_INPROCESS_WORKER=1` and set a `CRON_SECRET` project environment variable — `vercel.json` registers a Cron Job that calls `/api/cron` every 5 minutes, and Vercel automatically attaches `Authorization: Bearer $CRON_SECRET` to it. (Cron Jobs run on every Vercel plan; the Hobby plan limits how often they can fire — upgrade to Pro for the 5-minute schedule shipped here, or widen the schedule in `vercel.json` to fit the Hobby limits.)

## 7. Environment variables
See `.env.example`. Required: `DATABASE_URL`, `APP_ENCRYPTION_KEY`. Recommended: `PUBLIC_PANEL_URL`, `CRON_SECRET`, `RESEND_API_KEY`.

## 8. Further fixes in this revision
- **Background worker never ran reliably on Vercel.** Expirations, scheduled backups, temporary-ban auto-lifting and stale-deployment cleanup were driven by an in-process `setInterval` (`src/lib/worker.ts`) — fine on a persistent-disk host like Render, but Vercel's serverless functions freeze/recycle between requests, so the timer effectively never fires there. Added `vercel.json` (Cron Jobs → `/api/cron` every 5 minutes) and made `/api/cron` accept `GET` as well as `POST`, since Vercel Cron sends `GET` and auto-attaches `Authorization: Bearer $CRON_SECRET`. Set `DISABLE_INPROCESS_WORKER=1` and a `CRON_SECRET` env var on Vercel.
- **Database schema never got created on Vercel.** Render's `render.yaml` runs `drizzle-kit push` as part of its build command; a plain `npm run build` (what Vercel runs) skipped that step entirely, so a fresh Vercel deploy had no tables. `npm run build` now runs `scripts/maybe-migrate.mjs` first, which pushes the schema automatically whenever `DATABASE_URL` is set and skips harmlessly when it isn't (local builds, CI, etc).

**Netlify**: add `netlify.toml` (Next.js plugin + raised memory/timeout for the upload-analysis and publish routes) and `netlify/functions/cron.mts` (Scheduled Function, every 5 minutes) are included. Set `DISABLE_INPROCESS_WORKER=1`, `CRON_SECRET`, and `PUBLIC_PANEL_URL` (your site's own URL) as environment variables.

## 9a. Hosting providers other than Vercel, PWA install, Vercel fallback accounts, admin approval — this revision
- **"Only Vercel works" across the other hosting providers.** Netlify, Cloudflare Pages, GitHub Pages and Render's deploy code paths were reviewed end to end; no code bug was found in them specifically (`Railway`, `Fly.io`, `DigitalOcean` and `Azure Static Web Apps` are, by design, connection-test-only — they're Git/container platforms this panel was never built to push a static bundle to directly, which the Notes field under each of them in API Vault already says). Given the database-pool crash fixed in the previous revision could take the whole server down mid-deploy regardless of which provider a deploy happened to be using at the time, re-test each provider now that that's fixed — the pattern you were seeing (works sometimes, "fails" in bursts across whichever provider was running at that moment) is exactly what that bug caused. If a specific provider still fails after this, the in-app error message under that deploy (or the account's "lastError" in API Vault) will now say the real reason — paste it and it can be looked at directly.
- **Vercel account switching on rate limit/quota.** `providerAccounts.fallbackAccountId` already existed in the schema and in `saveAccount`, but nothing in the deploy pipeline ever read it, and API Vault had no field to set it — so it was wired up but completely unreachable. Added a "Fallback account" picker to each account's edit form in API Vault, and a `deployWithFallback()` step in the deploy pipeline: when a deploy hits a 429 / rate-limit / plan-quota error, it automatically retries on the configured fallback account (clearing the site ID first, since a Vercel project from one account doesn't exist under another), and the project switches to whichever account actually succeeded so the next redeploy goes straight there. Set it up: API Vault → your Vercel account → Update key → Fallback account → (your second Vercel account, added first).
- **Admin approval looked like it had no effect / wasn't there.** Two real gaps: the "awaiting administrator approval" notification linked to `/settings` with no tab selected, landing on Account instead of Administrators — now links to `/settings?tab=admins` and the Settings page reads that on load. And there was no way to actually reject a signup — only "Make admin" (now labeled "Approve") and a generic Disable that leaves the row sitting there forever, still blocking that email/username from registering again. Added a "Reject" button for pending accounts that deletes the signup outright.
- **PWA install**: checked this specifically since it keeps coming up. `/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `apple-touch-icon.png` (referenced by `manifest.ts`, `layout.tsx` and `sw.js`) aren't static files sitting in `public/` — they're generated at build time by `src/app/icons/[name]/route.tsx` (a Next.js route using `next/og`'s `ImageResponse`, `dynamic = "force-static"`), which renders the real brand mark at each required size. That part is already correctly built and should produce working, installable icons on any of the hosts above as long as `next build` completes — no change needed there.

**On "real app… SDK…":** what's in this project is a web app (Next.js) made installable as a PWA (the icon mechanism above, `manifest.ts`, `sw.js`). Installed from a phone's browser, that gives a full-screen home-screen app with its own icon and basic offline support — that's genuinely a "real app" in the PWA sense, and the pieces for it are already in place. It is not the same thing as a compiled native `.apk`/`.ipa` binary — that needs wrapping the panel in something like Capacitor (or a separate React Native/Flutter rewrite) plus the Android/iOS build toolchains (Android Studio + Gradle, Xcode) — a distinct, considerably larger project that a source-code fix can't produce as a side effect. If an actual installable `.apk` is what's needed (not just "add to home screen"), say so specifically and that can be scoped as its own piece of work.

## 9. Deploy/publish repeatedly failing ("Failed query ... from uploads") — this revision
- **The database pool could crash the entire server on a single dropped connection.** `pg.Pool` emits an `'error'` event when an idle client in the pool is disconnected by the server (a routine, expected occurrence — host maintenance, an idle-connection reaper on a free-tier Postgres, etc). Node's default behavior for an unhandled `'error'` event is to **crash the whole process** — so one dropped idle connection could take the entire panel down (and look like a run of *unrelated* failures across uploads, deploys, logins, everything, until the process restarted). Added a `pool.on("error", ...)` handler in `src/db/index.ts` so this is logged and handled instead of crashing.
- **Managed Postgres (Neon/Supabase/most hosted providers) needs TLS the `pg` driver won't validate by default**, so connections can fail outright depending on exactly how the connection string is formed. The pool now sets `ssl: { rejectUnauthorized: false }` automatically for any non-localhost host (overridable via `PGSSL=require`/`disable`).
- **Connection-limit exhaustion on serverless hosts (Netlify/Vercel).** Each serverless function container gets its own pool; with the previous default `max` (10) and no idle timeout, a burst of concurrent requests (e.g. uploading a large file while a deploy is also reading project blobs) could exhaust a free-tier Postgres's connection cap — which surfaces as exactly this kind of "sometimes it just fails" query error. Lowered the per-container pool to `max: 5` with a 10s idle/connection timeout (`PGPOOL_MAX` env var to override), and fixed the pool singleton to always be cached on `globalThis` (it previously skipped caching in production, so a module re-evaluation could spin up an extra pool instead of reusing the connected one).
- **Netlify-specific**: added `netlify.toml` (Next.js plugin, plus raised memory/timeout specifically for the upload-analysis and publish routes, which read/process whole project archives and are the most likely to hit Netlify's default 1024 MB / 10s function limits) and a Netlify Scheduled Function (`netlify/functions/cron.mts`) so the worker runs there too, the same way `vercel.json` already covers Vercel.

## 10. Fixes from the previous revision
- **Panel source download & self-host were empty/incomplete on serverless hosts (Vercel).** `collectPanelSource()` reads the panel's own source off disk at request time; serverless platforms only bundle the files a function's code imports, so the rest of `src/` was missing once deployed there (worked fine on Render, which has a persistent filesystem). `next.config.ts` now sets `outputFileTracingIncludes` so the full source tree ships with every function, on every provider.
- **GitHub push failing with "403 Resource not accessible by personal access token"** during self-host / Render deploys: this happens when the GitHub token in API Vault is a *fine-grained* PAT — the Git Data API used to commit files needs a *classic* token with the `repo` scope. The API Vault field hint now says so, and the error message itself now explains the fix instead of just surfacing GitHub's raw 403.
- **AI Live Update**: added xAI **Grok** as a fourth provider (OpenAI, Gemini, Anthropic/Claude, Grok all selectable in API Vault and in the Live Update AI picker). Gemini calls now retry once against a current model id if a saved/old model id 404s, instead of failing outright.
- Minor layout hardening on the Manage panel's tabs and modal content for narrow (mobile) screens.

## 11. Testing performed
- Production build, type generation and TypeScript checks pass.
- Smoke-tested: health, auth pages, protected-route redirect, SDK delivery, connector API auth rejection, upload/cron authorization.
- Provider integrations call the documented provider APIs; they require your own credentials to run end-to-end and were **not** executed against live provider accounts in this environment. Use **API Vault → Test** to validate each account before deploying.
