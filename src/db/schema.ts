import {
  pgTable, text, uuid, timestamp, boolean, integer, jsonb, bigint, index, uniqueIndex, customType,
} from "drizzle-orm/pg-core";

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts("created_at").defaultNow().notNull();

// ---------- Identity ----------
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  username: text("username").notNull(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"), // owner | admin | user
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  emailVerifiedAt: ts("email_verified_at"),
  verifyTokenHash: text("verify_token_hash"),
  resetTokenHash: text("reset_token_hash"),
  resetExpiresAt: ts("reset_expires_at"),
  totpSecretEnc: text("totp_secret_enc"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  avatarUrl: text("avatar_url"),
  prefs: jsonb("prefs").$type<Record<string, unknown>>().notNull().default({}),
  disabled: boolean("disabled").notNull().default(false),
  createdAt: created(),
}, (t) => [uniqueIndex("users_username_uq").on(t.username), uniqueIndex("users_email_uq").on(t.email)]);

export const roles = pgTable("admin_roles", {
  id: text("id").primaryKey(), // owner | admin | user
  label: text("label").notNull(),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256 of token
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ip: text("ip"),
  userAgent: text("user_agent"),
  remember: boolean("remember").notNull().default(false),
  pending2fa: boolean("pending_2fa").notNull().default(false),
  createdAt: created(),
  lastSeenAt: ts("last_seen_at").defaultNow().notNull(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

export const loginHistory = pgTable("login_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  identifier: text("identifier").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  success: boolean("success").notNull(),
  reason: text("reason"),
  createdAt: created(),
}, (t) => [index("login_history_created_idx").on(t.createdAt)]);

// ---------- API Vault / Provider accounts ----------
export const providerAccounts = pgTable("provider_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  category: text("category").notNull(), // hosting | ai | notification | database | storage | cdn | dns | domain | analytics | custom
  baseUrl: text("base_url"),
  secretEnc: text("secret_enc").notNull(),
  secretHint: text("secret_hint"),
  config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
  description: text("description"),
  enabled: boolean("enabled").notNull().default(true),
  isDefault: boolean("is_default").notNull().default(false),
  status: text("status").notNull().default("untested"), // untested | connected | failed
  lastTestedAt: ts("last_tested_at"),
  lastError: text("last_error"),
  usageCount: integer("usage_count").notNull().default(0),
  lastUsedAt: ts("last_used_at"),
  fallbackAccountId: uuid("fallback_account_id"),
  rotatedAt: ts("rotated_at"),
  createdAt: created(),
}, (t) => [index("provider_accounts_cat_idx").on(t.category, t.provider)]);

// ---------- Projects ----------
export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  status: text("status").notNull().default("draft"), // draft | deploying | live | failed | unpublished | expired | archived
  provider: text("provider"),
  providerAccountId: uuid("provider_account_id").references(() => providerAccounts.id, { onDelete: "set null" }),
  providerSiteId: text("provider_site_id"),
  publicUrl: text("public_url"),
  customDomain: text("custom_domain"),
  activeVersionId: uuid("active_version_id"),
  framework: text("framework"),
  buildCommand: text("build_command"),
  outputDir: text("output_dir"),
  publishedAt: ts("published_at"),
  expiresAt: ts("expires_at"),
  expirationAction: text("expiration_action").notNull().default("unpublish"), // unpublish | archive | delete
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  storageBytes: bigint("storage_bytes", { mode: "number" }).notNull().default(0),
  createdAt: created(),
  updatedAt: ts("updated_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("projects_slug_uq").on(t.slug), index("projects_status_idx").on(t.status)]);

export const projectVersions = pgTable("project_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  label: text("label").notNull(),
  source: text("source").notNull(), // upload | ai | restore
  parentVersionId: uuid("parent_version_id"),
  fileCount: integer("file_count").notNull().default(0),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
  createdAt: created(),
}, (t) => [index("project_versions_project_idx").on(t.projectId)]);

export const projectFiles = pgTable("project_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  versionId: uuid("version_id").notNull().references(() => projectVersions.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  content: bytea("content").notNull(),
  size: integer("size").notNull(),
}, (t) => [uniqueIndex("project_files_version_path_uq").on(t.versionId, t.path)]);

export const uploads = pgTable("uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  filename: text("filename").notNull(),
  kind: text("kind").notNull(), // zip | html
  totalBytes: integer("total_bytes").notNull(),
  receivedBytes: integer("received_bytes").notNull().default(0),
  data: bytea("data").notNull(),
  status: text("status").notNull().default("uploading"), // uploading | complete | analyzed | consumed
  analysis: jsonb("analysis").$type<Record<string, unknown>>(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

export const deployments = pgTable("deployments", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  versionId: uuid("version_id"),
  providerAccountId: uuid("provider_account_id").references(() => providerAccounts.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  kind: text("kind").notNull().default("deploy"), // deploy | redeploy | republish | ai
  status: text("status").notNull().default("queued"), // queued | building | ready | failed | unpublished | deleted
  providerDeploymentId: text("provider_deployment_id"),
  providerSiteId: text("provider_site_id"),
  url: text("url"),
  logs: jsonb("logs").$type<{ t: string; level: string; msg: string }[]>().notNull().default([]),
  error: text("error"),
  createdAt: created(),
  finishedAt: ts("finished_at"),
}, (t) => [index("deployments_project_idx").on(t.projectId), index("deployments_created_idx").on(t.createdAt)]);

export const expirationJobs = pgTable("expiration_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  runAt: ts("run_at").notNull(),
  action: text("action").notNull(),
  status: text("status").notNull().default("scheduled"), // scheduled | running | done | failed | cancelled
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  executedAt: ts("executed_at"),
  createdAt: created(),
}, (t) => [index("expiration_jobs_run_idx").on(t.status, t.runAt)]);

// ---------- Connections ----------
export const projectConnections = pgTable("project_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  projectKey: text("project_key").notNull(), // public Project ID
  publicKey: text("public_key").notNull(),
  accessTokenHash: text("access_token_hash").notNull(),
  accessTokenPrefix: text("access_token_prefix").notNull(),
  privateKeyEnc: text("private_key_enc").notNull(),
  privateKeyPrefix: text("private_key_prefix").notNull(),
  status: text("status").notNull().default("pending"), // pending | connected | disconnected | auth_failed | revoked
  clientVerified: boolean("client_verified").notNull().default(false),
  serverVerified: boolean("server_verified").notNull().default(false),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  siteUrl: text("site_url"),
  providerLabel: text("provider_label"),
  failedAuthCount: integer("failed_auth_count").notNull().default(0),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
  verifiedAt: ts("verified_at"),
  lastActiveAt: ts("last_active_at"),
  lastSyncAt: ts("last_sync_at"),
  rotatedAt: ts("rotated_at"),
}, (t) => [
  uniqueIndex("project_connections_key_uq").on(t.projectKey),
  uniqueIndex("project_connections_pk_uq").on(t.publicKey),
  index("project_connections_project_idx").on(t.projectId),
]);

export const connectedUsers = pgTable("connected_project_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull().references(() => projectConnections.id, { onDelete: "cascade" }),
  externalId: text("external_id").notNull(),
  username: text("username"),
  email: text("email"),
  ip: text("ip"),
  registeredAt: ts("registered_at"),
  lastActivityAt: ts("last_activity_at"),
  status: text("status").notNull().default("active"),
  createdAt: created(),
}, (t) => [uniqueIndex("connected_users_conn_ext_uq").on(t.connectionId, t.externalId)]);

export const userBans = pgTable("user_bans", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull().references(() => projectConnections.id, { onDelete: "cascade" }),
  externalUserId: text("external_user_id"),
  ip: text("ip"),
  type: text("type").notNull(), // permanent | temporary
  reason: text("reason"),
  expiresAt: ts("expires_at"),
  active: boolean("active").notNull().default(true),
  createdBy: text("created_by"),
  liftedAt: ts("lifted_at"),
  liftedBy: text("lifted_by"),
  createdAt: created(),
}, (t) => [index("user_bans_conn_idx").on(t.connectionId, t.active)]);

export const projectNotifications = pgTable("project_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull().references(() => projectConnections.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  message: text("message").notNull(),
  priority: text("priority").notNull().default("normal"),
  target: text("target").notNull(), // all | selected | user
  userIds: jsonb("user_ids").$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("pending"), // pending | delivered | failed
  deliveredAt: ts("delivered_at"),
  createdAt: created(),
}, (t) => [index("project_notifications_conn_idx").on(t.connectionId)]);

export const projectCommands = pgTable("project_commands", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull().references(() => projectConnections.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // settings | command | ban | unban | notification
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("pending"), // pending | delivered | acknowledged | failed
  result: text("result"),
  createdAt: created(),
  deliveredAt: ts("delivered_at"),
  ackAt: ts("ack_at"),
}, (t) => [index("project_commands_conn_idx").on(t.connectionId, t.status)]);

export const projectActivity = pgTable("project_activity", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull().references(() => projectConnections.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  message: text("message").notNull(),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index("project_activity_conn_idx").on(t.connectionId, t.createdAt)]);

// ---------- Domains ----------
export const domains = pgTable("domains", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // admin | project
  name: text("name").notNull(),
  wildcard: boolean("wildcard").notNull().default(false),
  verificationToken: text("verification_token").notNull(),
  status: text("status").notNull().default("pending"), // pending | verified | failed
  dnsResult: jsonb("dns_result").$type<Record<string, unknown>>().notNull().default({}),
  sslStatus: text("ssl_status").notNull().default("unknown"), // unknown | valid | invalid | none
  sslExpiresAt: ts("ssl_expires_at"),
  isPrimary: boolean("is_primary").notNull().default(false),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  providerStatus: text("provider_status"),
  lastCheckedAt: ts("last_checked_at"),
  createdAt: created(),
}, (t) => [uniqueIndex("domains_name_uq").on(t.name)]);

// ---------- AI ----------
export type AiChange = { path: string; action: "create" | "update" | "delete"; before: string | null; after: string | null };
export const aiCommands = pgTable("ai_commands", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  prompt: text("prompt").notNull(),
  status: text("status").notNull().default("analyzing"), // analyzing | proposed | applied | deployed | rejected | failed
  summary: text("summary"),
  changes: jsonb("changes").$type<AiChange[]>().notNull().default([]),
  validation: jsonb("validation").$type<{ path: string; ok: boolean; msg: string }[]>().notNull().default([]),
  baseVersionId: uuid("base_version_id"),
  resultVersionId: uuid("result_version_id"),
  deploymentId: uuid("deployment_id"),
  aiAccountId: uuid("ai_account_id"),
  model: text("model"),
  error: text("error"),
  createdAt: created(),
}, (t) => [index("ai_commands_project_idx").on(t.projectId, t.createdAt)]);

export const aiExecutions = pgTable("ai_execution_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  commandId: uuid("command_id").notNull().references(() => aiCommands.id, { onDelete: "cascade" }),
  step: text("step").notNull(),
  ok: boolean("ok").notNull(),
  detail: text("detail"),
  createdAt: created(),
});

// ---------- Platform ----------
export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: text("type").notNull(), // deployment | expiration | api | security | backup | ai | system
  level: text("level").notNull().default("info"), // info | success | warning | error
  title: text("title").notNull(),
  message: text("message").notNull(),
  link: text("link"),
  read: boolean("read").notNull().default(false),
  createdAt: created(),
}, (t) => [index("notifications_created_idx").on(t.createdAt)]);

export const activityLogs = pgTable("activity_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorId: uuid("actor_id"),
  actorName: text("actor_name").notNull(),
  projectId: uuid("project_id"),
  projectName: text("project_name"),
  category: text("category").notNull(),
  action: text("action").notNull(),
  result: text("result").notNull().default("success"),
  details: text("details"),
  ip: text("ip"),
  createdAt: created(),
}, (t) => [index("activity_logs_created_idx").on(t.createdAt), index("activity_logs_cat_idx").on(t.category)]);

export const backups = pgTable("backups", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // manual | scheduled | auto
  scope: text("scope").notNull(), // configuration | project
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
  versionId: uuid("version_id"),
  label: text("label").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  data: bytea("data").notNull(),
  createdBy: text("created_by"),
  createdAt: created(),
}, (t) => [index("backups_created_idx").on(t.createdAt)]);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").defaultNow().notNull(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: ts("window_start").defaultNow().notNull(),
});
