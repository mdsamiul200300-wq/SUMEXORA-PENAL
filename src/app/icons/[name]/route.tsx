import { ImageResponse } from "next/og";

export const dynamic = "force-static";

// PWA icons rendered at build time (crown "S" logo on the SUMNEXORA gradient).
const SIZES: Record<string, { size: number; pad: number }> = {
  "icon-192.png": { size: 192, pad: 0.16 },
  "icon-512.png": { size: 512, pad: 0.16 },
  "icon-maskable-512.png": { size: 512, pad: 0.27 },
  "apple-touch-icon.png": { size: 180, pad: 0.14 },
};
export function generateStaticParams() {
  return Object.keys(SIZES).map((name) => ({ name }));
}

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="20 12 56 70"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3e8ff"/><stop offset=".45" stop-color="#c084fc"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><path d="M28 22l8 7 6-10 6 10 6-10 6 10 8-7-3 13H31z" fill="url(#g)"/><circle cx="28" cy="21" r="2.6" fill="#f3e8ff"/><circle cx="48" cy="17" r="2.6" fill="#f3e8ff"/><circle cx="68" cy="21" r="2.6" fill="#f3e8ff"/><path d="M66 44c-4-4-10-6-17-6-10 0-17 4.6-17 11.6 0 6.4 5.6 8.8 15.4 10.2 6.8 1 9.2 2 9.2 4.4 0 2.6-3.2 4-9.4 4-5.8 0-11-1.6-15-5.2l-5.6 7c5 4.4 12.4 7 20.8 7 11.6 0 19.6-4.8 19.6-12.4 0-7-5.6-9.6-15.4-11-6.6-1-9-1.8-9-4 0-2 2.8-3.4 7.4-3.4 5 0 9.2 1.4 12.4 4.2z" fill="url(#g)"/></svg>`;
const SRC = `data:image/svg+xml;base64,${Buffer.from(LOGO).toString("base64")}`;

export async function GET(_: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const cfg = SIZES[name];
  if (!cfg) return new Response("Not found", { status: 404 });
  const inner = Math.round(cfg.size * (1 - cfg.pad * 2));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(135deg, #2a0f5e 0%, #10082e 55%, #061b33 100%)" }}>
        <div style={{ position: "absolute", width: cfg.size * 0.9, height: cfg.size * 0.9, borderRadius: "50%", background: "radial-gradient(circle, rgba(168,85,247,0.55), rgba(168,85,247,0) 70%)", display: "flex" }} />
        <img src={SRC} width={inner * 0.8} height={inner} alt="" />
      </div>
    ),
    { width: cfg.size, height: cfg.size },
  );
}
