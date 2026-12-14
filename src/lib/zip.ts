import "server-only";
import { unzipSync, zipSync, strToU8 } from "fflate";
import path from "node:path/posix";

export const LIMITS = {
  maxUploadBytes: 50 * 1024 * 1024,
  maxUncompressedBytes: 250 * 1024 * 1024,
  maxEntries: 5000,
  maxRatio: 150,
  maxFileBytes: 40 * 1024 * 1024,
};

const BLOCKED_EXT = new Set([".exe", ".dll", ".msi", ".scr", ".com", ".bat", ".cmd", ".ps1", ".vbs", ".jar", ".apk", ".so", ".dylib"]);
const IGNORED = [/^__MACOSX\//, /(^|\/)\.DS_Store$/, /(^|\/)node_modules\//, /(^|\/)\.git\//, /(^|\/)Thumbs\.db$/, /(^|\/)\.next\//];

export type RootCandidate = {
  path: string; // "" = archive root
  type: "static" | "framework";
  framework: string;
  buildCommand?: string;
  outputDir?: string;
  fileCount: number;
};

export type Analysis = {
  kind: "zip" | "html";
  fileCount: number;
  totalBytes: number;
  candidates: RootCandidate[];
  dependencies: Record<string, string>;
  warnings: string[];
};

/** Normalizes and validates an archive entry path. Returns null for unsafe paths (Zip Slip / traversal). */
export function safePath(name: string): string | null {
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[a-zA-Z]:/.test(n) || n.includes("\0")) return null;
  const norm = path.normalize(n);
  if (norm.startsWith("..") || norm.split("/").includes("..")) return null;
  return norm.replace(/^\.\//, "");
}

export function readArchive(buf: Buffer, kind: "zip" | "html", filename: string): { files: Map<string, Buffer>; warnings: string[] } {
  const warnings: string[] = [];
  const files = new Map<string, Buffer>();
  if (kind === "html") {
    const name = /\.html?$/i.test(filename) ? "index.html" : "index.html";
    files.set(name, buf);
    return { files, warnings };
  }
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error("File is not a valid ZIP archive.");
  let declaredTotal = 0;
  let entries = 0;
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(new Uint8Array(buf), {
      filter: (f) => {
        entries++;
        if (entries > LIMITS.maxEntries) throw new Error(`Archive has more than ${LIMITS.maxEntries} entries.`);
        if (f.name.endsWith("/")) return false;
        if (IGNORED.some((r) => r.test(f.name))) return false;
        if (f.originalSize > LIMITS.maxFileBytes) throw new Error(`File too large: ${f.name}`);
        if (f.size > 0 && f.originalSize / f.size > LIMITS.maxRatio && f.originalSize > 1024 * 1024)
          throw new Error(`Suspicious compression ratio (possible ZIP bomb): ${f.name}`);
        declaredTotal += f.originalSize;
        if (declaredTotal > LIMITS.maxUncompressedBytes) throw new Error("Archive exceeds the uncompressed size limit (250 MB).");
        return true;
      },
    });
  } catch (e) {
    throw new Error(`ZIP extraction failed: ${(e as Error).message}`);
  }
  let actual = 0;
  for (const [name, data] of Object.entries(raw)) {
    const p = safePath(name);
    if (!p) { warnings.push(`Skipped unsafe path: ${name}`); continue; }
    if (BLOCKED_EXT.has(path.extname(p).toLowerCase())) { warnings.push(`Skipped blocked file type: ${p}`); continue; }
    actual += data.length;
    if (actual > LIMITS.maxUncompressedBytes) throw new Error("Archive exceeds the uncompressed size limit.");
    files.set(p, Buffer.from(data));
  }
  if (files.size === 0) throw new Error("Archive contains no usable files.");
  return { files, warnings };
}

function detectFramework(pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> }) {
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const has = (d: string) => d in deps;
  if (has("next")) return { framework: "nextjs", outputDir: ".next" };
  if (has("nuxt")) return { framework: "nuxtjs", outputDir: ".output" };
  if (has("astro")) return { framework: "astro", outputDir: "dist" };
  if (has("@sveltejs/kit")) return { framework: "sveltekit", outputDir: "build" };
  if (has("gatsby")) return { framework: "gatsby", outputDir: "public" };
  if (has("@angular/core")) return { framework: "angular", outputDir: "dist" };
  if (has("react-scripts")) return { framework: "create-react-app", outputDir: "build" };
  if (has("vite")) return { framework: "vite", outputDir: "dist" };
  if (has("vue")) return { framework: "vue", outputDir: "dist" };
  if (pkg.scripts?.build) return { framework: "node-build", outputDir: "dist" };
  return null;
}

export function analyze(files: Map<string, Buffer>, kind: "zip" | "html", warnings: string[]): Analysis {
  const candidates: RootCandidate[] = [];
  let dependencies: Record<string, string> = {};
  const all = [...files.keys()];
  const countUnder = (root: string) => all.filter((f) => (root ? f.startsWith(root + "/") : true)).length;
  const dirs = new Set<string>();
  for (const f of all) dirs.add(path.dirname(f) === "." ? "" : path.dirname(f));

  for (const d of dirs) {
    const pkgPath = d ? `${d}/package.json` : "package.json";
    const idxPath = d ? `${d}/index.html` : "index.html";
    if (files.has(pkgPath)) {
      try {
        const pkg = JSON.parse(files.get(pkgPath)!.toString("utf8"));
        const fw = detectFramework(pkg);
        if (fw) {
          dependencies = { ...(pkg.dependencies ?? {}), ...dependencies };
          candidates.push({ path: d, type: "framework", framework: fw.framework, buildCommand: pkg.scripts?.build ? "npm run build" : undefined, outputDir: fw.outputDir, fileCount: countUnder(d) });
          continue;
        }
      } catch {
        warnings.push(`Invalid package.json at ${pkgPath}`);
      }
    }
    if (files.has(idxPath)) {
      const insideFramework = candidates.some((c) => c.type === "framework" && d.startsWith(c.path ? c.path + "/" : "") && d !== c.path && /(^|\/)(src|public|node_modules)(\/|$)/.test(d.slice(c.path.length)));
      if (!insideFramework) candidates.push({ path: d, type: "static", framework: "static-html", fileCount: countUnder(d) });
    }
  }
  candidates.sort((a, b) => a.path.split("/").length - b.path.split("/").length || b.fileCount - a.fileCount);
  const totalBytes = [...files.values()].reduce((s, b) => s + b.length, 0);
  return { kind, fileCount: files.size, totalBytes, candidates, dependencies, warnings };
}

/** Returns files relative to the selected root. */
export function selectRoot(files: Map<string, Buffer>, root: string) {
  const out = new Map<string, Buffer>();
  for (const [p, b] of files) {
    if (!root) out.set(p, b);
    else if (p.startsWith(root + "/")) out.set(p.slice(root.length + 1), b);
  }
  return out;
}

export function connectorTag(panelUrl: string, projectKey: string, publicKey: string) {
  return `<script src="${panelUrl}/api/connect/sdk.js" data-project-id="${projectKey}" data-public-key="${publicKey}" defer></script>`;
}

/** Injects the public connector into HTML files without altering other content. Never includes private credentials. */
export function injectConnector(files: Map<string, Buffer>, panelUrl: string, projectKey: string, publicKey: string) {
  const tag = connectorTag(panelUrl, projectKey, publicKey);
  let injected = 0;
  for (const [p, b] of files) {
    if (!/\.html?$/i.test(p)) continue;
    let html = b.toString("utf8");
    html = html.replace(/<script[^>]+\/api\/connect\/sdk\.js[^>]*><\/script>\s*/gi, "");
    if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, `  ${tag}\n</head>`);
    else if (/<body[^>]*>/i.test(html)) html = html.replace(/<body([^>]*)>/i, `<body$1>\n${tag}`);
    else html = `${tag}\n${html}`;
    files.set(p, Buffer.from(html, "utf8"));
    injected++;
  }
  files.set("sumnexora.json", Buffer.from(JSON.stringify({ projectId: projectKey, publicKey, panel: panelUrl }, null, 2)));
  return injected;
}

export function makeZip(files: Map<string, Buffer> | Record<string, string | Buffer>): Buffer {
  const input: Record<string, Uint8Array> = {};
  const entries = files instanceof Map ? [...files.entries()] : Object.entries(files);
  for (const [k, v] of entries) input[k] = typeof v === "string" ? strToU8(v) : new Uint8Array(v);
  return Buffer.from(zipSync(input, { level: 6 }));
}

export const TEXT_EXT = /\.(html?|css|js|mjs|cjs|jsx|ts|tsx|json|md|txt|svg|xml|vue|svelte|astro|yml|yaml)$/i;

export function contentType(p: string) {
  const ext = path.extname(p).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8", ".mjs": "application/javascript; charset=utf-8", ".json": "application/json",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp4": "video/mp4", ".webm": "video/webm",
    ".pdf": "application/pdf", ".wasm": "application/wasm", ".avif": "image/avif", ".mp3": "audio/mpeg",
  };
  return map[ext] ?? "application/octet-stream";
}
