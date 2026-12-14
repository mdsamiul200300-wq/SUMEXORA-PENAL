// render.yaml's buildCommand runs `drizzle-kit push` explicitly before `next build`. Vercel (and most
// other hosts) only run "npm run build", so without this the schema would never get created/updated
// there. Runs the push automatically whenever DATABASE_URL is set; skips harmlessly otherwise (e.g. a
// local `next build` with no .env yet, or a CI type-check build with no database).
import { spawnSync } from "node:child_process";

if (!process.env.DATABASE_URL) {
  console.log("[build] DATABASE_URL not set — skipping drizzle-kit push (set it before deploying).");
  process.exit(0);
}

const r = spawnSync("npx", ["drizzle-kit", "push", "--force"], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status ?? 1);
