import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Settings → Download panel source (ZIP) and the self-host "Create my own server" flow both read
  // the panel's own source files off disk at request time (src/lib/selfhost.ts). On a serverless
  // host (Vercel, and similar) only the files a function's code actually imports get bundled into
  // its deployment — the rest of the raw src/ tree is normally left out, so those two features read
  // an empty/incomplete source tree once deployed, even though they work fine on a persistent-disk
  // host like Render. This forces every function to carry the full source tree it needs to export.
  outputFileTracingIncludes: {
    "/**": ["package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs", "eslint.config.mjs", "render.yaml", "README.md", ".env.example", "src/**/*", "public/**/*", "scripts/**/*"],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "5mb",
      // Preview/proxy hosts may forward requests with a different Host header than the browser Origin.
      allowedOrigins: ["*.e2b.app", "*.e2b.dev", "*.arena.ai", "localhost:3000", ...(process.env.ALLOWED_ORIGINS?.split(",").filter(Boolean) ?? [])],
    },
  },
  serverExternalPackages: ["@aws-sdk/client-s3"],
  images: { unoptimized: true },
  // Token-authenticated (body/query) endpoints: permissive CORS so they work from sandboxed preview frames.
  async headers() {
    const cors = [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Access-Control-Allow-Methods", value: "GET, POST, PUT, DELETE, OPTIONS" },
      { key: "Access-Control-Allow-Headers", value: "content-type, x-snx-session" },
      { key: "Access-Control-Expose-Headers", value: "content-disposition" },
    ];
    return ["/api/uploads/:path*", "/api/uploads", "/api/hosting/:path*", "/api/download/:path*"].map((source) => ({ source, headers: cors }));
  },
};

export default nextConfig;
