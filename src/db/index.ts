import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

// Most managed Postgres hosts (Neon, Supabase, Render's external connection string, etc.) require TLS
// but hand out a certificate `pg` won't validate out of the box, so connections fail outright unless
// ssl is set explicitly — even when the URL already says `sslmode=require`. Skip only for a plain
// localhost/127.0.0.1 target (local dev / same-host Postgres, which normally has no TLS listener at all),
// and allow an explicit override via PGSSL for anyone who needs different behavior.
const isLocal = /^(localhost|127\.0\.0\.1|::1)$/i.test(new URL(databaseUrl).hostname);
const ssl = process.env.PGSSL === "disable" ? false : process.env.PGSSL === "require" ? true : isLocal ? false : { rejectUnauthorized: false };

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
    ssl,
    // Serverless hosts (Vercel/Netlify Functions) spin up many short-lived containers, each getting its
    // own pool — a handful of connections per container adds up fast against a free-tier Postgres
    // connection cap (this is the single most common cause of intermittent "Failed query" errors that
    // come and go under any concurrent load, e.g. an upload chunk write racing a deploy read). Keep each
    // container's pool small, and fail fast with a clear timeout instead of hanging until the platform's
    // own request timeout kills it with a far less useful error.
    max: Number(process.env.PGPOOL_MAX) || 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });

// Always cache on globalThis, not just outside production: this is what makes the pool a true
// per-container singleton. Next.js can evaluate this module more than once within the same server
// process (route-isolated chunks, dev hot-reload); without this every extra evaluation opened a brand
// new pool instead of reusing the one already connected, compounding the connection-limit problem above.
globalForDb.__arenaNextJsPostgresqlPool = pool;

pool.on("error", (err) => {
  // A pooled client can be dropped by the server (host restart, idle-connection reaper, etc.) while
  // sitting idle in the pool. Without this handler that surfaces as an uncaught 'error' event and can
  // crash the whole process instead of just that one connection being replaced on next use.
  console.error("[db] idle client error", err.message);
});

export const db = drizzle(pool);
