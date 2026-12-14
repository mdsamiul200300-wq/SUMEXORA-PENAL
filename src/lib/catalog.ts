// Client-safe provider metadata & capability matrix. No secrets here.
export type Capability = "deploy" | "redeploy" | "unpublish" | "delete" | "status" | "customDomain" | "remoteBuild";

export type ProviderField = { key: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; multiline?: boolean; hint?: string };

export type ProviderMeta = {
  id: string;
  name: string;
  category: string;
  color: string;
  getApiUrl?: string;
  docsUrl?: string;
  fields: ProviderField[];
  capabilities: Capability[];
  urlPattern?: string;
  notes?: string;
};

const TOKEN: ProviderField = { key: "apiKey", label: "API Token", secret: true, required: true };

export const PROVIDERS: ProviderMeta[] = [
  // ---------- Hosting ----------
  {
    id: "netlify", name: "Netlify", category: "hosting", color: "#32e6e2",
    getApiUrl: "https://app.netlify.com/user/applications#personal-access-tokens",
    docsUrl: "https://docs.netlify.com/api/get-started/",
    fields: [{ ...TOKEN, label: "Personal Access Token", hint: "Netlify → User settings → Applications → New access token" }, { key: "accountSlug", label: "Team slug", placeholder: "my-team", hint: "Optional — create sites inside a specific Netlify team" }],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status", "customDomain"],
    urlPattern: "{slug}.netlify.app",
    notes: "Static ZIP deploys. Unpublish removes the Netlify site; source stays in SUMNEXORA.",
  },
  {
    id: "vercel", name: "Vercel", category: "hosting", color: "#ffffff",
    getApiUrl: "https://vercel.com/account/tokens",
    docsUrl: "https://vercel.com/docs/rest-api",
    fields: [{ ...TOKEN, label: "Access Token", hint: "vercel.com/account/tokens → Create (scope: Full Account or your team)" }, { key: "teamId", label: "Team ID or slug", placeholder: "team_xxx or my-team", hint: "Optional — only for deploying into a team" }],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status", "customDomain", "remoteBuild"],
    urlPattern: "{slug}.vercel.app",
    notes: "Static and framework projects (Vercel builds remotely in an isolated environment).",
  },
  {
    id: "cloudflare", name: "Cloudflare Pages", category: "hosting", color: "#f6821f",
    getApiUrl: "https://dash.cloudflare.com/profile/api-tokens",
    docsUrl: "https://developers.cloudflare.com/pages/",
    fields: [{ ...TOKEN, label: "API Token", hint: "My Profile → API Tokens → Create Custom Token → Permission: Account · Cloudflare Pages · Edit. Leave IP filtering empty." }, { key: "accountId", label: "Account ID", required: true, placeholder: "32-character ID", hint: "Cloudflare dashboard → Workers & Pages → Account ID (right side)" }],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status", "customDomain"],
    urlPattern: "{slug}.pages.dev",
    notes: "Cloudflare Pages direct upload (same as wrangler pages deploy).",
  },
  {
    id: "github", name: "GitHub Pages", category: "hosting", color: "#a78bfa",
    getApiUrl: "https://github.com/settings/tokens",
    docsUrl: "https://docs.github.com/en/rest/pages/pages",
    fields: [{ ...TOKEN, label: "Personal Access Token", hint: "Must be a classic token (GitHub → Settings → Developer settings → Tokens (classic)) with repo + delete_repo scopes. Fine-grained tokens will fail with \"Resource not accessible\" on the Git Data API used here." }],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status"],
    urlPattern: "<user>.github.io/{slug}",
    notes: "Creates a public repository, commits the extracted files, and enables Pages.",
  },
  {
    id: "render", name: "Render", category: "hosting", color: "#8b5cf6",
    getApiUrl: "https://dashboard.render.com/u/settings#api-keys",
    docsUrl: "https://api-docs.render.com/reference/introduction",
    fields: [{ ...TOKEN, label: "API Key", hint: "Render → Account settings → API Keys. Also connect GitHub (Render deploys from Git)." }, { key: "ownerId", label: "Workspace ID", placeholder: "tea_… / usr_…", hint: "Optional — defaults to your first workspace" }],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status", "remoteBuild"],
    urlPattern: "{slug}.onrender.com",
    notes: "Render deploys from Git: files are committed to GitHub via your GitHub account in API Vault, then a Render Static Site is created.",
  },
  {
    id: "aws", name: "AWS S3", category: "hosting", color: "#ff9900",
    getApiUrl: "https://console.aws.amazon.com/iam/home#/security_credentials",
    docsUrl: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteHosting.html",
    fields: [
      { key: "apiKey", label: "Access Key ID", required: true, hint: "IAM user with S3 full access → Security credentials → Access keys" },
      { key: "secretKey", label: "Secret Access Key", secret: true, required: true },
      { key: "region", label: "Region", required: true, placeholder: "us-east-1" },
    ],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status"],
    urlPattern: "snx-{slug}.s3-website-<region>.amazonaws.com",
    notes: "Creates a public S3 website bucket per project. CloudFront distributions must be attached in AWS console.",
  },
  {
    id: "firebase", name: "Firebase Hosting", category: "hosting", color: "#ffca28",
    getApiUrl: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    docsUrl: "https://firebase.google.com/docs/hosting/api-deploy",
    fields: [
      { key: "secretKey", label: "Service Account JSON", secret: true, required: true, multiline: true, hint: "Google Cloud → IAM → Service accounts → Keys → Add key (JSON). Role: Firebase Hosting Admin" },
      { key: "projectId", label: "Firebase Project ID", required: true, placeholder: "my-project-id" },
    ],
    capabilities: ["deploy", "redeploy", "unpublish", "delete", "status"],
    urlPattern: "{slug}.web.app",
    notes: "Creates a Hosting site per project (Blaze plan required for multiple sites).",
  },
  {
    id: "railway", name: "Railway", category: "hosting", color: "#c084fc",
    getApiUrl: "https://railway.com/account/tokens", docsUrl: "https://docs.railway.com/reference/public-api",
    fields: [TOKEN], capabilities: ["status"],
    notes: "Container platform: deployment requires a Git repository or Docker image. Connection test and project listing only.",
  },
  {
    id: "fly", name: "Fly.io", category: "hosting", color: "#7c3aed",
    getApiUrl: "https://fly.io/user/personal_access_tokens", docsUrl: "https://fly.io/docs/machines/api/",
    fields: [TOKEN, { key: "orgSlug", label: "Organization slug", placeholder: "personal" }], capabilities: ["status"],
    notes: "Container platform: deployment requires a Docker image built by flyctl. Connection test and app listing only.",
  },
  {
    id: "digitalocean", name: "DigitalOcean App Platform", category: "hosting", color: "#0080ff",
    getApiUrl: "https://cloud.digitalocean.com/account/api/tokens", docsUrl: "https://docs.digitalocean.com/reference/api/",
    fields: [TOKEN], capabilities: ["status"],
    notes: "App Platform deploys from Git repositories linked in DigitalOcean. Connection test and app listing only.",
  },
  {
    id: "azure", name: "Azure Static Web Apps", category: "hosting", color: "#0ea5e9",
    getApiUrl: "https://portal.azure.com/#browse/Microsoft.Web%2FStaticSites", docsUrl: "https://learn.microsoft.com/azure/static-web-apps/",
    fields: [{ ...TOKEN, label: "Deployment Token" }], capabilities: [],
    notes: "Azure requires the SWA CLI or GitHub Actions for deployment. Credentials can be stored; direct deploy is unsupported.",
  },
  // ---------- AI ----------
  {
    id: "openai", name: "OpenAI", category: "ai", color: "#10a37f",
    getApiUrl: "https://platform.openai.com/api-keys", docsUrl: "https://platform.openai.com/docs/api-reference",
    fields: [{ ...TOKEN, label: "API Key", hint: "platform.openai.com → API keys" }, { key: "model", label: "Model", placeholder: "gpt-4o-mini", hint: "Optional" }], capabilities: [],
  },
  {
    id: "gemini", name: "Google Gemini", category: "ai", color: "#4f8cff",
    getApiUrl: "https://aistudio.google.com/app/apikey", docsUrl: "https://ai.google.dev/api",
    fields: [{ ...TOKEN, label: "API Key", hint: "aistudio.google.com → Get API key" }, { key: "model", label: "Model", placeholder: "gemini-2.0-flash", hint: "Optional" }], capabilities: [],
  },
  {
    id: "anthropic", name: "Anthropic Claude", category: "ai", color: "#d97757",
    getApiUrl: "https://console.anthropic.com/settings/keys", docsUrl: "https://docs.anthropic.com/en/api/getting-started",
    fields: [{ ...TOKEN, label: "API Key", hint: "console.anthropic.com → API keys" }, { key: "model", label: "Model", placeholder: "claude-3-5-sonnet-latest", hint: "Optional" }], capabilities: [],
  },
  {
    id: "grok", name: "xAI Grok", category: "ai", color: "#ffffff",
    getApiUrl: "https://console.x.ai", docsUrl: "https://docs.x.ai/docs/api-reference",
    fields: [{ ...TOKEN, label: "API Key", hint: "console.x.ai → API Keys" }, { key: "model", label: "Model", placeholder: "grok-4", hint: "Optional" }], capabilities: [],
  },
  // ---------- Notification ----------
  {
    id: "resend", name: "Resend (Email)", category: "notification", color: "#e5e7eb",
    getApiUrl: "https://resend.com/api-keys", docsUrl: "https://resend.com/docs/api-reference/introduction",
    fields: [{ ...TOKEN, label: "API Key" }, { key: "fromEmail", label: "From address", placeholder: "Panel <no-reply@yourdomain.com>" }], capabilities: [],
  },
  {
    id: "twilio", name: "Twilio (SMS)", category: "notification", color: "#f22f46",
    getApiUrl: "https://console.twilio.com/", docsUrl: "https://www.twilio.com/docs/usage/api",
    fields: [{ key: "apiKey", label: "Account SID", required: true }, { key: "secretKey", label: "Auth Token", secret: true, required: true }, { key: "from", label: "From number" }],
    capabilities: [],
  },
  {
    id: "webhook", name: "Webhook / Messaging", category: "notification", color: "#22d3ee",
    fields: [{ key: "baseUrl", label: "Webhook URL", required: true }, { key: "apiKey", label: "Bearer token (optional)", secret: true }], capabilities: [],
  },
  // ---------- Generic ----------
  {
    id: "custom", name: "Custom API", category: "custom", color: "#94a3b8",
    fields: [{ key: "baseUrl", label: "API Base URL", required: true }, { key: "apiKey", label: "API Key", secret: true }, { key: "secretKey", label: "Secret Key", secret: true }],
    capabilities: [],
  },
];

export const CATEGORIES = [
  { id: "hosting", label: "Hosting" }, { id: "ai", label: "AI" }, { id: "notification", label: "Notification" },
  { id: "database", label: "Database" }, { id: "storage", label: "Storage" }, { id: "cdn", label: "CDN" },
  { id: "dns", label: "DNS" }, { id: "domain", label: "Domain" }, { id: "analytics", label: "Analytics" }, { id: "custom", label: "Custom" },
];

export const providerMeta = (id: string) => PROVIDERS.find((p) => p.id === id);
export const can = (provider: string | null | undefined, cap: Capability) => !!providerMeta(provider ?? "")?.capabilities.includes(cap);

export const EXPIRATION_PRESETS = [
  { id: "1d", label: "1 Day", minutes: 1440 }, { id: "2d", label: "2 Days", minutes: 2880 },
  { id: "3d", label: "3 Days", minutes: 4320 }, { id: "5d", label: "5 Days", minutes: 7200 },
  { id: "10d", label: "10 Days", minutes: 14400 }, { id: "15d", label: "15 Days", minutes: 21600 },
  { id: "20d", label: "20 Days", minutes: 28800 }, { id: "30d", label: "30 Days", minutes: 43200 },
  { id: "none", label: "No Limit", minutes: 0 }, { id: "custom", label: "Custom", minutes: -1 },
];
